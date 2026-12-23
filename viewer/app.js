/**
 * Interactive multi-level SVG graph explorer for Clarity Visualize.
 * Levels: Components -> Files inside Component -> Functions inside File -> Multi-hop Call Path Trace.
 */

(function initApp() {
  const { layoutLayeredGraph, routeEdge } = window.ClarityLayout;
  const { renderInspector, setupSearch } = window.ClarityInspector;

  let model = null;
  let idx = null;
  let search = null;

  function indexModel(m) {
    const compByName = new Map(m.components.map((c) => [c.name, c]));
    const fileIdByPath = new Map(m.files.map((f) => [f.path, f.id]));
    const symList = m.symbols.map((t) => ({
      id: t[0], fileId: t[1], name: t[2], kind: t[3], parent: t[4], line: t[5], endLine: t[6], vis: t[7], sig: t[8],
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

  function symsByFileGet(fid) { return idx.symsByFile.get(fid) || []; }
  function calleesGet(sid) { return idx.calleesBySym.get(sid) || []; }
  function callersGet(sid) { return idx.callersBySym.get(sid) || []; }
  function symGet(sid) { return idx.symById.get(sid); }

  const state = {
    view: { level: "components" },
    history: [],
    selected: null,
    direction: "LR",
    overlays: { violations: false, cycles: false, frag: false, ledger: false },
    pan: { x: 0, y: 0, k: 1 },
    graph: { nodes: [], edges: [], positions: new Map(), width: 800, height: 600 },
  };

  const svg = document.getElementById("graph-svg");
  const viewport = document.getElementById("viewport");
  const edgesLayer = document.getElementById("edges-layer");
  const nodesLayer = document.getElementById("nodes-layer");
  const inspectorEl = document.getElementById("inspector");
  const crumbsEl = document.getElementById("breadcrumbs");
  const depthBar = document.getElementById("depth-bar");

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function applyTransform() {
    viewport.setAttribute("transform", `translate(${state.pan.x},${state.pan.y}) scale(${state.pan.k})`);
  }

  function fitViewport() {
    const rect = svg.getBoundingClientRect();
    const gw = Math.max(1, state.graph.width);
    const gh = Math.max(1, state.graph.height);
    const scale = Math.min(1.15, Math.max(0.18, Math.min((rect.width - 40) / gw, (rect.height - 60) / gh)));
    state.pan.k = scale;
    state.pan.x = (rect.width - gw * scale) / 2;
    state.pan.y = (rect.height - gh * scale) / 2;
    applyTransform();
  }

  function buildCurrentGraph() {
    const v = state.view;
    if (v.level === "components") return buildComponentsGraph();
    if (v.level === "component") return buildComponentFilesGraph(v.compName);
    if (v.level === "file") return buildFileSymbolsGraph(v.fileId);
    return buildCallPathGraph(v.symId, v.depth || 2);
  }

  function buildComponentsGraph() {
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
    return { nodes, edges, nodeW: 204, nodeH: 56 };
  }

  function buildComponentFilesGraph(compName) {
    const compFiles = model.files.filter((f) => f.component === compName);
    const compFileIds = new Set(compFiles.map((f) => f.id));
    const nodes = compFiles.map((f) => {
      const badges = [];
      if (f.violations.length) badges.push({ text: `${f.violations.length} P0`, cls: "danger" });
      if (f.in_sibling_cycle) badges.push({ text: "cycle", cls: "warn" });
      if (f.is_entrypoint) badges.push({ text: "entry", cls: "accent" });
      const syms = symsByFileGet(f.id).length;
      return {
        id: `f:${f.id}`,
        nodeType: "file",
        targetId: f.id,
        label: f.name,
        sub: `${f.loc}L · ${syms} sym · ${f.dir.split("/").slice(-2).join("/")}`,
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

    return { nodes, edges, nodeW: 214, nodeH: 54 };
  }

  function buildFileSymbolsGraph(fileId) {
    const syms = symsByFileGet(fileId);
    const localIds = new Set(syms.map((s) => s.id));
    const nodes = syms.map((s) => ({
      id: `s:${s.id}`,
      nodeType: "symbol",
      targetId: s.id,
      label: s.parent ? `${s.parent}::${s.name}` : s.name,
      sub: `${s.kind} · L${s.line}–${s.endLine} · ${s.vis}`,
      group: s.parent || "top-level",
      badges: [],
    }));

    const edges = [];
    const extCallers = new Set();
    const extCallees = new Set();
    for (const s of syms) {
      for (const cid of calleesGet(s.id)) {
        if (localIds.has(cid)) {
          edges.push({ from: `s:${s.id}`, to: `s:${cid}` });
        } else if (extCallees.size < 18) {
          extCallees.add(cid);
          edges.push({ from: `s:${s.id}`, to: `ext-s:${cid}` });
        }
      }
      for (const cid of callersGet(s.id)) {
        if (!localIds.has(cid) && extCallers.size < 18) {
          extCallers.add(cid);
          edges.push({ from: `ext-c:${cid}`, to: `s:${s.id}` });
        }
      }
    }

    for (const cid of extCallers) {
      const c = symGet(cid);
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
      });
    }
    for (const cid of extCallees) {
      const c = symGet(cid);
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
      });
    }

    return { nodes, edges, nodeW: 220, nodeH: 52 };
  }

  function buildCallPathGraph(rootSymId, maxDepth) {
    const rankMap = new Map([[rootSymId, 0]]);
    const edges = [];
    const edgeSet = new Set();

    // BFS downstream callees (+1..+maxDepth)
    let frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const u of frontier) {
        for (const v of calleesGet(u).slice(0, 14)) {
          const k = `${u}=>${v}`;
          if (!edgeSet.has(k)) {
            edgeSet.add(k);
            edges.push({ from: `s:${u}`, to: `s:${v}` });
          }
          if (!rankMap.has(v) && rankMap.size < 90) {
            rankMap.set(v, d);
            next.push(v);
          }
        }
      }
      frontier = next;
    }

    // BFS upstream callers (-1..-maxDepth)
    frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const v of frontier) {
        for (const u of callersGet(v).slice(0, 14)) {
          const k = `${u}=>${v}`;
          if (!edgeSet.has(k)) {
            edgeSet.add(k);
            edges.push({ from: `s:${u}`, to: `s:${v}` });
          }
          if (!rankMap.has(u) && rankMap.size < 130) {
            rankMap.set(u, -d);
            next.push(u);
          }
        }
      }
      frontier = next;
    }

    const nodes = [];
    for (const [sid, rank] of rankMap.entries()) {
      const s = symGet(sid);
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
      });
    }
    return { nodes, edges, nodeW: 224, nodeH: 54 };
  }

  function render() {
    const built = buildCurrentGraph();
    const layout = layoutLayeredGraph(built.nodes, built.edges, {
      direction: state.direction,
      nodeW: built.nodeW,
      nodeH: built.nodeH,
    });
    state.graph = { ...built, ...layout };

    depthBar.classList.toggle("visible", state.view.level === "callpath");
    if (state.view.level === "callpath") {
      depthBar.querySelectorAll("[data-depth]").forEach((b) => {
        b.classList.toggle("active", Number(b.getAttribute("data-depth")) === (state.view.depth || 2));
      });
    }

    drawSvg();
    renderBreadcrumbs();
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
    fitViewport();
  }

  function drawSvg() {
    edgesLayer.innerHTML = "";
    nodesLayer.innerHTML = "";
    const { nodes, edges, positions } = state.graph;
    const edgeEls = [];
    const nodeEls = new Map();

    for (const e of edges) {
      const src = positions.get(e.from);
      const dst = positions.get(e.to);
      if (!src || !dst) continue;
      const cls = ["edge-path"];
      if (e.forbidden) cls.push("forbidden");
      else if (e.cycle) cls.push("cycle");
      const marker = e.forbidden ? "url(#arrow-danger)" : e.cycle ? "url(#arrow-warn)" : "url(#arrow)";
      const pathEl = svgEl("path", {
        d: routeEdge(src, dst, state.direction),
        class: cls.join(" "),
        "marker-end": marker,
      });
      edgesLayer.appendChild(pathEl);
      edgeEls.push({ edge: e, el: pathEl });
    }

    for (const n of nodes) {
      const pos = positions.get(n.id);
      if (!pos) continue;
      const gCls = ["node-g"];
      if (n.external) gCls.push("external");
      if (n.hasViolation) gCls.push("has-violation");
      else if (n.hasFrag) gCls.push("has-frag");
      if (n.isFocus) gCls.push("focus-node");
      if (state.selected && state.selected.type === n.nodeType && state.selected.id === n.targetId) {
        gCls.push("selected");
      }

      const g = svgEl("g", { class: gCls.join(" "), transform: `translate(${pos.x},${pos.y})` });
      g.appendChild(svgEl("rect", { class: "node-rect", width: pos.w, height: pos.h }));

      const labelTxt = n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label;
      const titleEl = svgEl("text", { class: "node-title", x: 10, y: 22 });
      titleEl.textContent = labelTxt;
      g.appendChild(titleEl);

      const subTxt = n.sub.length > 32 ? `${n.sub.slice(0, 31)}…` : n.sub;
      const subEl = svgEl("text", { class: "node-sub", x: 10, y: 40 });
      subEl.textContent = subTxt;
      g.appendChild(subEl);

      let bx = pos.w - 8;
      for (const b of n.badges || []) {
        const bw = b.text.length * 6.3 + 10;
        bx -= bw;
        const fill = b.cls === "danger" ? "var(--danger-soft)" : b.cls === "warn" ? "var(--warn-soft)" : "var(--accent-soft)";
        const col = b.cls === "danger" ? "var(--danger)" : b.cls === "warn" ? "var(--warn)" : "var(--accent)";
        g.appendChild(svgEl("rect", { class: "node-badge-bg", x: bx, y: 6, width: bw, height: 15, fill }));
        const bt = svgEl("text", { class: "node-badge-txt", x: bx + 5, y: 17, fill: col });
        bt.textContent = b.text;
        g.appendChild(bt);
        bx -= 4;
      }

      // Click to select/highlight, double-click to drill down, drag to reposition
      let moved = false;
      g.addEventListener("mousedown", (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        moved = false;
        const startX = ev.clientX;
        const startY = ev.clientY;
        const origX = pos.x;
        const origY = pos.y;
        const onMove = (me) => {
          const dx = (me.clientX - startX) / state.pan.k;
          const dy = (me.clientY - startY) / state.pan.k;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
          pos.x = origX + dx;
          pos.y = origY + dy;
          g.setAttribute("transform", `translate(${pos.x},${pos.y})`);
          for (const item of edgeEls) {
            if (item.edge.from === n.id || item.edge.to === n.id) {
              item.el.setAttribute("d", routeEdge(positions.get(item.edge.from), positions.get(item.edge.to), state.direction));
            }
          }
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (moved) return;
        state.selected = { type: n.nodeType, id: n.targetId, graphNodeId: n.id };
        applyHighlight(nodeEls, edgeEls);
        renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
      });

      g.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        if (n.nodeType === "component") actions.openComponent(n.targetId);
        else if (n.nodeType === "file") actions.openFile(n.targetId);
        else if (n.nodeType === "symbol") actions.openCallPath(n.targetId);
      });

      nodesLayer.appendChild(g);
      nodeEls.set(n.id, { node: n, el: g });
    }

    state.rendered = { nodeEls, edgeEls };
    applyHighlight(nodeEls, edgeEls);
  }

  function applyHighlight(nodeEls, edgeEls) {
    const selGid = state.selected?.graphNodeId || null;
    const activeOverlays = Object.entries(state.overlays).filter(([, on]) => on).map(([k]) => k);
    const connected = new Set(selGid ? [selGid] : []);

    for (const { edge, el } of edgeEls) {
      el.classList.remove("hl-in", "hl-out", "dim");
      if (selGid) {
        if (edge.from === selGid) { el.classList.add("hl-out"); connected.add(edge.to); }
        else if (edge.to === selGid) { el.classList.add("hl-in"); connected.add(edge.from); }
        else el.classList.add("dim");
      } else if (activeOverlays.length > 0) {
        const hit =
          (state.overlays.violations && edge.forbidden) ||
          (state.overlays.cycles && edge.cycle);
        if (!hit) el.classList.add("dim");
      }
    }

    for (const [gid, { node, el }] of nodeEls.entries()) {
      el.classList.remove("dim", "selected");
      if (selGid) {
        if (gid === selGid) el.classList.add("selected");
        if (!connected.has(gid)) el.classList.add("dim");
      } else if (activeOverlays.length > 0) {
        const hit =
          (state.overlays.violations && node.hasViolation) ||
          (state.overlays.frag && node.hasFrag) ||
          (state.overlays.ledger && node.hasLedger) ||
          (state.overlays.cycles && edgeEls.some((x) => x.edge.cycle && (x.edge.from === gid || x.edge.to === gid)));
        if (!hit) el.classList.add("dim");
      }
    }
  }

  function renderBreadcrumbs() {
    const items = [{ label: `${model.meta.repo_name} (${model.meta.components_count})`, action: () => navigate({ level: "components" }) }];
    const v = state.view;
    if (v.level === "component") {
      items.push({ label: v.compName, active: true });
    } else if (v.level === "file") {
      const f = model.files[v.fileId];
      items.push({ label: f.component, action: () => actions.openComponent(f.component) });
      items.push({ label: f.name, active: true });
    } else if (v.level === "callpath") {
      const s = symGet(v.symId);
      const f = model.files[s.fileId];
      items.push({ label: f.component, action: () => actions.openComponent(f.component) });
      items.push({ label: f.name, action: () => actions.openFile(f.id) });
      items.push({ label: `${s.parent ? `${s.parent}::` : ""}${s.name}()`, active: true });
    } else {
      items[0].active = true;
    }

    crumbsEl.innerHTML = "";
    items.forEach((it, i) => {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.className = "crumb-sep";
        sep.textContent = "/";
        crumbsEl.appendChild(sep);
      }
      const btn = document.createElement("button");
      btn.className = `crumb ${it.active ? "active" : ""}`;
      btn.textContent = it.label;
      if (it.action && !it.active) btn.addEventListener("click", it.action);
      crumbsEl.appendChild(btn);
    });
  }

  function navigate(nextView, selected = null, pushHistory = true) {
    if (pushHistory) state.history.push(state.view);
    state.view = nextView;
    state.selected = selected;
    render();
  }

  const actions = {
    openComponent: (compName) => navigate({ level: "component", compName }, { type: "component", id: compName }),
    openFile: (fileId) => navigate({ level: "file", fileId }, { type: "file", id: fileId }),
    openCallPath: (symId, depth = state.view.depth || 2) =>
      navigate({ level: "callpath", symId, depth }, { type: "symbol", id: symId, graphNodeId: `s:${symId}` }),
    selectNode: (type, id) => {
      state.selected = { type, id };
      renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
    },
    goBack: () => {
      const prev = state.history.pop();
      if (prev) navigate(prev, null, false);
    },
  };

  // Pan & zoom interactions
  svg.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    svg.classList.add("panning");
    const sx = e.clientX - state.pan.x;
    const sy = e.clientY - state.pan.y;
    const onMove = (me) => {
      state.pan.x = me.clientX - sx;
      state.pan.y = me.clientY - sy;
      applyTransform();
    };
    const onUp = () => {
      svg.classList.remove("panning");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  svg.addEventListener("click", () => {
    state.selected = null;
    if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
  });

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextK = Math.min(2.6, Math.max(0.14, state.pan.k * factor));
    state.pan.x = mx - ((mx - state.pan.x) / state.pan.k) * nextK;
    state.pan.y = my - ((my - state.pan.y) / state.pan.k) * nextK;
    state.pan.k = nextK;
    applyTransform();
  }, { passive: false });

  // Toolbar controls
  document.getElementById("btn-search").addEventListener("click", () => search?.open());
  document.getElementById("btn-fit").addEventListener("click", fitViewport);
  document.getElementById("btn-zoom-in").addEventListener("click", () => { state.pan.k = Math.min(2.6, state.pan.k * 1.2); applyTransform(); });
  document.getElementById("btn-zoom-out").addEventListener("click", () => { state.pan.k = Math.max(0.14, state.pan.k / 1.2); applyTransform(); });
  document.getElementById("btn-back").addEventListener("click", actions.goBack);
  document.getElementById("btn-dir").addEventListener("click", (e) => {
    state.direction = state.direction === "LR" ? "TB" : "LR";
    e.currentTarget.textContent = state.direction === "LR" ? "Layout: LR" : "Layout: TB";
    if (model) render();
  });
  document.getElementById("btn-theme").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
  });
  document.getElementById("btn-inspector").addEventListener("click", () => {
    document.getElementById("main-grid").classList.toggle("inspector-closed");
  });

  document.querySelectorAll("[data-overlay]").forEach((btn) => {
    const key = btn.getAttribute("data-overlay");
    btn.addEventListener("click", () => {
      state.overlays[key] = !state.overlays[key];
      btn.classList.toggle("active", state.overlays[key]);
      if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    });
  });

  depthBar.querySelectorAll("[data-depth]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.view.level === "callpath") {
        actions.openCallPath(state.view.symId, Number(btn.getAttribute("data-depth")));
      }
    });
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      search?.open();
    } else if (e.key === "/" && !search?.isOpen() && document.activeElement?.tagName !== "INPUT") {
      e.preventDefault();
      search?.open();
    } else if (e.key === "Escape" && !search?.isOpen()) {
      state.selected = null;
      if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
      if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
    } else if (e.key === "f" && !search?.isOpen() && document.activeElement?.tagName !== "INPUT") {
      fitViewport();
    }
  });

  if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.setAttribute("data-theme", "dark");
  }

  // Static viewer loader: loads ?data=<file://.../graph.js>, with file-picker/dropzone fallback
  const loaderOverlay = document.getElementById("loader-overlay");
  const loaderMsg = document.getElementById("loader-msg");
  const loaderHint = document.getElementById("loader-hint");
  const filePicker = document.getElementById("file-picker");
  const dropzone = document.getElementById("dropzone");

  function showLoader(message, hintPath) {
    if (message) loaderMsg.textContent = message;
    if (hintPath) {
      loaderHint.textContent = hintPath;
      loaderHint.style.display = "block";
    } else {
      loaderHint.style.display = "none";
    }
    loaderOverlay.classList.add("open");
  }

  const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
  const refreshBtn = document.getElementById("btn-refresh");
  if (isHttp && refreshBtn) {
    refreshBtn.style.display = "inline-flex";
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.textContent = "Scanning…";
      refreshBtn.disabled = true;
      try {
        const res = await fetch("/api/refresh", { method: "POST" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const nextModel = await res.json();
        const prevView = state.view;
        mountModel(nextModel, prevView);
      } catch (err) {
        showLoader(`Refresh failed: ${err.message}`, "");
      } finally {
        refreshBtn.textContent = "Refresh";
        refreshBtn.disabled = false;
      }
    });
  }

  function mountModel(nextModel, preserveView = null) {
    model = nextModel;
    idx = indexModel(model);
    state.view = preserveView && preserveView.level === "component" && idx.compByName.has(preserveView.compName)
      ? preserveView
      : { level: "components" };
    state.history = [];
    state.selected = null;
    document.title = `Clarity Map — ${model.meta.repo_name} (${model.meta.scope})`;
    document.getElementById("count-violations").textContent = String(model.meta.violations_count);
    document.getElementById("count-cycles").textContent = String(model.meta.cycles_count);
    document.getElementById("count-frag").textContent = String(model.meta.fragmentation_count);
    document.getElementById("count-ledger").textContent = String(model.meta.open_findings_count);
    search = setupSearch(model, idx, actions);
    loaderOverlay.classList.remove("open");
    render();
  }

  function parseGraphText(rawText) {
    const trimmed = rawText.trim();
    const jsonStart = trimmed.indexOf("{");
    const jsonEnd = trimmed.lastIndexOf("}");
    if (jsonStart === -1 || jsonEnd <= jsonStart) throw new Error("Not a valid Clarity graph snapshot");
    return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
  }

  function loadFromFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        mountModel(parseGraphText(String(reader.result || "")));
      } catch (err) {
        showLoader(`Could not parse ${file.name}: ${err.message}`, "");
      }
    };
    reader.readAsText(file);
  }

  document.getElementById("btn-load").addEventListener("click", () => showLoader("Select or drop a .clarity/graph.js (or .json) file:", ""));
  document.getElementById("btn-pick-file").addEventListener("click", () => filePicker.click());
  filePicker.addEventListener("change", () => { if (filePicker.files?.[0]) loadFromFile(filePicker.files[0]); });
  loaderOverlay.addEventListener("click", (e) => { if (e.target === loaderOverlay && model) loaderOverlay.classList.remove("open"); });
  ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
  dropzone.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.[0]) loadFromFile(e.dataTransfer.files[0]); });

  const dataParam = new URLSearchParams(window.location.search).get("data");
  if (isHttp) {
    fetch("/api/graph")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => mountModel(data))
      .catch((err) => showLoader(`Could not load /api/graph: ${err.message}`, ""));
  } else if (window.CLARITY_MODEL) {
    mountModel(window.CLARITY_MODEL);
  } else if (dataParam) {
    const s = document.createElement("script");
    s.src = dataParam;
    s.onload = () => {
      if (window.CLARITY_MODEL) mountModel(window.CLARITY_MODEL);
      else showLoader("Loaded file did not define CLARITY_MODEL. Pick a .clarity/graph.js file:", dataParam.replace(/^file:\/\//, ""));
    };
    s.onerror = () => {
      showLoader(
        "Your browser blocked cross-directory file:// script loading. Choose or drop the graph file below:",
        decodeURI(dataParam.replace(/^file:\/\//, "")),
      );
    };
    document.head.appendChild(s);
  } else {
    showLoader("Run `clarity visualize` in a repo, then select or drop its .clarity/graph.js file:", "");
  }
})();
