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
  "index.js",
  "index.jsx",
  "__init__.py",
]);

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

export function findCycles(adjacency, maxLength = 4) {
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

export function detectFragmentation(cfg, analyses, { limit = 25 } = {}) {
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
    const microFiles = nonBarrels
      .filter((a) => a.nonTestLoc <= 20)
      .sort((a, b) => a.nonTestLoc - b.nonTestLoc || a.relPath.localeCompare(b.relPath))
      .map((a) => `${path.posix.basename(a.relPath)} (${a.nonTestLoc})`);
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

    const isShardedSmall = nonBarrels.length >= 4 && totalLoc <= 500 && siblingEdges.size >= 2;
    const isMicroCluster = nonBarrels.length >= 4 && microFiles.length >= 2;
    const isDenseWeb = nonBarrels.length >= 5 && siblingEdges.size >= nonBarrels.length * 2;

    const reasons = [];
    if (siblingCycles.length > 0) {
      reasons.push(`sibling import cycle (${siblingCycles.length})`);
    }
    if (splitImpls.length > 0) {
      reasons.push(`inherent impl split across files: ${splitImpls.join(", ")}`);
    }
    if (isShardedSmall) {
      reasons.push(`${nonBarrels.length} files totaling ${totalLoc} LOC with sibling coupling`);
    }
    if (isMicroCluster) {
      reasons.push(`${microFiles.length} micro-files (<=20 LOC): ${microFiles.slice(0, 4).join(", ")}`);
    }
    if (isDenseWeb) {
      reasons.push(`dense sibling imports (${siblingEdges.size} edges across ${nonBarrels.length} files)`);
    }

    if (reasons.length === 0) continue;

    const owner = cfg.ownerFor(nonBarrels[0].relPath);
    const splitWeight = splitImplEntries.reduce((sum, [, files]) => sum + files.size * 2, 0);
    const weight =
      siblingCycles.length * 12 +
      splitWeight +
      (isShardedSmall ? 6 : 0) +
      (isMicroCluster ? 5 : 0) +
      (isDenseWeb ? 4 : 0);

    signals.push({
      dir,
      component: owner ? owner.name : "unowned",
      files: dirFiles.length,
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
  return signals.slice(0, limit).map(({ _weight, ...rest }) => rest);
}
