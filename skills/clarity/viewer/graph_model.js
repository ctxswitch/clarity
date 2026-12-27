/**
 * Pure model indexing, 4-level graph projection, and view persistence helpers.
 * Shared between browser viewer (window.ClarityGraphModel) and Node unit tests.
 */

(function initGraphModel(root) {
  const LANGUAGE_LABELS = {
    rust: "Rust",
    typescript: "TypeScript",
    javascript: "JavaScript",
    go: "Go",
    python: "Python",
    java: "Java",
    kotlin: "Kotlin",
    csharp: "C#",
    c: "C",
    cpp: "C++",
    ruby: "Ruby",
    php: "PHP",
    swift: "Swift",
    zig: "Zig",
  };

  function formatLanguageLabel(lang) {
    const key = String(lang || "").toLowerCase();
    return LANGUAGE_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : "Unknown");
  }

  function collectLanguageStats(m) {
    if (!m || !Array.isArray(m.files)) return [];
    const byLang = new Map();
    for (const f of m.files) {
      const lang = String(f.lang || "").toLowerCase();
      if (!lang) continue;
      let entry = byLang.get(lang);
      if (!entry) {
        entry = { lang, label: formatLanguageLabel(lang), files: 0, loc: 0, components: new Set() };
        byLang.set(lang, entry);
      }
      entry.files += 1;
      entry.loc += f.loc || 0;
      if (f.component) entry.components.add(f.component);
    }
    return [...byLang.values()]
      .map((e) => ({ lang: e.lang, label: e.label, files: e.files, loc: e.loc, components: e.components.size }))
      .sort((a, b) => b.files - a.files || b.loc - a.loc || a.lang.localeCompare(b.lang));
  }

  function stripLineSuffix(ref) {
    const s = String(ref || "");
    const idx = s.lastIndexOf(":");
    if (idx > 0 && /^\d+(?:-\d+)?$/.test(s.slice(idx + 1))) return s.slice(0, idx);
    return s;
  }

  function filterModelByLanguages(rawModel, selectedLangs) {
    if (!rawModel || !Array.isArray(rawModel.files)) return rawModel;
    const allLangs = new Set(rawModel.files.map((f) => String(f.lang || "").toLowerCase()).filter(Boolean));
    const sel = new Set(
      [...(selectedLangs || [])].map((l) => String(l || "").toLowerCase()).filter((l) => allLangs.has(l)),
    );
    if (sel.size === 0 || sel.size >= allLangs.size) return rawModel;

    const oldToNewFileId = new Map();
    const files = [];
    const keptFilePaths = new Set();
    const keptDirs = new Set();
    const keptFilesByComp = new Map();

    for (const f of rawModel.files) {
      if (!sel.has(String(f.lang || "").toLowerCase())) continue;
      const newId = files.length;
      oldToNewFileId.set(f.id, newId);
      const clone = { ...f, id: newId };
      files.push(clone);
      keptFilePaths.add(f.path);
      keptDirs.add(f.dir);
      const cList = keptFilesByComp.get(f.component) || [];
      cList.push(clone);
      keptFilesByComp.set(f.component, cList);
    }

    // Track which component pairs originally had resolved file_edges so manifest-only edges can be distinguished
    const origCrossCompPairs = new Set();
    for (const e of rawModel.file_edges || []) {
      const sf = rawModel.files[e.from];
      const tf = rawModel.files[e.to];
      if (sf && tf && sf.component !== tf.component) {
        origCrossCompPairs.add(`${sf.component}=>${tf.component}`);
      }
    }

    const fileEdges = [];
    const filteredCrossCompCounts = new Map();
    const filteredForbiddenCompPairs = new Set();
    for (const e of rawModel.file_edges || []) {
      const nf = oldToNewFileId.get(e.from);
      const nt = oldToNewFileId.get(e.to);
      if (nf === undefined || nt === undefined) continue;
      fileEdges.push({ ...e, from: nf, to: nt });
      const fromComp = files[nf].component;
      const toComp = files[nt].component;
      if (fromComp !== toComp) {
        const key = `${fromComp}=>${toComp}`;
        filteredCrossCompCounts.set(key, (filteredCrossCompCounts.get(key) || 0) + (e.count || 1));
        if (e.forbidden) filteredForbiddenCompPairs.add(key);
      }
    }

    const fragmentationDirs = {};
    for (const [dir, sig] of Object.entries(rawModel.fragmentation_dirs || {})) {
      if (keptDirs.has(dir)) fragmentationDirs[dir] = sig;
    }

    const components = [];
    const keptCompNames = new Set();
    let violationsCount = 0;
    const openFindingIds = new Set();

    for (const c of rawModel.components || []) {
      const cFiles = keptFilesByComp.get(c.name);
      if (!cFiles || cFiles.length === 0) continue;
      keptCompNames.add(c.name);
      const loc = cFiles.reduce((sum, f) => sum + (f.loc || 0), 0);
      const violations = (c.violations || []).filter((v) => keptFilePaths.has(v.file));
      violationsCount += violations.length;
      const openFindings = (c.open_findings || []).filter((of) => {
        const refs = Array.isArray(of.files) ? of.files : [];
        if (refs.length === 0) return true;
        return refs.some((r) => keptFilePaths.has(stripLineSuffix(r)));
      });
      for (const of of openFindings) openFindingIds.add(of.id);
      const fragDirs = (c.fragmentation_dirs || []).filter((d) => keptDirs.has(d.dir));
      components.push({
        ...c,
        files: cFiles.length,
        loc,
        violations,
        open_findings: openFindings,
        fragmentation_dirs: fragDirs,
      });
    }

    const remapUnmatched = (list) => {
      if (!Array.isArray(list) || list.length === 0) return [];
      const out = [];
      for (const [oldFid, line, spec] of list) {
        const nf = oldToNewFileId.get(oldFid);
        if (nf !== undefined) out.push([nf, line, spec]);
      }
      return out;
    };

    const prelimCompEdges = [];
    const keptCompEdgeKeys = new Set();
    for (const e of rawModel.component_edges || []) {
      if (!keptCompNames.has(e.from) || !keptCompNames.has(e.to)) continue;
      const key = `${e.from}=>${e.to}`;
      const unmatched = remapUnmatched(e.unmatched_imports);
      if (origCrossCompPairs.has(key)) {
        const cnt = (filteredCrossCompCounts.get(key) || 0) + unmatched.length;
        if (cnt === 0) continue;
        keptCompEdgeKeys.add(key);
        prelimCompEdges.push({
          ...e,
          count: cnt,
          forbidden: filteredForbiddenCompPairs.has(key),
          in_cycle: false,
          ...(unmatched.length > 0 ? { unmatched_imports: unmatched } : { unmatched_imports: undefined }),
        });
      } else {
        if (Array.isArray(e.unmatched_imports) && e.unmatched_imports.length > 0 && unmatched.length === 0) continue;
        keptCompEdgeKeys.add(key);
        prelimCompEdges.push({
          ...e,
          ...(unmatched.length > 0 ? { count: unmatched.length, unmatched_imports: unmatched } : {}),
          in_cycle: false,
        });
      }
    }

    const componentCycles = (rawModel.component_cycles || []).filter((cyc) => {
      if (!Array.isArray(cyc) || cyc.length < 3) return false;
      for (let i = 0; i < cyc.length - 1; i += 1) {
        if (!keptCompEdgeKeys.has(`${cyc[i]}=>${cyc[i + 1]}`)) return false;
      }
      return true;
    });
    const cycleEdgeSet = new Set();
    for (const cyc of componentCycles) {
      for (let i = 0; i < cyc.length - 1; i += 1) cycleEdgeSet.add(`${cyc[i]}=>${cyc[i + 1]}`);
    }
    const componentEdges = prelimCompEdges.map((e) => ({
      ...e,
      in_cycle: cycleEdgeSet.has(`${e.from}=>${e.to}`),
    }));

    const fileCycles = (rawModel.file_cycles || []).filter(
      (cyc) => Array.isArray(cyc) && cyc.length >= 2 && cyc.every((p) => keptFilePaths.has(p)),
    );

    const oldToNewSymId = new Map();
    const symbols = [];
    for (const t of rawModel.symbols || []) {
      const nf = oldToNewFileId.get(t[1]);
      if (nf === undefined) continue;
      const newSymId = symbols.length;
      oldToNewSymId.set(t[0], newSymId);
      symbols.push([newSymId, nf, t[2], t[3], t[4], t[5], t[6], t[7], t[8]]);
    }

    const callEdges = [];
    for (const [u, v] of rawModel.call_edges || []) {
      const nu = oldToNewSymId.get(u);
      const nv = oldToNewSymId.get(v);
      if (nu !== undefined && nv !== undefined) callEdges.push([nu, nv]);
    }

    return {
      meta: {
        ...rawModel.meta,
        components_count: components.length,
        files_count: files.length,
        symbols_count: symbols.length,
        call_edges_count: callEdges.length,
        violations_count: violationsCount,
        cycles_count: componentCycles.length + fileCycles.length,
        component_cycles_count: componentCycles.length,
        file_cycles_count: fileCycles.length,
        fragmentation_count: Object.keys(fragmentationDirs).length,
        open_findings_count: openFindingIds.size,
      },
      components,
      component_edges: componentEdges,
      component_cycles: componentCycles,
      file_cycles: fileCycles,
      files,
      file_edges: fileEdges,
      fragmentation_dirs: fragmentationDirs,
      symbols,
      call_edges: callEdges,
    };
  }

  function indexModel(m) {
    const compByName = new Map(m.components.map((c) => [c.name, c]));
    const fileIdByPath = new Map(m.files.map((f) => [f.path, f.id]));
    const symList = m.symbols.map((t) => ({
      id: t[0],
      fileId: t[1],
      name: t[2],
      kind: t[3],
      parent: t[4],
      line: t[5],
      endLine: t[6],
      vis: t[7],
      sig: t[8],
    }));
    const symById = new Map(symList.map((s) => [s.id, s]));
    const symsByFile = new Map();
    for (const s of symList) {
      const arr = symsByFile.get(s.fileId) || [];
      arr.push(s);
      symsByFile.set(s.fileId, arr);
    }
    const calleesBySym = new Map();
    const callersBySym = new Map();
    for (const [u, v] of m.call_edges) {
      if (!calleesBySym.has(u)) calleesBySym.set(u, []);
      calleesBySym.get(u).push(v);
      if (!callersBySym.has(v)) callersBySym.set(v, []);
      callersBySym.get(v).push(u);
    }
    return { compByName, fileIdByPath, symList, symById, symsByFile, calleesBySym, callersBySym };
  }

  function symbolDiagnosticFlags(model, sym) {
    const f = model.files[sym.fileId];
    if (!f) return { hasViolation: false, hasFrag: false, hasLedger: false, hasCycle: false };
    return {
      hasViolation: f.violations.length > 0,
      hasFrag: f.in_sibling_cycle || Boolean(model.fragmentation_dirs[f.dir]),
      hasLedger: f.open_findings.length > 0,
      hasCycle: Boolean(f.in_sibling_cycle),
    };
  }

  function buildComponentsGraph(model) {
    const compsWithFileCycles = new Map();
    for (const cyc of model.file_cycles || []) {
      const comps = new Set();
      for (const p of cyc) {
        const f = model.files.find((x) => x.path === p);
        if (f) comps.add(f.component);
      }
      for (const cName of comps) {
        compsWithFileCycles.set(cName, (compsWithFileCycles.get(cName) || 0) + 1);
      }
    }
    const compsInCompCycle = new Set();
    for (const cyc of model.component_cycles || []) {
      for (const cName of cyc) compsInCompCycle.add(cName);
    }

    // Infer subsystem prefix groups when 2+ components share a leading delimiter-separated prefix
    const prefixCounts = new Map();
    const compPrefix = new Map();
    for (const c of model.components) {
      const parts = String(c.name || "").split(/[-/_:]+/).filter(Boolean);
      if (parts.length >= 2) {
        const prefix = parts[0];
        compPrefix.set(c.name, prefix);
        prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
      }
    }

    const nodes = model.components.map((c) => {
      const badges = [];
      const fileCycleCount = compsWithFileCycles.get(c.name) || 0;
      const inCompCycle = compsInCompCycle.has(c.name);
      if (c.violations.length) badges.push({ text: `${c.violations.length} P0`, cls: "danger" });
      if (fileCycleCount > 0) badges.push({ text: `${fileCycleCount} cycle`, cls: "warn" });
      if (c.fragmentation_dirs.length) badges.push({ text: `${c.fragmentation_dirs.length} frag`, cls: "warn" });
      if (c.open_findings.length) badges.push({ text: `${c.open_findings.length} open`, cls: "accent" });
      const rawPrefix = compPrefix.get(c.name);
      const group = rawPrefix && (prefixCounts.get(rawPrefix) || 0) >= 2 ? rawPrefix : "";
      return {
        id: c.name,
        nodeType: "component",
        targetId: c.name,
        label: c.name,
        sub: `${c.files} files · ${c.loc.toLocaleString()} LOC`,
        group,
        badges,
        hasViolation: c.violations.length > 0,
        hasCycle: inCompCycle || fileCycleCount > 0,
        hasFrag: c.fragmentation_dirs.length > 0,
        hasLedger: c.open_findings.length > 0,
      };
    });
    const edges = model.component_edges.map((e) => ({
      from: e.from,
      to: e.to,
      label: `${e.count}`,
      weight: e.count || 1,
      forbidden: e.forbidden,
      cycle: e.in_cycle,
    }));
    return { nodes, edges, nodeW: 246, nodeH: 64, truncation: null };
  }

  function buildComponentFilesGraph(model, idx, compName) {
    const compFiles = model.files.filter((f) => f.component === compName);
    const compFileIds = new Set(compFiles.map((f) => f.id));
    const nodes = compFiles.map((f) => {
      const badges = [];
      if (f.violations.length) badges.push({ text: `${f.violations.length} P0`, cls: "danger" });
      if (f.in_sibling_cycle) badges.push({ text: "cycle", cls: "warn" });
      if (f.open_findings.length) badges.push({ text: `${f.open_findings.length} open`, cls: "accent" });
      if (f.is_entrypoint) badges.push({ text: "entry", cls: "accent" });
      const syms = (idx.symsByFile.get(f.id) || []).length;
      return {
        id: `f:${f.id}`,
        nodeType: "file",
        targetId: f.id,
        label: f.name,
        sub: `${f.loc} LOC · ${syms} sym · ${f.dir.split("/").slice(-2).join("/")}`,
        group: f.dir,
        badges,
        hasViolation: f.violations.length > 0,
        hasCycle: Boolean(f.in_sibling_cycle),
        hasFrag: f.in_sibling_cycle || Boolean(model.fragmentation_dirs[f.dir]),
        hasLedger: f.open_findings.length > 0,
      };
    });

    const edges = [];
    const extIn = new Set();
    const extOut = new Set();
    const extEdgeSet = new Set();

    for (const e of model.file_edges) {
      const inFrom = compFileIds.has(e.from);
      const inTo = compFileIds.has(e.to);
      if (inFrom && inTo) {
        edges.push({ from: `f:${e.from}`, to: `f:${e.to}`, forbidden: e.forbidden, cycle: e.in_sibling_cycle });
      } else if (inFrom && !inTo) {
        const targetComp = model.files[e.to].component;
        extOut.add(targetComp);
        const k = `f:${e.from}=>ext-out:${targetComp}`;
        if (!extEdgeSet.has(k)) {
          extEdgeSet.add(k);
          edges.push({ from: `f:${e.from}`, to: `ext-out:${targetComp}`, forbidden: e.forbidden, cycle: false });
        }
      } else if (!inFrom && inTo) {
        const srcComp = model.files[e.from].component;
        extIn.add(srcComp);
        const k = `ext-in:${srcComp}=>f:${e.to}`;
        if (!extEdgeSet.has(k)) {
          extEdgeSet.add(k);
          edges.push({ from: `ext-in:${srcComp}`, to: `f:${e.to}`, forbidden: e.forbidden, cycle: false });
        }
      }
    }

    for (const cName of [...extIn].sort()) {
      nodes.push({
        id: `ext-in:${cName}`,
        nodeType: "component",
        targetId: cName,
        label: `← ${cName}`,
        sub: "upstream caller component",
        external: true,
        fixedRank: -1,
        badges: [],
      });
    }
    for (const cName of [...extOut].sort()) {
      nodes.push({
        id: `ext-out:${cName}`,
        nodeType: "component",
        targetId: cName,
        label: `${cName} →`,
        sub: "downstream dependency",
        external: true,
        fixedRank: Infinity,
        badges: [],
      });
    }

    return { nodes, edges, nodeW: 224, nodeH: 56, truncation: null };
  }

  function buildFileSymbolsGraph(model, idx, fileId, expandCaps = false) {
    const syms = idx.symsByFile.get(fileId) || [];
    const localIds = new Set(syms.map((s) => s.id));
    const extCap = expandCaps ? 200 : 18;

    const nodes = syms.map((s) => ({
      id: `s:${s.id}`,
      nodeType: "symbol",
      targetId: s.id,
      label: s.parent ? `${s.parent}::${s.name}` : s.name,
      sub: `${s.kind} · L${s.line}–${s.endLine} · ${s.vis}`,
      group: s.parent || "top-level",
      badges: [],
      ...symbolDiagnosticFlags(model, s),
    }));

    const edges = [];
    const extCallers = new Set();
    const extCallees = new Set();
    const allExtCallers = new Set();
    const allExtCallees = new Set();

    for (const s of syms) {
      for (const cid of idx.calleesBySym.get(s.id) || []) {
        if (localIds.has(cid)) {
          edges.push({ from: `s:${s.id}`, to: `s:${cid}` });
        } else {
          allExtCallees.add(cid);
          if (extCallees.has(cid) || extCallees.size < extCap) {
            extCallees.add(cid);
            edges.push({ from: `s:${s.id}`, to: `ext-s:${cid}` });
          }
        }
      }
      for (const cid of idx.callersBySym.get(s.id) || []) {
        if (!localIds.has(cid)) {
          allExtCallers.add(cid);
          if (extCallers.has(cid) || extCallers.size < extCap) {
            extCallers.add(cid);
            edges.push({ from: `ext-c:${cid}`, to: `s:${s.id}` });
          }
        }
      }
    }

    for (const cid of extCallers) {
      const c = idx.symById.get(cid);
      const cf = model.files[c.fileId];
      nodes.push({
        id: `ext-c:${cid}`,
        nodeType: "symbol",
        targetId: cid,
        label: c.parent ? `${c.parent}::${c.name}` : c.name,
        sub: `← ${cf.name}:${c.line}`,
        external: true,
        fixedRank: -1,
        badges: [],
        ...symbolDiagnosticFlags(model, c),
      });
    }
    for (const cid of extCallees) {
      const c = idx.symById.get(cid);
      const cf = model.files[c.fileId];
      nodes.push({
        id: `ext-s:${cid}`,
        nodeType: "symbol",
        targetId: cid,
        label: c.parent ? `${c.parent}::${c.name}` : c.name,
        sub: `→ ${cf.name}:${c.line}`,
        external: true,
        fixedRank: Infinity,
        badges: [],
        ...symbolDiagnosticFlags(model, c),
      });
    }

    const omittedCallers = Math.max(0, allExtCallers.size - extCallers.size);
    const omittedCallees = Math.max(0, allExtCallees.size - extCallees.size);
    let truncation = null;
    if (omittedCallers > 0 || omittedCallees > 0) {
      const parts = [];
      if (omittedCallers > 0) parts.push(`${omittedCallers} external caller${omittedCallers === 1 ? "" : "s"}`);
      if (omittedCallees > 0) parts.push(`${omittedCallees} external callee${omittedCallees === 1 ? "" : "s"}`);
      truncation = { message: `External symbol cap reached — omitted ${parts.join(" and ")}.`, canExpand: !expandCaps };
    }

    return { nodes, edges, nodeW: 228, nodeH: 56, truncation };
  }

  function buildCallPathGraph(model, idx, rootSymId, maxDepth, expandCaps = false) {
    const rankMap = new Map([[rootSymId, 0]]);
    const edges = [];
    const edgeSet = new Set();

    const perNodeCap = expandCaps ? 100 : 14;
    const downNodeCap = expandCaps ? 260 : 90;
    const totalNodeCap = expandCaps ? 420 : 130;
    let omittedEdges = 0;
    let omittedNodes = 0;

    let frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const u of frontier) {
        const list = idx.calleesBySym.get(u) || [];
        if (list.length > perNodeCap) omittedEdges += list.length - perNodeCap;
        for (const v of list.slice(0, perNodeCap)) {
          const k = `${u}=>${v}`;
          if (rankMap.has(v) || rankMap.size < downNodeCap) {
            if (!edgeSet.has(k)) {
              edgeSet.add(k);
              edges.push({ from: `s:${u}`, to: `s:${v}` });
            }
            if (!rankMap.has(v)) {
              rankMap.set(v, d);
              next.push(v);
            }
          } else {
            omittedNodes += 1;
          }
        }
      }
      frontier = next;
    }

    frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const v of frontier) {
        const list = idx.callersBySym.get(v) || [];
        if (list.length > perNodeCap) omittedEdges += list.length - perNodeCap;
        for (const u of list.slice(0, perNodeCap)) {
          const k = `${u}=>${v}`;
          if (rankMap.has(u) || rankMap.size < totalNodeCap) {
            if (!edgeSet.has(k)) {
              edgeSet.add(k);
              edges.push({ from: `s:${u}`, to: `s:${v}` });
            }
            if (!rankMap.has(u)) {
              rankMap.set(u, -d);
              next.push(u);
            }
          } else {
            omittedNodes += 1;
          }
        }
      }
      frontier = next;
    }

    const nodes = [];
    for (const [sid, rank] of rankMap.entries()) {
      const s = idx.symById.get(sid);
      const f = model.files[s.fileId];
      nodes.push({
        id: `s:${sid}`,
        nodeType: "symbol",
        targetId: sid,
        label: s.parent ? `${s.parent}::${s.name}` : s.name,
        sub: `${f.name}:${s.line} · ${f.component}`,
        fixedRank: rank,
        isFocus: sid === rootSymId,
        badges: sid === rootSymId ? [{ text: "focus", cls: "accent" }] : [],
        ...symbolDiagnosticFlags(model, s),
      });
    }

    let truncation = null;
    if (omittedEdges > 0 || omittedNodes > 0) {
      const omittedTotal = omittedEdges + omittedNodes;
      truncation = {
        message: `Call-path view capped at ${nodes.length} nodes (${omittedTotal} additional branch${omittedTotal === 1 ? "" : "es"} omitted).`,
        canExpand: !expandCaps,
      };
    }

    return { nodes, edges, nodeW: 232, nodeH: 58, truncation };
  }

  function buildGraphForView(model, idx, view, opts = {}) {
    const expandCaps = Boolean(opts.expandCaps);
    if (view.level === "components") return buildComponentsGraph(model);
    if (view.level === "component") return buildComponentFilesGraph(model, idx, view.compName);
    if (view.level === "file") return buildFileSymbolsGraph(model, idx, view.fileId, expandCaps);
    return buildCallPathGraph(model, idx, view.symId, view.depth || 2, expandCaps);
  }

  function describeViewForPersist(model, idx, view) {
    if (!model || !view) return null;
    if (view.level === "components") return { level: "components" };
    if (view.level === "component") return { level: "component", compName: view.compName };
    if (view.level === "file") {
      const f = model.files[view.fileId];
      return f ? { level: "file", filePath: f.path } : null;
    }
    if (view.level === "callpath") {
      const s = idx.symById.get(view.symId);
      const f = s ? model.files[s.fileId] : null;
      return s && f
        ? { level: "callpath", filePath: f.path, symName: s.name, symParent: s.parent || "", depth: view.depth || 2 }
        : null;
    }
    return null;
  }

  function resolvePersistedView(model, idx, desc) {
    if (!desc || !model || !idx) return null;
    if (desc.level === "components") return { level: "components" };
    if (desc.level === "component" && idx.compByName.has(desc.compName)) {
      return { level: "component", compName: desc.compName };
    }
    if (desc.level === "file" && desc.filePath && idx.fileIdByPath.has(desc.filePath)) {
      return { level: "file", fileId: idx.fileIdByPath.get(desc.filePath) };
    }
    if (desc.level === "callpath" && desc.filePath && desc.symName && idx.fileIdByPath.has(desc.filePath)) {
      const fid = idx.fileIdByPath.get(desc.filePath);
      const syms = idx.symsByFile.get(fid) || [];
      const exact = syms.find((s) => s.name === desc.symName && (s.parent || "") === (desc.symParent || ""));
      const fallback = exact || syms.find((s) => s.name === desc.symName);
      if (fallback) {
        return { level: "callpath", symId: fallback.id, depth: Number(desc.depth) || 2 };
      }
      return { level: "file", fileId: fid };
    }
    return null;
  }

  function viewsEqual(a, b) {
    if (!a || !b || a.level !== b.level) return false;
    if (a.level === "components") return true;
    if (a.level === "component") return a.compName === b.compName;
    if (a.level === "file") return a.fileId === b.fileId;
    if (a.level === "callpath") return a.symId === b.symId && (a.depth || 2) === (b.depth || 2);
    return false;
  }

  const api = {
    formatLanguageLabel,
    collectLanguageStats,
    filterModelByLanguages,
    indexModel,
    buildGraphForView,
    buildComponentsGraph,
    buildComponentFilesGraph,
    buildFileSymbolsGraph,
    buildCallPathGraph,
    describeViewForPersist,
    resolvePersistedView,
    viewsEqual,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ClarityGraphModel = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
