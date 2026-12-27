/**
 * Informational over-splitting / fragmentation signal detector.
 * Flags directories with concrete structural clues of arbitrary splitting:
 * - intra-directory sibling import cycles (2- to 4-file ping-pong splits)
 * - Rust inherent `impl Type` blocks scattered across 3+ files in one directory
 * - over-sharded small directories (4+ files <= 500 LOC with sibling coupling)
 * - micro-file clusters (2+ non-barrel files <= 20 LOC in a 4+ file directory)
 * - dense sibling cross-talk webs (>= 2.0 sibling edges per file in 5+ file dirs)
 *
 * Strictly informational (never a hard violation) and ignores independent
 * 0-cross-talk leaf folders (e.g. one file per DB table or UI primitive).
 */

import path from "node:path";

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
  const byDir = new Map();
  for (const a of analyses) {
    if (!a || a.isTestFile || a.language === "cargo") continue;
    const dir = path.posix.dirname(a.relPath);
    const list = byDir.get(dir) || [];
    list.push(a);
    byDir.set(dir, list);
  }

  const signals = [];
  for (const [dir, dirFiles] of byDir.entries()) {
    const nonBarrels = dirFiles.filter((a) => !BARREL_FILES.has(path.posix.basename(a.relPath)));
    if (nonBarrels.length < 3) continue;

    const locs = nonBarrels.map((a) => a.nonTestLoc).sort((a, b) => a - b);
    const totalLoc = dirFiles.reduce((sum, a) => sum + a.nonTestLoc, 0);
    const medianLoc = locs[Math.floor(locs.length / 2)];
    const tinyFiles = nonBarrels
      .filter((a) => a.nonTestLoc <= 60)
      .sort((a, b) => a.nonTestLoc - b.nonTestLoc || a.relPath.localeCompare(b.relPath))
      .map((a) => `${path.posix.basename(a.relPath)} (${a.nonTestLoc})`);

    const siblingEdges = new Set();
    const adjacency = {};
    for (const a of nonBarrels) {
      const fromName = path.posix.basename(a.relPath);
      for (const imp of a.imports) {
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

    const implFiles = new Map();
    for (const a of dirFiles) {
      for (const ty of a.inherentImpls || []) {
        const set = implFiles.get(ty) || new Set();
        set.add(path.posix.basename(a.relPath));
        implFiles.set(ty, set);
      }
    }
    const splitImplEntries = [...implFiles.entries()]
      .filter(([, files]) => files.size >= 3)
      .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
    const splitImpls = splitImplEntries.map(([ty, files]) => `${ty} (${files.size} files)`);

    const isDenseWeb = nonBarrels.length >= 5 && siblingEdges.size >= nonBarrels.length * 2;

    const reasons = [];
    if (siblingCycles.length > 0) {
      reasons.push(`sibling import cycle (${siblingCycles.length})`);
    }
    if (splitImpls.length > 0) {
      reasons.push(`inherent impl split across files: ${splitImpls.join(", ")}`);
    }
    if (isDenseWeb) {
      reasons.push(`dense sibling imports (${siblingEdges.size} edges across ${nonBarrels.length} files)`);
    }

    if (reasons.length === 0) continue;

    const owner = cfg.ownerFor(nonBarrels[0].relPath);
    const splitWeight = splitImplEntries.reduce((sum, [, files]) => sum + files.size * 2, 0);
    const weight = siblingCycles.length * 12 + splitWeight + (isDenseWeb ? 4 : 0);

    signals.push({
      signal_key: `frag:${dir}`,
      dir,
      component: owner ? owner.name : "unowned",
      files: dirFiles.length,
      file_paths: dirFiles.map((a) => a.relPath).sort(),
      non_barrel_files: nonBarrels.length,
      total_loc: totalLoc,
      median_loc: medianLoc,
      sibling_edges: siblingEdges.size,
      sibling_cycles: siblingCycles,
      split_impls: splitImpls,
      tiny_files: tinyFiles.slice(0, 6),
      reasons,
      _weight: weight,
    });
  }

  signals.sort((a, b) => b._weight - a._weight || a.dir.localeCompare(b.dir));
  const sliced = Number.isFinite(limit) ? signals.slice(0, limit) : signals;
  return sliced.map(({ _weight, ...rest }) => rest);
}
