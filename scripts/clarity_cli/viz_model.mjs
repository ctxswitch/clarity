/**
 * Builds the multi-level interactive visualization model:
 *   Level 1: Components & inter-component dependency graph (violations, cycles, rules)
 *   Level 2: Files inside a component (file-to-file imports, sibling cycles, fragmentation)
 *   Level 3: Functions/methods/types & cross-file functional call paths
 */

import path from "node:path";
import { analyzeFile, loadTsconfigAliases } from "./analyzers.mjs";
import { checkSingleFile, findCycles, resolveImportTargetComponent } from "./checker.mjs";
import { collectTargetFiles } from "./files.mjs";
import { detectFragmentation } from "./fragmentation.mjs";
import { listFindings } from "./ledger.mjs";
import { extractFileSymbols, resolveCallEdges } from "./symbols.mjs";

function candidatePaths(resolvedPath) {
  const parts = resolvedPath.split("/");
  const out = [
    resolvedPath,
    `${resolvedPath}.rs`,
    `${resolvedPath}/mod.rs`,
    `${resolvedPath}.ts`,
    `${resolvedPath}.tsx`,
    `${resolvedPath}.js`,
    `${resolvedPath}.jsx`,
    `${resolvedPath}.py`,
    `${resolvedPath}/index.ts`,
    `${resolvedPath}/index.tsx`,
    `${resolvedPath}/__init__.py`,
  ];
  if (parts.length > 2) {
    const parent = parts.slice(0, -1).join("/");
    out.push(`${parent}.rs`, `${parent}/mod.rs`);
  }
  return out;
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
      is_entrypoint: comp ? comp.entrypoints.includes(rel) : false,
      violations: [],
      open_findings: [],
      in_sibling_cycle: false,
    });

    const fViolations = checkSingleFile(cfg, analysis).filter((v) => !v.waived_by);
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

  // Fragmentation signals + sibling cycle lookup
  const fragSignals = detectFragmentation(cfg, analyses, { limit: 100 });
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

  // File-to-file and component-to-component edges
  const compEdgeCounts = new Map();
  const fileEdgeCounts = new Map();
  const fileOutboundMap = new Map();

  for (let fid = 0; fid < analyses.length; fid += 1) {
    const analysis = analyses[fid];
    const fromMeta = fileMetaList[fid];
    const comp = cfg.ownerFor(analysis.relPath);
    const vLines = new Set((violationsByFile.get(fid) || []).map((v) => v.line));
    const outboundSet = new Set();

    for (const imp of analysis.imports) {
      const isForbiddenLine = vLines.has(imp.line);
      let targetFid = null;
      if (imp.resolvedPath) {
        for (const cand of candidatePaths(imp.resolvedPath)) {
          if (fileIndexByPath.has(cand)) {
            targetFid = fileIndexByPath.get(cand);
            break;
          }
        }
      }
      if (targetFid !== null && targetFid !== fid) {
        outboundSet.add(targetFid);
        const fKey = `${fid}=>${targetFid}`;
        fileEdgeCounts.set(fKey, (fileEdgeCounts.get(fKey) || 0) + 1);
        if (isForbiddenLine) forbiddenFileEdges.add(fKey);
      }

      if (comp) {
        const targetComp =
          targetFid !== null ? fileMetaList[targetFid].component : resolveImportTargetComponent(cfg, imp);
        if (targetComp && targetComp !== comp.name) {
          const cKey = `${comp.name}=>${targetComp}`;
          compEdgeCounts.set(cKey, (compEdgeCounts.get(cKey) || 0) + 1);
          if (isForbiddenLine) forbiddenCompEdges.add(cKey);
        }
      }
    }
    fileOutboundMap.set(fid, [...outboundSet]);
  }

  // Component cycles
  const adjacency = {};
  for (const key of compEdgeCounts.keys()) {
    const [from, to] = key.split("=>");
    (adjacency[from] ??= []).push(to);
  }
  const compCycles = findCycles(adjacency, 4);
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
      return {
        from,
        to,
        count,
        forbidden: forbiddenCompEdges.has(key),
        in_cycle: compCycleEdgeSet.has(key),
      };
    });

  const fileEdges = [...fileEdgeCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, count]) => {
      const [fromStr, toStr] = key.split("=>");
      const from = Number(fromStr);
      const to = Number(toStr);
      const pathKey = `${fileMetaList[from].path}=>${fileMetaList[to].path}`;
      return {
        from,
        to,
        count,
        forbidden: forbiddenFileEdges.has(key),
        in_sibling_cycle: siblingCycleEdgeSet.has(pathKey),
        cross_component: fileMetaList[from].component !== fileMetaList[to].component,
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
      cycles_count: compCycles.length,
      fragmentation_count: fragSignals.length,
      open_findings_count: openFindings.length,
    },
    components,
    component_edges: componentEdges,
    component_cycles: compCycles,
    files: fileMetaList,
    file_edges: fileEdges,
    fragmentation_dirs: fragByDir,
    symbols: compactSymbols,
    call_edges: callEdges,
  };
}
