/**
 * Deterministic boundary, dependency-graph, and fragmentation checker.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeFile, loadProjectResolvers } from "./analyzers.mjs";
import { globMatch } from "../core/config.mjs";
import { detectDeadCode } from "./dead_code.mjs";
import { detectDocDrift } from "./docs.mjs";
import { collectTargetFiles, relativeCandidates, walkRepoFiles } from "./files.mjs";
import { detectFragmentation, findCycles } from "./fragmentation.mjs";
import { buildOrUpdateCodeGraph, projectCodeGraph } from "./graph.mjs";

function isExistingRepoFile(repoRoot, relPath) {
  try {
    return fs.statSync(path.join(repoRoot, relPath)).isFile();
  } catch {
    return false;
  }
}

export function resolveImportTargetComponent(cfg, imp, existingFiles = null) {
  if (imp.resolvedPath) {
    const cands = relativeCandidates(imp.resolvedPath);
    for (const cand of cands) {
      const exists = existingFiles ? existingFiles.has(cand) : isExistingRepoFile(cfg.repoRoot, cand);
      if (exists) {
        const owner = cfg.ownerFor(cand);
        if (owner) return owner.name;
      }
    }
    for (const cand of cands) {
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

function importMatchesForbidden(cfg, imp, rule, existingFiles = null) {
  const targetComp = cfg.componentByName(rule);
  if (targetComp) {
    return resolveImportTargetComponent(cfg, imp, existingFiles) === targetComp.name;
  }

  if (imp.resolvedPath && (rule.includes("/") || rule.includes("*"))) {
    const cands = relativeCandidates(imp.resolvedPath);
    const existing = cands.filter((cand) => (existingFiles ? existingFiles.has(cand) : isExistingRepoFile(cfg.repoRoot, cand)));
    const toCheck = existing.length > 0 ? existing : cands;
    if (toCheck.some((cand) => globMatch(cand, rule))) {
      return true;
    }
  }

  if (rule.includes("*") || rule.includes("?")) {
    return globMatch(imp.specifier, rule);
  }
  const spec = imp.specifier;
  return (
    spec === rule ||
    spec === `cargo:${rule}` ||
    spec.startsWith(`${rule}/`) ||
    spec.startsWith(`${rule}::`) ||
    spec.startsWith(`${rule}.`) ||
    spec.startsWith(`${rule}\\`)
  );
}

export function checkSingleFile(cfg, analysis, { applyWaivers = true, existingFiles = null } = {}) {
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
      if (imp.isModDecl) continue;
      for (const rule of comp.forbid_imports) {
        if (importMatchesForbidden(cfg, imp, rule, existingFiles)) {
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

  if (cfg.preferences?.no_inline_tests && (analysis.inlineTestLines || 0) > 0) {
    const hint =
      analysis.language === "rust"
        ? 'move inline tests to a sibling *_test.rs file (e.g. `#[cfg(test)] #[path = "..._test.rs"] mod tests;`)'
        : "move inline tests to a separate *_test file";
    pushViolation(
      "no_inline_tests",
      "P1",
      analysis.inlineTestLine || 1,
      `inline test block (${analysis.inlineTestLines} lines) violates preference \`no_inline_tests\` — ${hint}`,
    );
  }

  return violations;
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
  const existingFiles = opts.scanAll ? new Set(files) : new Set(walkRepoFiles(cfg));
  const tsAliases = loadProjectResolvers(cfg.repoRoot);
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
        if (imp.isModDecl) continue;
        const targetName = resolveImportTargetComponent(cfg, imp, existingFiles);
        if (targetName && targetName !== comp.name) {
          const key = `${comp.name}=>${targetName}`;
          edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
        }
      }
    }

    for (const v of checkSingleFile(cfg, analysis, { existingFiles })) {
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
  const cycles = findCycles(adjacency, 8);
  for (const cyc of cycles) {
    const cycleStr = cyc.join(" -> ");
    const members = [...new Set(cyc)].sort();
    const waiver =
      members.map((c) => cfg.matchingWaiver("component_cycle", c, cycleStr)).find(Boolean) ||
      cfg.matchingWaiver("component_cycle", cycleStr, cycleStr);
    const v = {
      rule: "component_cycle",
      severity: "P1",
      file: members.join(" <-> "),
      line: 0,
      component: members[0],
      components: members,
      detail: `component dependency cycle \`${cycleStr}\` — split mixed-layer component or record a \`component_cycle\` waiver in .clarity/boundaries.json`,
      waived_by: waiver ? waiver.id : null,
    };
    if (v.waived_by) waivedViolations.push(v);
    else violations.push(v);
  }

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
    file_metrics: fileMetrics,
    fragmentation_signals: fragmentationSignals,
    unowned_files: unownedFiles.sort(),
    violations,
    waived_violations: waivedViolations,
  };

  if (opts.includeGraph) {
    result.dependency_graph = { edges, cycles };
    const graph = buildOrUpdateCodeGraph(cfg, {
      persist: Boolean(opts.saveGraph),
      precomputedAnalyses: analyses,
    });
    const projected = projectCodeGraph(graph, files, cfg, {
      includeAnnotated: Boolean(opts.includeAnnotated),
    });
    const filterAnn = projected._filterAnnotated;
    result.fragmentation_signals = filterAnn(result.fragmentation_signals);
    if (opts.scanAll) {
      const dead = detectDeadCode(cfg, analyses);
      result.dead_code_signals = {
        unreferenced_files: filterAnn(dead.unreferenced_files),
        unused_exports: filterAnn(dead.unused_exports),
      };
      result.doc_drift = detectDocDrift(cfg);
    }
    const { _filterAnnotated, ...cleanGraph } = projected;
    cleanGraph.summary.annotated_benign = cleanGraph.annotated_benign.length;
    result.code_graph = cleanGraph;
  }
  if (opts.includeNeighbors) {
    result.neighbors = computeNeighbors(cfg, analyses, tsAliases);
  }
  return result;
}
