/**
 * Incremental SHA-256 Code Relationship Graph (.clarity/graph.json) & deterministic
 * code-health lead projector across 13 languages.
 *
 * Unifies file/import analysis with symbol/call extraction and structural 4-shingle
 * clone detection to surface cross-file duplication, single-caller abstractions,
 * single-implementation traits/interfaces, and stratified monolith outliers.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GRAPH_SCHEMA, isAnnotationFresh, loadGraph, saveGraph } from "../core/graph_store.mjs";
import { analyzeFile, loadProjectResolvers } from "./analyzers.mjs";
import { relativeCandidates, walkRepoFiles } from "./files.mjs";
import { findStronglyConnectedComponents, isParentBarrelReexport } from "./fragmentation.mjs";
import { stripCommentsPreserveLines } from "./lexer.mjs";
import { clusterSimilarItems } from "./similarity.mjs";
import { extractFileSymbols, resolveCallEdges } from "./symbols.mjs";

const SKIP_REDECL_NAMES = new Set([
  "main", "init", "default", "new", "from", "into", "clone", "drop", "fmt",
  "constructor", "dispose", "close", "toString", "valueOf", "render", "handler",
]);

const BARREL_BASENAMES = new Set([
  "mod.rs", "lib.rs", "index.ts", "index.tsx", "index.js", "index.jsx", "__init__.py",
]);

const STDLIB_SKIP_TRAITS = new Set([
  "Default", "Debug", "Display", "Clone", "Copy", "Drop", "Send", "Sync", "Unpin",
  "From", "Into", "TryFrom", "TryInto", "AsRef", "AsMut", "Deref", "DerefMut",
  "PartialEq", "Eq", "PartialOrd", "Ord", "Hash", "Error", "Iterator", "IntoIterator",
  "Future", "Stream", "Fn", "FnMut", "FnOnce", "Serialize", "Deserialize", "ToString",
  "FromStr", "Object", "Exception", "Comparable", "Cloneable", "Serializable",
  "IDisposable", "IEquatable", "Equatable", "Hashable", "Codable", "Sendable",
]);

function deepRelativeLevels(specifier, language) {
  const spec = String(specifier || "").trim();
  if (!spec) return 0;
  if (language === "rust") {
    const m = spec.match(/^(?:super::)+/);
    return m ? m[0].length / 7 : 0;
  }
  if (language === "python") {
    const m = spec.match(/^\.+/);
    return m ? Math.max(0, m[0].length - 1) : 0;
  }
  if (
    language === "typescript" ||
    language === "javascript" ||
    language === "c" ||
    language === "cpp" ||
    language === "ruby" ||
    language === "zig"
  ) {
    const m = spec.match(/^(?:\.\.\/)+/);
    return m ? m[0].length / 3 : 0;
  }
  return 0;
}

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function percentile(sortedNums, p) {
  if (sortedNums.length === 0) return 0;
  return sortedNums[Math.min(sortedNums.length - 1, Math.floor((sortedNums.length - 1) * p))];
}

function distStats(values) {
  if (values.length === 0) return { median: 0, p90: 0 };
  const s = [...values].sort((a, b) => a - b);
  return {
    median: Number(percentile(s, 0.5).toFixed(2)),
    p90: Number(percentile(s, 0.9).toFixed(2)),
  };
}

function extractImplementedTraits(rawText, language) {
  if (!rawText || !language) return [];
  const code = stripCommentsPreserveLines(rawText, language, { blankStrings: true });
  const traits = new Set();

  const add = (raw) => {
    const clean = String(raw || "")
      .replace(/<[^>]*>/g, "")
      .replace(/\([^)]*\)/g, "")
      .split(/::|\\|\./)
      .pop()
      .trim();
    if (clean && clean.length >= 2 && /^[A-Z]/.test(clean) && !STDLIB_SKIP_TRAITS.has(clean)) {
      traits.add(clean);
    }
  };

  if (language === "rust") {
    for (const m of code.matchAll(/^\s*(?:unsafe\s+)?impl(?:<[^>]*>)?\s+([A-Za-z0-9_:]+(?:<[^>]*>)?)\s+for\s+[A-Z]/gm)) {
      add(m[1]);
    }
  } else if (language === "typescript" || language === "javascript" || language === "java" || language === "php") {
    for (const m of code.matchAll(/\bclass\s+[A-Z][A-Za-z0-9_$]*(?:<[^>]*>)?\s+(?:extends\s+[A-Za-z0-9_$.\\<>]+\s+)?implements\s+([A-Za-z0-9_$.\\,<>\s]+?)\s*\{/g)) {
      for (const p of m[1].split(",")) add(p);
    }
  } else if (language === "go") {
    for (const m of code.matchAll(/^\s*var\s+_\s+(?:[A-Za-z0-9_]+\.)?([A-Z][A-Za-z0-9_]*)\s*=/gm)) {
      add(m[1]);
    }
  } else if (language === "kotlin" || language === "csharp" || language === "swift") {
    for (const m of code.matchAll(/\b(?:class|struct|actor|object)\s+[A-Z][A-Za-z0-9_]*(?:<[^>]*>)?(?:\([^)]*\))?\s*:\s*([A-Za-z0-9_.,<>()\s]+?)\s*(?:\{|where\b|$)/gm)) {
      for (const p of m[1].split(",")) add(p);
    }
  }
  return [...traits].sort();
}

export function buildOrUpdateCodeGraph(cfg, { persist = false, precomputedAnalyses = null } = {}) {
  const cached = loadGraph(cfg);
  const cachedFiles = cached?.files || {};
  const repoFiles = walkRepoFiles(cfg);
  const tsAliases = loadProjectResolvers(cfg.repoRoot);
  const analysisByPath = new Map();
  if (Array.isArray(precomputedAnalyses)) {
    for (const a of precomputedAnalyses) {
      if (a?.relPath) analysisByPath.set(a.relPath, a);
    }
  }

  const files = {};
  let reparsed = 0;

  for (const rel of repoFiles) {
    const abs = path.join(cfg.repoRoot, rel);
    let raw;
    try {
      raw = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const hash = sha256(raw);
    const comp = cfg.ownerFor(rel);
    const compName = comp ? comp.name : "unowned";

    if (cachedFiles[rel] && cachedFiles[rel].hash === hash) {
      files[rel] = { ...cachedFiles[rel], component: compName };
      continue;
    }

    const analysis = analysisByPath.get(rel) || analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis || analysis.isTestFile || analysis.language === "cargo") continue;

    const symbols = extractFileSymbols(cfg.repoRoot, rel, analysis.language, { includeSketches: true });
    const traitImpls = extractImplementedTraits(raw, analysis.language);

    files[rel] = {
      hash,
      language: analysis.language,
      component: compName,
      non_test_loc: analysis.nonTestLoc,
      imports: (analysis.imports || []).map((im) => ({
        specifier: im.specifier,
        resolvedPath: im.resolvedPath || null,
        line: im.line || 0,
        ...(im.isReexport ? { isReexport: true } : {}),
        ...(im.isModDecl ? { isModDecl: true } : {}),
      })),
      trait_impls: traitImpls,
      symbols: symbols.map((s) => ({
        name: s.name,
        kind: s.kind,
        parent: s.parent || "",
        line: s.line,
        endLine: s.endLine || s.line,
        loc: s.loc || Math.max(1, (s.endLine || s.line) - s.line + 1),
        vis: s.vis || "priv",
        rawCalls: s.rawCalls || [],
        ...(s.token_count ? { token_count: s.token_count, shingles: s.shingles || [] } : {}),
      })),
    };
    reparsed += 1;
  }

  const graph = {
    files,
    annotations: cached?.annotations && typeof cached.annotations === "object" ? cached.annotations : {},
    stats: {
      files_indexed: Object.keys(files).length,
      reparsed,
    },
  };

  if (persist) saveGraph(cfg, graph);
  return graph;
}

export function projectCodeGraph(graph, scopedFiles, cfg, { includeAnnotated = false } = {}) {
  const files = graph.files || {};
  const annotations = graph.annotations || {};
  const scopedSet = new Set(scopedFiles);
  const annotatedBenign = [];

  const filterAnnotated = (list) => {
    if (includeAnnotated) return list;
    const out = [];
    for (const item of list) {
      const ann = item.signal_key ? annotations[item.signal_key] : null;
      if (ann && isAnnotationFresh(ann, files)) {
        annotatedBenign.push({ key: item.signal_key, verdict: ann.verdict || "benign", note: ann.note || "" });
        continue;
      }
      out.push(item);
    }
    return out;
  };

  // Build file index + symbol table for whole-repo call resolution
  const filePaths = Object.keys(files).sort();
  const fileIndexByPath = new Map();
  const fileMetaList = [];
  const fileOutboundMap = new Map();
  const allSymbols = [];

  const byLangLocs = new Map();
  const byLangImports = new Map();
  const fnPoolByLang = new Map();
  const redeclByLangName = new Map();
  const traitImplCount = new Map(); // `${lang}::${traitName}` -> count of files implementing it
  const declaredTraits = [];

  for (const rel of filePaths) {
    const node = files[rel];
    const fid = fileMetaList.length;
    fileIndexByPath.set(rel, fid);
    fileMetaList.push({
      id: fid,
      path: rel,
      dir: path.posix.dirname(rel),
      component: node.component || "unowned",
      lang: node.language,
      loc: node.non_test_loc || 0,
    });

    const locArr = byLangLocs.get(node.language) || [];
    locArr.push(node.non_test_loc || 0);
    byLangLocs.set(node.language, locArr);

    for (const tr of node.trait_impls || []) {
      const key = `${node.language}::${tr}`;
      traitImplCount.set(key, (traitImplCount.get(key) || 0) + 1);
    }

    for (const sym of node.symbols || []) {
      const symId = allSymbols.length;
      const entry = {
        id: symId,
        fileId: fid,
        file: rel,
        language: node.language,
        component: node.component || "unowned",
        ...sym,
      };
      allSymbols.push(entry);

      if (sym.kind === "trait") {
        // Skip TS type aliases (`sig` starting with `export type` / `type`) — focus on interfaces/traits
        const isTsTypeAlias = node.language === "typescript" && sym.endLine === sym.line;
        if (!isTsTypeAlias && !STDLIB_SKIP_TRAITS.has(sym.name)) {
          declaredTraits.push(entry);
        }
      } else if (sym.kind === "fn" || sym.kind === "method" || sym.kind === "component") {
        if (sym.loc >= 6 && (sym.token_count || 0) >= 20 && Array.isArray(sym.shingles) && sym.shingles.length >= 4) {
          const bucket = fnPoolByLang.get(node.language) || [];
          bucket.push(entry);
          fnPoolByLang.set(node.language, bucket);
        }
        if (sym.kind === "fn" && sym.name.length >= 5 && sym.loc >= 3 && !SKIP_REDECL_NAMES.has(sym.name)) {
          const key = `${node.language}::${sym.name}`;
          const list = redeclByLangName.get(key) || [];
          list.push(entry);
          redeclByLangName.set(key, list);
        }
      }
    }
  }

  // Resolve file-to-file outbound edges, real import graph for whole-repo cycle detection,
  // component-level inbound consumers, & per-language import fan-out baselines
  const compImporters = new Map(); // compName -> Set<consumerCompName>
  const realImportAdj = new Map(); // fid -> Set<targetFid> (excludes mod:: decls & parent-barrel pub use)
  const realImportEdgeDetails = new Map(); // `${fid}=>${targetFid}` -> [{ line, specifier }]
  const resolveImportTargetComp = (imp) => {
    if (imp.resolvedPath) {
      const cands = relativeCandidates(imp.resolvedPath);
      for (const cand of cands) {
        const tfid = fileIndexByPath.get(cand);
        if (tfid !== undefined) return files[filePaths[tfid]]?.component || null;
      }
      for (const cand of cands) {
        const owner = cfg.ownerFor(cand);
        if (owner) return owner.name;
      }
    }
    for (const c of cfg.components || []) {
      for (const pref of c.module_prefixes || []) {
        if (imp.specifier === pref || imp.specifier.startsWith(pref)) return c.name;
      }
    }
    return null;
  };

  for (let fid = 0; fid < filePaths.length; fid += 1) {
    const rel = filePaths[fid];
    const node = files[rel];
    const outbound = new Set();
    const realOut = new Set();
    for (const imp of node.imports || []) {
      let targetFid = null;
      if (imp.resolvedPath) {
        for (const cand of relativeCandidates(imp.resolvedPath)) {
          const candFid = fileIndexByPath.get(cand);
          if (candFid !== undefined && candFid !== fid) {
            targetFid = candFid;
            break;
          }
        }
      }
      if (targetFid !== null) {
        outbound.add(targetFid);
        if (!imp.isModDecl) {
          const targetRel = filePaths[targetFid];
          if (!isParentBarrelReexport(rel, targetRel, imp)) {
            realOut.add(targetFid);
            const eKey = `${fid}=>${targetFid}`;
            let list = realImportEdgeDetails.get(eKey);
            if (!list) {
              list = [];
              realImportEdgeDetails.set(eKey, list);
            }
            if (list.length < 3) {
              list.push({ line: imp.line || 0, specifier: imp.specifier });
            }
          }
        }
      }
      if (!imp.isModDecl) {
        const targetComp =
          targetFid !== null ? files[filePaths[targetFid]]?.component || null : resolveImportTargetComp(imp);
        if (targetComp && node.component && node.component !== "unowned" && targetComp !== node.component) {
          let consumers = compImporters.get(targetComp);
          if (!consumers) {
            consumers = new Set();
            compImporters.set(targetComp, consumers);
          }
          consumers.add(node.component);
        }
      }
    }
    fileOutboundMap.set(fid, [...outbound]);
    realImportAdj.set(fid, realOut);
    const impArr = byLangImports.get(node.language) || [];
    impArr.push(realOut.size);
    byLangImports.set(node.language, impArr);
  }

  // Resolve symbol-level CALLS edges across the whole repo
  const callEdges = resolveCallEdges(allSymbols, fileMetaList, fileOutboundMap);
  const callerCountBySym = new Map();
  const callerFilesBySym = new Map();
  for (const [fromId, toId] of callEdges) {
    callerCountBySym.set(toId, (callerCountBySym.get(toId) || 0) + 1);
    const set = callerFilesBySym.get(toId) || new Set();
    set.add(allSymbols[fromId].file);
    callerFilesBySym.set(toId, set);
  }

  // 1. Duplication: structurally similar functions/methods across files (catches renamed clones)
  const similarFunctions = [];
  for (const [lang, items] of fnPoolByLang.entries()) {
    const clusters = clusterSimilarItems(items, {
      minSimilarity: 0.58,
      minTokens: 20,
      maxLengthRatio: 2.4,
      minSharedShingles: 4,
      canPair: (a, b) => a.file !== b.file || (a.loc >= 12 && b.loc >= 12),
    });
    for (const cl of clusters) {
      if (!cl.members.some((m) => scopedSet.has(m.file))) continue;
      const members = [...cl.members].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
      const distinctFiles = [...new Set(members.map((m) => m.file))].sort();
      similarFunctions.push({
        signal_key: `similar_fn:${lang}:${members[0].file}:${members[0].name}`,
        language: lang,
        similarity: cl.similarity,
        count: members.length,
        files: distinctFiles,
        members: members.map((m) => ({
          file: m.file,
          component: m.component,
          name: m.parent ? `${m.parent}.${m.name}` : m.name,
          kind: m.kind,
          line: m.line,
          loc: m.loc,
        })),
      });
    }
  }
  similarFunctions.sort((a, b) => b.count - a.count || b.similarity - a.similarity || a.signal_key.localeCompare(b.signal_key));

  // 2. Duplication: redeclared standalone helpers with identical names across >= 2 files
  const redeclaredHelpers = [];
  for (const [key, list] of redeclByLangName.entries()) {
    const distinctFiles = [...new Set(list.map((x) => x.file))].sort();
    if (distinctFiles.length < 2 || !distinctFiles.some((f) => scopedSet.has(f))) continue;
    const [lang, name] = key.split("::");
    redeclaredHelpers.push({
      signal_key: `redecl_fn:${lang}:${name}`,
      language: lang,
      symbol: name,
      count: distinctFiles.length,
      files: distinctFiles,
      locations: list
        .map((x) => ({ file: x.file, component: x.component, line: x.line, loc: x.loc }))
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    });
  }
  redeclaredHelpers.sort((a, b) => b.count - a.count || a.symbol.localeCompare(b.symbol));

  // 3. Simplicity: small forwarding/single-caller wrapper functions
  const singleCallerWrappers = [];
  for (const sym of allSymbols) {
    if (!scopedSet.has(sym.file)) continue;
    if (sym.kind !== "fn" || sym.loc > 12) continue;
    if (cfg.isEntrypoint(sym.file) || BARREL_BASENAMES.has(path.posix.basename(sym.file))) continue;
    if (SKIP_REDECL_NAMES.has(sym.name)) continue;
    const outCalls = (sym.rawCalls || []).length;
    if (outCalls < 1 || outCalls > 2) continue;
    const callers = callerCountBySym.get(sym.id) || 0;
    if (callers !== 1) continue;
    const callerFiles = [...(callerFilesBySym.get(sym.id) || [])].sort();
    singleCallerWrappers.push({
      signal_key: `single_wrapper:${sym.file}:${sym.name}`,
      file: sym.file,
      component: sym.component,
      name: sym.name,
      line: sym.line,
      loc: sym.loc,
      calls: sym.rawCalls,
      caller_files: callerFiles,
      files: [...new Set([sym.file, ...callerFiles])].sort(),
    });
  }
  singleCallerWrappers.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  // 4. Simplicity: single-implementation traits/interfaces (excluding Go structural interfaces unless explicitly asserted)
  const singleImplTraits = [];
  for (const tr of declaredTraits) {
    if (!scopedSet.has(tr.file)) continue;
    if (tr.language === "go") continue;
    const impls = traitImplCount.get(`${tr.language}::${tr.name}`) || 0;
    if (impls === 1) {
      singleImplTraits.push({
        signal_key: `single_trait:${tr.language}:${tr.file}:${tr.name}`,
        language: tr.language,
        file: tr.file,
        component: tr.component,
        name: tr.name,
        line: tr.line,
        impl_count: impls,
        files: [tr.file],
      });
    }
  }
  singleImplTraits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  // 4b. Simplicity: standalone non-barrel pass-through re-export stub files (0 declared symbols, <= 15 LOC, >= 1 re-export)
  const reexportStubFiles = [];
  for (const rel of filePaths) {
    if (!scopedSet.has(rel)) continue;
    const node = files[rel];
    if (cfg.isEntrypoint(rel) || BARREL_BASENAMES.has(path.posix.basename(rel))) continue;
    if ((node.symbols || []).length > 0 || (node.non_test_loc || 0) > 15) continue;
    const reexports = (node.imports || []).filter((im) => im.isReexport);
    if (reexports.length === 0) continue;
    reexportStubFiles.push({
      signal_key: `reexport_stub:${rel}`,
      file: rel,
      language: node.language,
      component: node.component || "unowned",
      non_test_loc: node.non_test_loc || 0,
      reexports: reexports.map((im) => ({ line: im.line || 0, specifier: im.specifier })),
      files: [rel],
    });
  }
  reexportStubFiles.sort((a, b) => a.file.localeCompare(b.file));

  // 5. Modularity: stratified per-language monolith & fan-out outliers
  const baselines = {};
  for (const [lang, locs] of byLangLocs.entries()) {
    baselines[lang] = {
      files: locs.length,
      non_test_loc: distStats(locs),
      outbound_imports: distStats(byLangImports.get(lang) || []),
    };
  }

  const monolithOutliers = [];
  const deepRelativeImports = [];
  for (let fid = 0; fid < filePaths.length; fid += 1) {
    const rel = filePaths[fid];
    if (!scopedSet.has(rel)) continue;
    const node = files[rel];

    // 5a. Deep parent-climbing imports (>= 2 levels up: Rust super::super::, TS/C/Ruby/Zig ../../, Python ...)
    const deepImps = [];
    let maxLevelsUp = 0;
    let crossesComponent = false;
    const seenDeep = new Set();
    for (const imp of node.imports || []) {
      const levelsUp = deepRelativeLevels(imp.specifier, node.language);
      if (levelsUp < 2) continue;
      const dedupKey = `${imp.line}:${imp.specifier}`;
      if (seenDeep.has(dedupKey)) continue;
      seenDeep.add(dedupKey);
      let targetComp = null;
      if (imp.resolvedPath) {
        for (const cand of relativeCandidates(imp.resolvedPath)) {
          const tfid = fileIndexByPath.get(cand);
          if (tfid !== undefined) {
            targetComp = files[filePaths[tfid]]?.component || null;
            break;
          }
          const owner = cfg.ownerFor(cand);
          if (owner) {
            targetComp = owner.name;
            break;
          }
        }
      }
      const crosses = Boolean(targetComp && targetComp !== (node.component || "unowned"));
      if (crosses) crossesComponent = true;
      if (levelsUp > maxLevelsUp) maxLevelsUp = levelsUp;
      deepImps.push({
        line: imp.line || 0,
        specifier: imp.specifier,
        levels_up: levelsUp,
        ...(imp.resolvedPath ? { resolved_path: imp.resolvedPath } : {}),
        crosses_component: crosses,
      });
    }
    if (deepImps.length > 0) {
      deepImps.sort((a, b) => a.line - b.line || a.specifier.localeCompare(b.specifier));
      deepRelativeImports.push({
        signal_key: `deep_rel:${rel}`,
        file: rel,
        language: node.language,
        component: node.component || "unowned",
        count: deepImps.length,
        max_levels_up: maxLevelsUp,
        crosses_component: crossesComponent,
        imports: deepImps,
        files: [rel],
      });
    }

    const base = baselines[node.language];
    if (!base) continue;
    const loc = node.non_test_loc || 0;
    const outImports = (fileOutboundMap.get(fid) || []).length;
    const locThreshold = Math.max(Math.round(base.non_test_loc.p90 * 1.5), Math.round(base.non_test_loc.median * 3), 300);
    const impThreshold = Math.max(Math.ceil(base.outbound_imports.p90 * 1.5), 12);
    const reasons = [];
    if (loc > locThreshold) reasons.push(`non_test_loc=${loc} > threshold ${locThreshold} (p90=${base.non_test_loc.p90})`);
    if (outImports > impThreshold) reasons.push(`outbound_imports=${outImports} > threshold ${impThreshold} (p90=${base.outbound_imports.p90})`);
    if (reasons.length === 0) continue;
    monolithOutliers.push({
      signal_key: `monolith:${rel}`,
      file: rel,
      language: node.language,
      component: node.component || "unowned",
      non_test_loc: loc,
      outbound_imports: outImports,
      symbol_count: (node.symbols || []).length,
      reasons,
      files: [rel],
    });
  }
  monolithOutliers.sort((a, b) => b.non_test_loc - a.non_test_loc || b.outbound_imports - a.outbound_imports || a.file.localeCompare(b.file));
  deepRelativeImports.sort(
    (a, b) =>
      Number(b.crosses_component) - Number(a.crosses_component) ||
      b.max_levels_up - a.max_levels_up ||
      b.count - a.count ||
      a.file.localeCompare(b.file),
  );

  // 5b. Modularity: whole-repo real file-level import cycles (Tarjan SCC over real imports,
  // excluding Rust `mod foo;` declarations and parent-barrel `pub use` re-exports)
  const SCOPE_RANK = { cross_component: 3, cross_directory: 2, same_directory: 1 };
  const allFids = filePaths.map((_, i) => i);
  const fileSccs = findStronglyConnectedComponents(allFids, realImportAdj);
  const importCycles = [];
  for (const sccIds of fileSccs) {
    const sccPaths = sccIds.map((id) => filePaths[id]).sort();
    if (!sccPaths.some((p) => scopedSet.has(p))) continue;
    const sccIdSet = new Set(sccIds);
    const comps = [...new Set(sccPaths.map((p) => files[p]?.component || "unowned"))].sort();
    const dirs = [...new Set(sccPaths.map((p) => path.posix.dirname(p)))].sort();
    const scopeKind =
      comps.length > 1 ? "cross_component" : dirs.length > 1 ? "cross_directory" : "same_directory";
    const edges = [];
    for (const fromId of [...sccIds].sort((a, b) => filePaths[a].localeCompare(filePaths[b]))) {
      const targets = [...(realImportAdj.get(fromId) || [])]
        .filter((t) => sccIdSet.has(t))
        .sort((a, b) => filePaths[a].localeCompare(filePaths[b]));
      for (const toId of targets) {
        const samples = realImportEdgeDetails.get(`${fromId}=>${toId}`) || [];
        const first = samples[0] || { line: 0, specifier: "" };
        edges.push({
          from: filePaths[fromId],
          to: filePaths[toId],
          line: first.line,
          specifier: first.specifier,
        });
      }
    }
    importCycles.push({
      signal_key: `import_cycle:${sccPaths[0]}`,
      scope_kind: scopeKind,
      components: comps,
      file_count: sccPaths.length,
      files: sccPaths,
      edges,
    });
  }
  importCycles.sort(
    (a, b) =>
      (SCOPE_RANK[b.scope_kind] || 0) - (SCOPE_RANK[a.scope_kind] || 0) ||
      b.file_count - a.file_count ||
      a.files[0].localeCompare(b.files[0]),
  );

  // 6. Ownership: cross-component boundary-laundering re-exports
  // Flags when component B re-exports symbols from component C while an actual consumer A of B
  // explicitly has `forbid_imports: [C]`.
  const compForbidsTarget = (compName, targetComp) => {
    const spec = cfg.componentByName(compName);
    if (!spec || !Array.isArray(spec.forbid_imports)) return false;
    return spec.forbid_imports.includes(targetComp);
  };

  const boundaryReexports = [];
  for (const rel of filePaths) {
    if (!scopedSet.has(rel)) continue;
    const node = files[rel];
    const compName = node.component || "unowned";
    if (compName === "unowned") continue;
    const byTarget = new Map();
    for (const imp of node.imports || []) {
      if (!imp.isReexport) continue;
      const targetComp = resolveImportTargetComp(imp);
      if (!targetComp || targetComp === "unowned" || targetComp === compName) continue;
      const list = byTarget.get(targetComp) || [];
      list.push({ line: imp.line || 0, specifier: imp.specifier });
      byTarget.set(targetComp, list);
    }
    if (byTarget.size === 0) continue;

    const consumersOfComp = compImporters.get(compName) || new Set();
    for (const [targetComp, items] of byTarget.entries()) {
      const bypassedForbidBy = [...consumersOfComp].filter((c) => compForbidsTarget(c, targetComp)).sort();
      if (bypassedForbidBy.length === 0) continue;
      items.sort((a, b) => a.line - b.line || a.specifier.localeCompare(b.specifier));
      boundaryReexports.push({
        signal_key: `boundary_reexport:${rel}:${targetComp}`,
        file: rel,
        language: node.language,
        component: compName,
        reexports_from: targetComp,
        count: items.length,
        bypassed_forbid_by: bypassedForbidBy,
        reexports: items,
        files: [rel],
      });
    }
  }
  boundaryReexports.sort(
    (a, b) =>
      b.bypassed_forbid_by.length - a.bypassed_forbid_by.length ||
      b.count - a.count ||
      a.file.localeCompare(b.file),
  );

  const leads = {
    ownership: {
      boundary_reexports: filterAnnotated(boundaryReexports),
    },
    duplication: {
      similar_functions: filterAnnotated(similarFunctions),
      redeclared_helpers: filterAnnotated(redeclaredHelpers),
    },
    simplicity: {
      single_caller_wrappers: filterAnnotated(singleCallerWrappers),
      single_impl_traits: filterAnnotated(singleImplTraits),
      reexport_stub_files: filterAnnotated(reexportStubFiles),
    },
    modularity: {
      import_cycles: filterAnnotated(importCycles),
      monolith_outliers: filterAnnotated(monolithOutliers),
      deep_relative_imports: filterAnnotated(deepRelativeImports),
    },
  };

  return {
    schema: GRAPH_SCHEMA,
    summary: {
      files_indexed: graph.stats.files_indexed,
      symbols: allSymbols.length,
      call_edges: callEdges.length,
      annotated_benign: annotatedBenign.length,
    },
    baselines,
    leads,
    annotated_benign: annotatedBenign,
    _filterAnnotated: filterAnnotated,
  };
}
