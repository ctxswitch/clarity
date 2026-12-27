/**
 * Structural fragmentation signal detector (language-agnostic).
 * Flags directories with concrete structural clues of arbitrary/LOC-cap splitting:
 * - intra-directory sibling import cycles (2- to 4-file ping-pong splits)
 * - Rust inherent `impl Type` blocks scattered across 3+ files (dir-local or component-wide)
 * - artificial continuation splits (`foo` + `foo_ext`/`foo_ops`/`foo_types`/`foo_helpers`/`foo_part*`)
 * - single-consumer sibling shard clusters (one non-barrel file exclusively owning 3+ private sibling shards)
 * - over-sharded small coupled directories (3+ files <= 600 LOC total with internal sibling coupling)
 * - dense sibling cross-talk webs (>= 2.0 sibling edges per file in 5+ file dirs)
 *
 * Strictly ignores independent 0-cross-talk leaf folders (e.g. one file per DB table or UI primitive)
 * and barrel-only primitive re-export folders.
 */

import path from "node:path";
import { relativeCandidates } from "./files.mjs";

const BARREL_FILES = new Set([
  "mod.rs",
  "lib.rs",
  "index.ts",
  "index.tsx",
  "index.mts",
  "index.cts",
  "index.js",
  "index.jsx",
  "index.mjs",
  "index.cjs",
  "__init__.py",
]);

const CRATE_ROOT_BASENAMES = new Set(["lib.rs", "main.rs", "main.go", "main.py", "__main__.py"]);

const CONTINUATION_SPLIT_RE =
  /^(.+?)[-_](ext|extra|ops|types|helpers?|utils?|impl|part\d*|more|methods|internal|private)(\.[^.]+)$/i;

export function isBarrelFile(relPath) {
  return BARREL_FILES.has(path.posix.basename(String(relPath || "")));
}

export function isParentBarrelReexport(fromRel, toRel, imp) {
  if (!imp || !imp.isReexport || !isBarrelFile(fromRel)) return false;
  const fromDir = path.posix.dirname(fromRel);
  if (fromDir === "." || fromDir === "") return true;
  return String(toRel || "").startsWith(`${fromDir}/`);
}

export function findStronglyConnectedComponents(nodes, adjacency) {
  let nextIdx = 0;
  const stack = [];
  const onStack = new Set();
  const index = new Map();
  const lowlink = new Map();
  const sccs = [];

  const getNeighbors = (v) => {
    const raw = adjacency instanceof Map ? adjacency.get(v) : adjacency[v];
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [...raw];
  };

  function strongConnect(v) {
    index.set(v, nextIdx);
    lowlink.set(v, nextIdx);
    nextIdx += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of getNeighbors(v)) {
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), index.get(w)));
      }
    }

    if (lowlink.get(v) === index.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length >= 2) sccs.push(comp);
    }
  }

  for (const n of nodes) {
    if (!index.has(n)) strongConnect(n);
  }
  return sccs;
}

function stripExt(relPath) {
  return relPath.replace(/\.[^./]+$/, "");
}

function resolveSiblingTarget(resolvedPath, dirFiles) {
  if (!resolvedPath) return null;
  for (const f of dirFiles) {
    const noExt = stripExt(f.relPath);
    if (resolvedPath === f.relPath || resolvedPath === noExt || resolvedPath.startsWith(`${noExt}/`)) {
      return f.relPath;
    }
  }
  return null;
}

export function findCycles(adjacency, maxLength = 8) {
  const nodes = Object.keys(adjacency).sort();
  const seenCycles = new Set();
  const cycles = [];

  for (const start of nodes) {
    const stack = [[start, [start]]];
    while (stack.length > 0) {
      const [curr, trail] = stack.pop();
      for (const next of adjacency[curr] || []) {
        if (next === start && trail.length >= 2) {
          const minIdx = trail.reduce((best, val, idx) => (val < trail[best] ? idx : best), 0);
          const rotated = [...trail.slice(minIdx), ...trail.slice(0, minIdx), trail[minIdx]];
          const key = rotated.join(" -> ");
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            cycles.push(rotated);
          }
        } else if (next > start && trail.length < maxLength && !trail.includes(next)) {
          stack.push([next, [...trail, next]]);
        }
      }
    }
  }
  cycles.sort((a, b) => a.length - b.length || a.join("->").localeCompare(b.join("->")));
  return cycles;
}

export function detectFragmentation(cfg, analyses, { limit = Infinity } = {}) {
  const prodAnalyses = analyses.filter((a) => a && !a.isTestFile && a.language !== "cargo");
  const allFileSet = new Set(prodAnalyses.map((a) => a.relPath));

  // Repo-wide inbound importers per file (excluding Rust `mod::` declarations) for single-owner shard detection
  const repoInboundByPath = new Map();
  for (const a of prodAnalyses) repoInboundByPath.set(a.relPath, new Set());
  for (const a of prodAnalyses) {
    for (const imp of a.imports || []) {
      if (imp.isModDecl || !imp.resolvedPath) continue;
      for (const cand of relativeCandidates(imp.resolvedPath)) {
        if (allFileSet.has(cand) && cand !== a.relPath) {
          repoInboundByPath.get(cand).add(a.relPath);
          break;
        }
      }
    }
  }

  // Component-wide inherent `impl Type` tracking across subdirectories
  const compImplSpread = new Map(); // `${comp}::${ty}` -> { files: Set<relPath>, dirs: Set<dir> }
  const byDir = new Map();
  for (const a of prodAnalyses) {
    const dir = path.posix.dirname(a.relPath);
    const list = byDir.get(dir) || [];
    list.push(a);
    byDir.set(dir, list);

    const comp = cfg.ownerFor(a.relPath)?.name || "unowned";
    for (const ty of a.inherentImpls || []) {
      const k = `${comp}::${ty}`;
      let entry = compImplSpread.get(k);
      if (!entry) {
        entry = { files: new Set(), dirs: new Set() };
        compImplSpread.set(k, entry);
      }
      entry.files.add(a.relPath);
      entry.dirs.add(dir);
    }
  }

  const signals = [];
  for (const [dir, dirFiles] of byDir.entries()) {
    if (dirFiles.length < 2) continue;
    const nonBarrels = dirFiles.filter((a) => !BARREL_FILES.has(path.posix.basename(a.relPath)));
    if (nonBarrels.length === 0) continue;

    const owner = cfg.ownerFor(nonBarrels[0].relPath);
    const compName = owner ? owner.name : "unowned";
    const locs = nonBarrels.map((a) => a.nonTestLoc).sort((a, b) => a - b);
    const totalLoc = dirFiles.reduce((sum, a) => sum + a.nonTestLoc, 0);
    const medianLoc = locs[Math.floor(locs.length / 2)];
    const tinyFiles = nonBarrels
      .filter((a) => a.nonTestLoc <= 60)
      .sort((a, b) => a.nonTestLoc - b.nonTestLoc || a.relPath.localeCompare(b.relPath))
      .map((a) => `${path.posix.basename(a.relPath)} (${a.nonTestLoc})`);

    // 1. Sibling edges & intra-directory sibling cycles (non-barrels)
    const siblingEdges = new Set();
    const adjacency = {};
    for (const a of nonBarrels) {
      const fromName = path.posix.basename(a.relPath);
      for (const imp of a.imports) {
        if (imp.isModDecl) continue;
        const target = resolveSiblingTarget(imp.resolvedPath, nonBarrels);
        if (target && target !== a.relPath) {
          const toName = path.posix.basename(target);
          const key = `${fromName}=>${toName}`;
          if (!siblingEdges.has(key)) {
            siblingEdges.add(key);
            (adjacency[fromName] ??= []).push(toName);
          }
        }
      }
    }
    for (const k of Object.keys(adjacency)) adjacency[k].sort();
    const siblingCycles = findCycles(adjacency, 4).map((c) => c.join(" -> ")).sort();

    // All internal non-mod:: edges inside dir (including barrel <-> child) for small-dir coupling check
    const internalEdges = new Set();
    for (const a of dirFiles) {
      for (const imp of a.imports) {
        if (imp.isModDecl) continue;
        const target = resolveSiblingTarget(imp.resolvedPath, dirFiles);
        if (target && target !== a.relPath) {
          internalEdges.add(`${a.relPath}=>${target}`);
        }
      }
    }

    // 2. Split inherent impls (directory-local >= 3 files, or component-wide >= 3 files across >= 2 dirs with >= 2 in this dir)
    const implFiles = new Map();
    for (const a of dirFiles) {
      for (const ty of a.inherentImpls || []) {
        const set = implFiles.get(ty) || new Set();
        set.add(path.posix.basename(a.relPath));
        implFiles.set(ty, set);
      }
    }
    const splitImplEntries = [];
    for (const [ty, filesInDir] of implFiles.entries()) {
      const spread = compImplSpread.get(`${compName}::${ty}`);
      const totalFiles = spread ? spread.files.size : filesInDir.size;
      const totalDirs = spread ? spread.dirs.size : 1;
      if (filesInDir.size >= 3 || (totalDirs >= 2 && totalFiles >= 3 && filesInDir.size >= 2)) {
        splitImplEntries.push([ty, filesInDir, totalFiles, totalDirs]);
      }
    }
    splitImplEntries.sort((a, b) => b[2] - a[2] || b[1].size - a[1].size || a[0].localeCompare(b[0]));
    const splitImpls = splitImplEntries.map(([ty, filesInDir, totalFiles, totalDirs]) =>
      totalDirs > 1
        ? `${ty} (${totalFiles} files across ${totalDirs} dirs; ${filesInDir.size} in this dir)`
        : `${ty} (${filesInDir.size} files)`,
    );

    // 3. Artificial continuation splits (`foo.rs` + `foo_ext.rs` / `foo_ops.rs` / `foo_types.rs` / etc.)
    const byStem = new Map();
    for (const f of nonBarrels) {
      byStem.set(path.posix.basename(f.relPath).replace(/\.[^.]+$/, ""), f);
    }
    const continuationSplits = [];
    for (const f of nonBarrels) {
      const baseName = path.posix.basename(f.relPath);
      const m = baseName.match(CONTINUATION_SPLIT_RE);
      if (!m || m[1].length < 3) continue;
      const primary = byStem.get(m[1]);
      if (primary && primary.relPath !== f.relPath) {
        continuationSplits.push(
          `${path.posix.basename(primary.relPath)} (${primary.nonTestLoc}) + ${baseName} (${f.nonTestLoc})`,
        );
      }
    }
    continuationSplits.sort();

    // 4. Single-consumer sibling shard clusters (non-barrel file exclusively owning >= 3 private sibling shards)
    const shardsByParent = new Map();
    for (const f of nonBarrels) {
      const ins = [...(repoInboundByPath.get(f.relPath) || [])];
      if (ins.length !== 1) continue;
      const parentPath = ins[0];
      if (path.posix.dirname(parentPath) !== dir || BARREL_FILES.has(path.posix.basename(parentPath))) continue;
      const list = shardsByParent.get(parentPath) || [];
      list.push(f);
      shardsByParent.set(parentPath, list);
    }
    const singleOwnerShards = [];
    for (const [parentPath, shards] of shardsByParent.entries()) {
      if (shards.length < 3) continue;
      const parentFile = dirFiles.find((x) => x.relPath === parentPath);
      const parentLoc = parentFile ? parentFile.nonTestLoc : 0;
      const totalShardLoc = shards.reduce((sum, s) => sum + s.nonTestLoc, 0);
      const smallShards = shards.filter((s) => s.nonTestLoc <= 120).length;
      if (shards.length >= 5 || smallShards >= 2 || parentLoc + totalShardLoc <= 900) {
        const sortedShards = [...shards].sort((a, b) => a.nonTestLoc - b.nonTestLoc || a.relPath.localeCompare(b.relPath));
        singleOwnerShards.push({
          owner: path.posix.basename(parentPath),
          owner_loc: parentLoc,
          shard_count: sortedShards.length,
          total_shard_loc: totalShardLoc,
          shards: sortedShards.map((s) => `${path.posix.basename(s.relPath)} (${s.nonTestLoc})`),
        });
      }
    }
    singleOwnerShards.sort((a, b) => b.shard_count - a.shard_count || a.owner.localeCompare(b.owner));

    // 5. Over-sharded small coupled directories (3+ files, <= 600 LOC total, real internal coupling, not crate/pkg root)
    const hasCrateRoot = dirFiles.some((f) => CRATE_ROOT_BASENAMES.has(path.posix.basename(f.relPath)));
    const isSmallShardedDir =
      !hasCrateRoot && dirFiles.length >= 3 && totalLoc <= 600 && internalEdges.size >= 2;

    // 6. Dense sibling cross-talk web
    const isDenseWeb = nonBarrels.length >= 5 && siblingEdges.size >= nonBarrels.length * 2;

    const reasons = [];
    if (siblingCycles.length > 0) {
      reasons.push(`sibling import cycle (${siblingCycles.length})`);
    }
    if (continuationSplits.length > 0) {
      reasons.push(`continuation split: ${continuationSplits.join(", ")}`);
    }
    if (singleOwnerShards.length > 0) {
      reasons.push(
        `single-owner sibling shards: ${singleOwnerShards
          .map((s) => `${s.owner} owns ${s.shard_count} exclusive shards`)
          .join(", ")}`,
      );
    }
    if (isSmallShardedDir) {
      reasons.push(`over-sharded small coupled dir (${dirFiles.length} files, ${totalLoc} LOC, ${internalEdges.size} internal edges)`);
    }
    if (splitImpls.length > 0) {
      reasons.push(`inherent impl split across files: ${splitImpls.join(", ")}`);
    }
    if (isDenseWeb) {
      reasons.push(`dense sibling imports (${siblingEdges.size} edges across ${nonBarrels.length} files)`);
    }

    if (reasons.length === 0) continue;

    const splitWeight = splitImplEntries.reduce((sum, [, , totalFiles]) => sum + totalFiles * 2, 0);
    const weight =
      siblingCycles.length * 12 +
      continuationSplits.length * 8 +
      singleOwnerShards.reduce((sum, s) => sum + s.shard_count * 2, 0) +
      (isSmallShardedDir ? 6 : 0) +
      splitWeight +
      (isDenseWeb ? 4 : 0);

    signals.push({
      signal_key: `frag:${dir}`,
      dir,
      component: compName,
      files: dirFiles.length,
      file_paths: dirFiles.map((a) => a.relPath).sort(),
      non_barrel_files: nonBarrels.length,
      total_loc: totalLoc,
      median_loc: medianLoc,
      sibling_edges: siblingEdges.size,
      sibling_cycles: siblingCycles,
      split_impls: splitImpls,
      ...(continuationSplits.length > 0 ? { continuation_splits: continuationSplits } : {}),
      ...(singleOwnerShards.length > 0 ? { single_owner_shards: singleOwnerShards } : {}),
      tiny_files: tinyFiles.slice(0, 6),
      reasons,
      _weight: weight,
    });
  }

  signals.sort((a, b) => b._weight - a._weight || a.dir.localeCompare(b.dir));
  const sliced = Number.isFinite(limit) ? signals.slice(0, limit) : signals;
  return sliced.map(({ _weight, ...rest }) => rest);
}
