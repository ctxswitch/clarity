/**
 * Builds the multi-level interactive visualization model:
 *   Level 1: Components & inter-component dependency graph (violations, cycles, rules)
 *   Level 2: Files inside a component (file-to-file imports, sibling cycles, fragmentation)
 *   Level 3: Functions/methods/types & cross-file functional call paths
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { analyzeFile, loadTsconfigAliases } from "../analysis/analyzers.mjs";
import { checkSingleFile, resolveImportTargetComponent } from "../analysis/checker.mjs";
import { collectTargetFiles, relativeCandidates } from "../analysis/files.mjs";
import {
  detectFragmentation,
  findCycles,
  findStronglyConnectedComponents,
  isParentBarrelReexport,
} from "../analysis/fragmentation.mjs";
import { isAnnotationFresh, loadGraph } from "../core/graph_store.mjs";
import { listFindings } from "../core/ledger.mjs";
import { extractFileSymbols, resolveCallEdges } from "../analysis/symbols.mjs";

function createFreshAnnotationChecker(cfg) {
  const cached = loadGraph(cfg);
  const annotations = cached?.annotations;
  if (!annotations || typeof annotations !== "object" || Object.keys(annotations).length === 0) {
    return () => false;
  }
  const liveHashes = {};
  const hashFile = (rel) => {
    if (liveHashes[rel] !== undefined) return liveHashes[rel];
    try {
      const raw = fs.readFileSync(path.join(cfg.repoRoot, rel), "utf8");
      liveHashes[rel] = { hash: crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16) };
    } catch {
      liveHashes[rel] = null;
    }
    return liveHashes[rel];
  };
  return (signalKey) => {
    const ann = signalKey ? annotations[signalKey] : null;
    if (!ann || !ann.files || typeof ann.files !== "object") return false;
    for (const rel of Object.keys(ann.files)) hashFile(rel);
    return isAnnotationFresh(ann, liveHashes);
  };
}

export function buildVisualizationModel(cfg, opts = {}) {
  const { files: targetPaths, scope } = collectTargetFiles(cfg, {
    targets: opts.targets || [],
    scanAll: opts.scanAll ?? (!opts.targets || opts.targets.length === 0),
    useDiff: Boolean(opts.useDiff),
    baseBranch: opts.baseBranch || null,
  });

  const tsAliases = loadTsconfigAliases(cfg.repoRoot);
  const analyses = [];
  const fileIndexByPath = new Map();
  const fileMetaList = [];
  const violationsByFile = new Map();
  const violationsByComp = new Map();
  const forbiddenCompEdges = new Set();
  const forbiddenFileEdges = new Set();
  const allViolations = [];

  for (const rel of targetPaths) {
    const analysis = analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis || analysis.isTestFile || analysis.language === "cargo") continue;
    analyses.push(analysis);
    const comp = cfg.ownerFor(rel);
    const compName = comp ? comp.name : "unowned";
    const id = fileMetaList.length;
    fileIndexByPath.set(rel, id);
    fileMetaList.push({
      id,
      path: rel,
      name: path.posix.basename(rel),
      dir: path.posix.dirname(rel),
      component: compName,
      lang: analysis.language,
      loc: analysis.nonTestLoc,
      is_entrypoint: cfg.isEntrypoint(rel),
      violations: [],
      open_findings: [],
      in_sibling_cycle: false,
    });
  }

  const existingFiles = new Set(fileIndexByPath.keys());
  for (let id = 0; id < analyses.length; id += 1) {
    const analysis = analyses[id];
    const compName = fileMetaList[id].component;
    const fViolations = checkSingleFile(cfg, analysis, { existingFiles }).filter((v) => !v.waived_by);
    if (fViolations.length > 0) {
      violationsByFile.set(id, fViolations);
      for (const v of fViolations) {
        allViolations.push(v);
        fileMetaList[id].violations.push({ line: v.line, rule: v.rule, detail: v.detail, severity: v.severity });
        const list = violationsByComp.get(compName) || [];
        list.push(v);
        violationsByComp.set(compName, list);
      }
    }
  }

  // Open ledger findings mapped to components and files
  const openFindings = listFindings(cfg.repoRoot, { status: "open" });
  const findingsByComp = new Map();
  for (const f of openFindings) {
    const list = findingsByComp.get(f.component) || [];
    list.push({ id: f.id, severity: f.severity, category: f.category, title: f.title, files: f.files });
    findingsByComp.set(f.component, list);
    for (const ref of f.files || []) {
      const fPath = ref.split(":")[0];
      const fid = fileIndexByPath.get(fPath);
      if (fid !== undefined) {
        fileMetaList[fid].open_findings.push({ id: f.id, severity: f.severity, category: f.category, title: f.title });
      }
    }
  }

  const isFreshBenign = createFreshAnnotationChecker(cfg);

  // Fragmentation signals + sibling cycle lookup (honoring fresh approved benign annotations in .clarity/graph.json)
  const fragSignals = detectFragmentation(cfg, analyses, { limit: 100 }).filter((sig) => !isFreshBenign(sig.signal_key));
  const fragByDir = {};
  const siblingCycleEdgeSet = new Set();
  for (const sig of fragSignals) {
    fragByDir[sig.dir] = sig;
    for (const cycStr of sig.sibling_cycles || []) {
      const parts = cycStr.split(" -> ");
      for (let i = 0; i < parts.length - 1; i += 1) {
        const a = `${sig.dir}/${parts[i]}`;
        const b = `${sig.dir}/${parts[i + 1]}`;
        siblingCycleEdgeSet.add(`${a}=>${b}`);
        const fidA = fileIndexByPath.get(a);
        const fidB = fileIndexByPath.get(b);
        if (fidA !== undefined) fileMetaList[fidA].in_sibling_cycle = true;
        if (fidB !== undefined) fileMetaList[fidB].in_sibling_cycle = true;
      }
    }
  }

  // File-to-file and component-to-component edges (with exact [line, specifier] import details)
  const compEdgeCounts = new Map();
  const compUnmatchedImports = new Map(); // compEdgeKey -> Map<`${fid}:${line}:${spec}`, [fid, line, spec]>
  const fileEdgeCounts = new Map();
  const fileEdgeImports = new Map(); // fileEdgeKey -> Map<`${line}:${spec}`, [line, spec]>
  const fileOutboundMap = new Map();
  const realFileAdj = new Map();

  for (let fid = 0; fid < analyses.length; fid += 1) {
    const analysis = analyses[fid];
    const comp = cfg.ownerFor(analysis.relPath);
    const vLines = new Set((violationsByFile.get(fid) || []).map((v) => v.line));
    const outboundSet = new Set();
    const realOutSet = new Set();

    for (const imp of analysis.imports) {
      const isForbiddenLine = vLines.has(imp.line);
      let targetFid = null;
      if (imp.resolvedPath) {
        for (const cand of relativeCandidates(imp.resolvedPath)) {
          if (fileIndexByPath.has(cand)) {
            targetFid = fileIndexByPath.get(cand);
            break;
          }
        }
      }
      if (targetFid !== null && targetFid !== fid) {
        outboundSet.add(targetFid);
        if (!imp.isModDecl) {
          const fKey = `${fid}=>${targetFid}`;
          fileEdgeCounts.set(fKey, (fileEdgeCounts.get(fKey) || 0) + 1);
          let impMap = fileEdgeImports.get(fKey);
          if (!impMap) {
            impMap = new Map();
            fileEdgeImports.set(fKey, impMap);
          }
          const lineNo = imp.line || 0;
          const spec = String(imp.specifier || "");
          impMap.set(`${lineNo}:${spec}`, [lineNo, spec]);
          if (isForbiddenLine) forbiddenFileEdges.add(fKey);
          if (!isParentBarrelReexport(analysis.relPath, fileMetaList[targetFid].path, imp)) {
            realOutSet.add(targetFid);
          }
        }
      }

      if (comp && !imp.isModDecl) {
        const targetComp =
          targetFid !== null
            ? fileMetaList[targetFid].component
            : resolveImportTargetComponent(cfg, imp, existingFiles);
        if (targetComp && targetComp !== comp.name) {
          const cKey = `${comp.name}=>${targetComp}`;
          compEdgeCounts.set(cKey, (compEdgeCounts.get(cKey) || 0) + 1);
          if (targetFid === null) {
            let uMap = compUnmatchedImports.get(cKey);
            if (!uMap) {
              uMap = new Map();
              compUnmatchedImports.set(cKey, uMap);
            }
            const lineNo = imp.line || 0;
            const spec = String(imp.specifier || "");
            uMap.set(`${fid}:${lineNo}:${spec}`, [fid, lineNo, spec]);
          }
          if (isForbiddenLine) forbiddenCompEdges.add(cKey);
        }
      }
    }
    fileOutboundMap.set(fid, [...outboundSet]);
    realFileAdj.set(fid, realOutSet);
  }

  // Whole-repo file-level import cycles (Tarjan SCC over real imports, excluding mod:: & parent-barrel pub use)
  const fileSccs = findStronglyConnectedComponents(
    fileMetaList.map((f) => f.id),
    realFileAdj,
  );
  const fileCycles = [];
  for (const sccIds of fileSccs) {
    const sccPaths = sccIds.map((id) => fileMetaList[id].path).sort();
    if (isFreshBenign(`import_cycle:${sccPaths[0]}`)) continue;
    const sccIdSet = new Set(sccIds);
    fileCycles.push(sccPaths);
    for (const fromId of sccIds) {
      fileMetaList[fromId].in_sibling_cycle = true;
      for (const toId of realFileAdj.get(fromId) || []) {
        if (sccIdSet.has(toId)) {
          siblingCycleEdgeSet.add(`${fileMetaList[fromId].path}=>${fileMetaList[toId].path}`);
        }
      }
    }
  }
  fileCycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));

  // Component cycles (excluding component_cycle waivers explicitly recorded in .clarity/boundaries.json)
  const adjacency = {};
  for (const key of compEdgeCounts.keys()) {
    const [from, to] = key.split("=>");
    (adjacency[from] ??= []).push(to);
  }
  const compCycles = findCycles(adjacency, 8).filter((cyc) => {
    const cycleStr = cyc.join(" -> ");
    const members = [...new Set(cyc)].sort();
    const waived =
      members.some((c) => Boolean(cfg.matchingWaiver("component_cycle", c, cycleStr))) ||
      Boolean(cfg.matchingWaiver("component_cycle", cycleStr, cycleStr));
    return !waived;
  });
  const compCycleEdgeSet = new Set();
  for (const cyc of compCycles) {
    for (let i = 0; i < cyc.length - 1; i += 1) {
      compCycleEdgeSet.add(`${cyc[i]}=>${cyc[i + 1]}`);
    }
  }

  // Component summaries
  const compMap = new Map();
  for (const fm of fileMetaList) {
    let entry = compMap.get(fm.component);
    if (!entry) {
      const spec = cfg.componentByName(fm.component);
      entry = {
        name: fm.component,
        owns: spec ? spec.owns : "Unowned files",
        must_not_know: spec ? spec.must_not_know : "",
        forbid_imports: spec ? spec.forbid_imports : [],
        rules: cfg.applicableRules([fm.component]).map((r) => ({ id: r.id, name: r.name, statement: r.statement })),
        files: 0,
        loc: 0,
        violations: violationsByComp.get(fm.component) || [],
        open_findings: findingsByComp.get(fm.component) || [],
        fragmentation_dirs: [],
      };
      compMap.set(fm.component, entry);
    }
    entry.files += 1;
    entry.loc += fm.loc;
  }
  for (const sig of fragSignals) {
    const c = compMap.get(sig.component);
    if (c) c.fragmentation_dirs.push(sig);
  }

  const components = [...compMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const componentEdges = [...compEdgeCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, count]) => {
      const [from, to] = key.split("=>");
      const uMap = compUnmatchedImports.get(key);
      const unmatched = uMap
        ? [...uMap.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]))
        : [];
      return {
        from,
        to,
        count,
        forbidden: forbiddenCompEdges.has(key),
        in_cycle: compCycleEdgeSet.has(key),
        ...(unmatched.length > 0 ? { unmatched_imports: unmatched } : {}),
      };
    });

  const fileEdges = [...fileEdgeCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, count]) => {
      const [fromStr, toStr] = key.split("=>");
      const from = Number(fromStr);
      const to = Number(toStr);
      const pathKey = `${fileMetaList[from].path}=>${fileMetaList[to].path}`;
      const impMap = fileEdgeImports.get(key);
      const imports = impMap
        ? [...impMap.values()].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))
        : [];
      return {
        from,
        to,
        count,
        forbidden: forbiddenFileEdges.has(key),
        in_sibling_cycle: siblingCycleEdgeSet.has(pathKey),
        cross_component: fileMetaList[from].component !== fileMetaList[to].component,
        imports,
      };
    });

  // Level 3: Symbols & call edges
  const symbols = [];
  for (let fid = 0; fid < fileMetaList.length; fid += 1) {
    const fm = fileMetaList[fid];
    const extracted = extractFileSymbols(cfg.repoRoot, fm.path, fm.lang);
    for (const s of extracted) {
      symbols.push({
        id: symbols.length,
        fileId: fid,
        ...s,
      });
    }
  }
  const callEdges = resolveCallEdges(symbols, fileMetaList, fileOutboundMap);

  // Compact symbol tuples: [id, fileId, name, kind, parent, line, endLine, vis, sig]
  const compactSymbols = symbols.map((s) => [
    s.id,
    s.fileId,
    s.name,
    s.kind,
    s.parent,
    s.line,
    s.endLine,
    s.vis,
    s.sig,
  ]);

  return {
    meta: {
      repo_name: path.basename(cfg.repoRoot),
      repo_root: cfg.repoRoot,
      scope,
      generated_at: new Date().toISOString(),
      components_count: components.length,
      files_count: fileMetaList.length,
      symbols_count: compactSymbols.length,
      call_edges_count: callEdges.length,
      violations_count: allViolations.length,
      cycles_count: compCycles.length + fileCycles.length,
      component_cycles_count: compCycles.length,
      file_cycles_count: fileCycles.length,
      fragmentation_count: fragSignals.length,
      open_findings_count: openFindings.length,
    },
    components,
    component_edges: componentEdges,
    component_cycles: compCycles,
    file_cycles: fileCycles,
    files: fileMetaList,
    file_edges: fileEdges,
    fragmentation_dirs: fragByDir,
    symbols: compactSymbols,
    call_edges: callEdges,
  };
}
