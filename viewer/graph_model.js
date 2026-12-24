/**
 * Pure model indexing, 4-level graph projection, and view persistence helpers.
 * Shared between browser viewer (window.ClarityGraphModel) and Node unit tests.
 */

(function initGraphModel(root) {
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
    const nodes = model.components.map((c) => {
      const badges = [];
      if (c.violations.length) badges.push({ text: `${c.violations.length} P0`, cls: "danger" });
      if (c.fragmentation_dirs.length) badges.push({ text: `${c.fragmentation_dirs.length} frag`, cls: "warn" });
      if (c.open_findings.length) badges.push({ text: `${c.open_findings.length} open`, cls: "accent" });
      return {
        id: c.name,
        nodeType: "component",
        targetId: c.name,
        label: c.name,
        sub: `${c.files} files · ${c.loc.toLocaleString()} LOC`,
        badges,
        hasViolation: c.violations.length > 0,
        hasFrag: c.fragmentation_dirs.length > 0,
        hasLedger: c.open_findings.length > 0,
      };
    });
    const edges = model.component_edges.map((e) => ({
      from: e.from,
      to: e.to,
      label: `${e.count}`,
      forbidden: e.forbidden,
      cycle: e.in_cycle,
    }));
    return { nodes, edges, nodeW: 224, nodeH: 60, truncation: null };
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
