/**
 * Deterministic boundary, dependency-graph, and fragmentation checker.
 */

import { analyzeFile, loadTsconfigAliases } from "./analyzers.mjs";
import { globMatch } from "./config.mjs";
import { collectTargetFiles, gitChangedFiles, walkRepoFiles } from "./files.mjs";
import { detectFragmentation } from "./fragmentation.mjs";

export { collectTargetFiles, gitChangedFiles, walkRepoFiles };

function relativeCandidates(resolvedPath) {
  const parts = resolvedPath.split("/");
  const cands = [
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
    cands.push(`${parent}.rs`, `${parent}/mod.rs`);
  }
  return cands;
}

export function resolveImportTargetComponent(cfg, imp) {
  if (imp.resolvedPath) {
    for (const cand of relativeCandidates(imp.resolvedPath)) {
      const owner = cfg.ownerFor(cand);
      if (owner) return owner.name;
    }
  }
  if (imp.isLocal) return null;

  for (const comp of cfg.components) {
    for (const prefix of comp.module_prefixes) {
      if (imp.specifier === prefix || imp.specifier.startsWith(prefix)) {
        return comp.name;
      }
    }
  }
  return null;
}

function importMatchesForbidden(cfg, imp, rule) {
  const targetComp = cfg.componentByName(rule);
  if (targetComp) {
    const resolvedOwner = resolveImportTargetComponent(cfg, imp);
    if (resolvedOwner === targetComp.name) return true;
  }

  if (imp.resolvedPath && (rule.includes("/") || rule.includes("*"))) {
    if (relativeCandidates(imp.resolvedPath).some((cand) => globMatch(cand, rule))) {
      return true;
    }
  }

  if (rule.includes("*") || rule.includes("?")) {
    return globMatch(imp.specifier, rule);
  }
  return imp.specifier.includes(rule);
}

export function checkSingleFile(cfg, analysis, { applyWaivers = true } = {}) {
  const comp = cfg.ownerFor(analysis.relPath);
  const compName = comp ? comp.name : "unowned";
  const violations = [];
  if (analysis.isTestFile) return violations;

  const pushViolation = (rule, severity, line, detail) => {
    const waiver = applyWaivers ? cfg.matchingWaiver(rule, analysis.relPath, detail) : null;
    violations.push({
      rule,
      severity,
      file: analysis.relPath,
      line,
      component: compName,
      detail,
      waived_by: waiver ? waiver.id : null,
    });
  };

  if (comp && comp.forbid_imports.length > 0) {
    const seenLineRules = new Set();
    for (const imp of analysis.imports) {
      for (const rule of comp.forbid_imports) {
        if (importMatchesForbidden(cfg, imp, rule)) {
          const key = `${imp.line}:${rule}`;
          if (!seenLineRules.has(key)) {
            seenLineRules.add(key);
            pushViolation("forbid_imports", "P0", imp.line, `import \`${imp.specifier}\` violates forbid rule \`${rule}\``);
          }
          break;
        }
      }
    }
  }

  return violations;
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

export function computeNeighbors(cfg, targetAnalyses, tsAliases) {
  const targetByPath = new Map();
  for (const a of targetAnalyses) {
    if (!a.isTestFile && a.language !== "cargo") targetByPath.set(a.relPath, a);
  }
  if (targetByPath.size === 0) return {};

  const allRepoFiles = walkRepoFiles(cfg);
  const allFileSet = new Set(allRepoFiles);
  const importsMap = new Map();
  const importedByMap = new Map();
  for (const rel of targetByPath.keys()) {
    importsMap.set(rel, new Set());
    importedByMap.set(rel, new Set());
  }

  const resolveInRepo = (resolvedPath) => {
    if (!resolvedPath) return null;
    for (const cand of relativeCandidates(resolvedPath)) {
      if (allFileSet.has(cand)) return cand;
    }
    return null;
  };

  for (const rel of allRepoFiles) {
    const analysis = targetByPath.get(rel) || analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis || analysis.isTestFile || analysis.language === "cargo") continue;
    const isTarget = targetByPath.has(rel);
    for (const imp of analysis.imports) {
      const targetRel = resolveInRepo(imp.resolvedPath);
      if (!targetRel || targetRel === rel) continue;
      if (isTarget) importsMap.get(rel).add(targetRel);
      if (importedByMap.has(targetRel)) importedByMap.get(targetRel).add(rel);
    }
  }

  const out = {};
  for (const rel of [...targetByPath.keys()].sort()) {
    const importers = [...importedByMap.get(rel)].sort();
    const entry = {
      imports: [...importsMap.get(rel)].sort(),
      imported_by: importers.slice(0, 25),
    };
    if (importers.length > 25) entry.imported_by_total = importers.length;
    out[rel] = entry;
  }
  return out;
}

export function runCheck(cfg, opts = {}) {
  const { files, scope } = collectTargetFiles(cfg, opts);
  const tsAliases = loadTsconfigAliases(cfg.repoRoot);
  const byComponent = {};
  const fileMetrics = {};
  const violations = [];
  const waivedViolations = [];
  const unownedFiles = [];
  const analyses = [];
  const edgeCounts = new Map();
  let analyzedCount = 0;

  for (const rel of files) {
    const analysis = analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis) continue;
    analyses.push(analysis);
    analyzedCount += 1;
    if (!analysis.isTestFile) {
      fileMetrics[rel] = {
        non_test_loc: analysis.nonTestLoc,
        total_loc: analysis.totalLoc,
        language: analysis.language,
      };
    }

    const comp = cfg.ownerFor(rel);
    const compName = comp ? comp.name : "unowned";
    if (!comp && !analysis.isTestFile) unownedFiles.push(rel);

    if (comp || !analysis.isTestFile) {
      const bucket = (byComponent[compName] ??= { files: [], non_test_loc: 0, test_files: 0 });
      bucket.files.push(rel);
      bucket.non_test_loc += analysis.nonTestLoc;
      if (analysis.isTestFile) bucket.test_files += 1;
    }

    if (comp && !analysis.isTestFile) {
      for (const imp of analysis.imports) {
        const targetName = resolveImportTargetComponent(cfg, imp);
        if (targetName && targetName !== comp.name) {
          const key = `${comp.name}=>${targetName}`;
          edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
        }
      }
    }

    for (const v of checkSingleFile(cfg, analysis)) {
      if (v.waived_by) waivedViolations.push(v);
      else violations.push(v);
    }
  }

  const adjacency = {};
  const edges = [];
  for (const [key, count] of [...edgeCounts.entries()].sort()) {
    const [from, to] = key.split("=>");
    edges.push({ from, to, count });
    (adjacency[from] ??= []).push(to);
  }
  const cycles = findCycles(adjacency);

  const sortedByComponent = {};
  for (const key of Object.keys(byComponent).sort()) {
    sortedByComponent[key] = byComponent[key];
  }

  const componentsTouched = Object.keys(sortedByComponent);
  const fragmentationSignals = detectFragmentation(cfg, analyses);
  const result = {
    scope,
    boundaries_loaded: cfg.exists,
    files_scanned: analyzedCount,
    components_touched: componentsTouched,
    applicable_rules: cfg.applicableRules(componentsTouched),
    by_component: sortedByComponent,
    file_metrics: Object.keys(fileMetrics).length <= 100 ? fileMetrics : undefined,
    fragmentation_signals: fragmentationSignals,
    unowned_files: unownedFiles.sort(),
    violations,
    waived_violations: waivedViolations,
  };

  if (opts.includeGraph) {
    result.dependency_graph = { edges, cycles };
  }
  if (opts.includeNeighbors) {
    result.neighbors = computeNeighbors(cfg, analyses, tsAliases);
  }
  return result;
}
