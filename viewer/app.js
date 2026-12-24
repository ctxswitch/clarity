/**
 * Interactive multi-level SVG graph explorer for Clarity Visualize.
 * Levels: Components -> Files inside Component -> Functions inside File -> Multi-hop Call Path Trace.
 */

(function initApp() {
  const { layoutLayeredGraph, routeEdge, edgeMidpoint, isBackEdge } = window.ClarityLayout;
  const { renderInspector, setupSearch } = window.ClarityInspector;

  const THEME_STORAGE_KEY = "clarity-viewer-theme";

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
    direction: "TB",
    overlays: { violations: false, cycles: false, frag: false, ledger: false },
    expandCaps: false,
    onboardDismissed: false,
    pan: { x: 0, y: 0, k: 1 },
    graph: {
      nodes: [],
      edges: [],
      positions: new Map(),
      groups: [],
      rankBrackets: [],
      bounds: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
      width: 800,
      height: 600,
      truncation: null,
    },
    rendered: null,
  };

  // DOM references
  const mainGrid = document.getElementById("main-grid");
  const svg = document.getElementById("graph-svg");
  const viewport = document.getElementById("viewport");
  const groupsLayer = document.getElementById("groups-layer");
  const edgesLayer = document.getElementById("edges-layer");
  const edgeLabelsLayer = document.getElementById("edge-labels-layer");
  const nodesLayer = document.getElementById("nodes-layer");
  const inspectorEl = document.getElementById("inspector");
  const inspectorScrim = document.getElementById("inspector-scrim");
  const crumbsEl = document.getElementById("breadcrumbs");
  const depthBar = document.getElementById("depth-bar");
  const legendHint = document.getElementById("legend-hint");
  const canvasLegend = document.getElementById("canvas-legend");

  const btnBack = document.getElementById("btn-back");
  const btnDir = document.getElementById("btn-dir");
  const menuDir = document.getElementById("menu-dir");
  const btnRefresh = document.getElementById("btn-refresh");
  const menuRefresh = document.getElementById("menu-refresh");
  const btnInspector = document.getElementById("btn-inspector");
  const btnTheme = document.getElementById("btn-theme");
  const btnHealth = document.getElementById("btn-health");
  const healthMenu = document.getElementById("health-menu");
  const btnMore = document.getElementById("btn-more");
  const moreMenu = document.getElementById("more-menu");

  const bannerOnboard = document.getElementById("banner-onboard");
  const bannerOnboardText = document.getElementById("banner-onboard-text");
  const bannerOverlay = document.getElementById("banner-overlay");
  const bannerOverlayText = document.getElementById("banner-overlay-text");
  const btnOverlayClearSel = document.getElementById("btn-overlay-clear-sel");
  const bannerTruncation = document.getElementById("banner-truncation");
  const bannerTruncationText = document.getElementById("banner-truncation-text");
  const btnExpandCaps = document.getElementById("btn-expand-caps");
  const toastError = document.getElementById("toast-error");
  const toastErrorText = document.getElementById("toast-error-text");

  const canvasEmpty = document.getElementById("canvas-empty");
  const emptyTitle = document.getElementById("empty-title");
  const emptyMsg = document.getElementById("empty-msg");
  const btnEmptyReturn = document.getElementById("btn-empty-return");

  const loaderOverlay = document.getElementById("loader-overlay");
  const loaderMsg = document.getElementById("loader-msg");
  const loaderHint = document.getElementById("loader-hint");
  const btnLoaderClose = document.getElementById("btn-loader-close");
  const btnLoaderCancel = document.getElementById("btn-loader-cancel");
  const filePicker = document.getElementById("file-picker");
  const dropzone = document.getElementById("dropzone");

  const helpModal = document.getElementById("help-modal");
  const btnHelpClose = document.getElementById("btn-help-close");

  let loaderReturnFocus = null;
  let helpReturnFocus = null;
  let lastRefreshRetry = null;

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function truncateStr(str, maxChars) {
    const s = String(str ?? "");
    if (maxChars <= 2) return s.slice(0, Math.max(1, maxChars));
    return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
  }

  function applyTransform() {
    viewport.setAttribute("transform", `translate(${state.pan.x},${state.pan.y}) scale(${state.pan.k})`);
  }

  function zoomAt(cx, cy, factor) {
    const nextK = Math.min(2.6, Math.max(0.14, state.pan.k * factor));
    state.pan.x = cx - ((cx - state.pan.x) / state.pan.k) * nextK;
    state.pan.y = cy - ((cy - state.pan.y) / state.pan.k) * nextK;
    state.pan.k = nextK;
    applyTransform();
  }

  function fitViewport() {
    const rect = svg.getBoundingClientRect();
    const topStack = document.getElementById("canvas-top-stack");
    const topInset = topStack ? Math.min(rect.height * 0.35, Math.max(56, topStack.offsetHeight + 22)) : 68;
    const bottomInset = 56;
    const sideInset = Math.min(32, Math.max(12, rect.width * 0.04));
    const availW = Math.max(120, rect.width - sideInset * 2);
    const availH = Math.max(120, rect.height - topInset - bottomInset);
    const gw = Math.max(1, state.graph.width);
    const gh = Math.max(1, state.graph.height);
    const scale = Math.min(1.15, Math.max(0.08, Math.min(availW / gw, availH / gh)));
    state.pan.k = scale;
    state.pan.x = (rect.width - gw * scale) / 2;
    state.pan.y = topInset + (availH - gh * scale) / 2;
    applyTransform();
  }

  // Theme persistence (F12, F28)
  function syncThemeUI() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    if (btnTheme) {
      btnTheme.textContent = isDark ? "Theme: Dark" : "Theme: Light";
      btnTheme.setAttribute("aria-pressed", String(isDark));
    }
  }

  function setTheme(theme, persist = true) {
    document.documentElement.setAttribute("data-theme", theme);
    if (persist) {
      try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* ignore */ }
    }
    syncThemeUI();
  }

  (function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_STORAGE_KEY); } catch { /* ignore */ }
    if (saved === "dark" || saved === "light") {
      setTheme(saved, false);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      setTheme("dark", false);
    } else {
      setTheme("light", false);
    }
  })();

  // Responsive Inspector drawer (F2, F28)
  function setInspectorOpen(open) {
    mainGrid.classList.toggle("inspector-closed", !open);
    btnInspector.setAttribute("aria-pressed", String(open));
    btnInspector.classList.toggle("active", open);
    if (inspectorScrim) {
      inspectorScrim.hidden = !open || window.innerWidth > 900;
    }
  }

  function syncResponsiveChrome() {
    const narrow = window.innerWidth <= 900;
    if (narrow && !mainGrid.classList.contains("inspector-closed")) {
      inspectorScrim.hidden = false;
    } else {
      inspectorScrim.hidden = true;
    }
    if (window.innerWidth <= 720 && canvasLegend && canvasLegend.hasAttribute("open")) {
      canvasLegend.removeAttribute("open");
    }
  }

  setInspectorOpen(window.innerWidth > 900);
  syncResponsiveChrome();
  window.addEventListener("resize", syncResponsiveChrome);

  // Popover management (F6)
  function closePopovers() {
    healthMenu.classList.remove("open");
    btnHealth.setAttribute("aria-expanded", "false");
    moreMenu.classList.remove("open");
    btnMore.setAttribute("aria-expanded", "false");
  }

  function togglePopover(btn, menu) {
    const willOpen = !menu.classList.contains("open");
    closePopovers();
    if (willOpen) {
      menu.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      const firstBtn = menu.querySelector("button:not([style*='display: none']):not(:disabled)");
      if (firstBtn) firstBtn.focus();
    }
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".popover-wrap")) closePopovers();
  });

  // URL hash state serialization & restoration (F12)
  function describeViewForPersist(view) {
    if (!model || !view) return null;
    if (view.level === "components") return { level: "components" };
    if (view.level === "component") return { level: "component", compName: view.compName };
    if (view.level === "file") {
      const f = model.files[view.fileId];
      return f ? { level: "file", filePath: f.path } : null;
    }
    if (view.level === "callpath") {
      const s = symGet(view.symId);
      const f = s ? model.files[s.fileId] : null;
      return s && f
        ? { level: "callpath", filePath: f.path, symName: s.name, symParent: s.parent || "", depth: view.depth || 2 }
        : null;
    }
    return null;
  }

  function resolvePersistedView(desc) {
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
      const syms = symsByFileGet(fid);
      const exact = syms.find((s) => s.name === desc.symName && (s.parent || "") === (desc.symParent || ""));
      const fallback = exact || syms.find((s) => s.name === desc.symName);
      if (fallback) {
        return { level: "callpath", symId: fallback.id, depth: Number(desc.depth) || 2 };
      }
      return { level: "file", fileId: fid };
    }
    return null;
  }

  function syncUrlHash() {
    if (!model) return;
    const p = new URLSearchParams();
    const v = state.view;
    p.set("l", v.level);
    if (v.level === "component") p.set("c", v.compName);
    else if (v.level === "file") {
      const f = model.files[v.fileId];
      if (f) p.set("f", f.path);
    } else if (v.level === "callpath") {
      const s = symGet(v.symId);
      const f = s ? model.files[s.fileId] : null;
      if (s && f) {
        p.set("f", f.path);
        p.set("s", s.parent ? `${s.parent}::${s.name}` : s.name);
        p.set("d", String(v.depth || 2));
      }
    }
    if (state.direction !== "TB") p.set("dir", state.direction);
    const activeOv = Object.entries(state.overlays).filter(([, on]) => on).map(([k]) => k);
    if (activeOv.length) p.set("ov", activeOv.join(","));
    const nextHash = `#${p.toString()}`;
    if (window.location.hash !== nextHash) {
      try { window.history.replaceState(null, "", nextHash); } catch { /* ignore */ }
    }
  }

  function parseInitialHash() {
    const raw = window.location.hash.replace(/^#/, "");
    if (!raw) return null;
    const p = new URLSearchParams(raw);
    const dir = p.get("dir");
    if (dir === "TB" || dir === "LR") {
      state.direction = dir;
      syncDirectionLabels();
    }
    const ov = p.get("ov");
    if (ov) {
      for (const k of ov.split(",")) {
        if (k in state.overlays) state.overlays[k] = true;
      }
      syncOverlayButtons();
    }
    const level = p.get("l");
    if (level === "components") return { level: "components" };
    if (level === "component" && p.get("c")) return { level: "component", compName: p.get("c") };
    if (level === "file" && p.get("f")) return { level: "file", filePath: p.get("f") };
    if (level === "callpath" && p.get("f") && p.get("s")) {
      const rawSym = p.get("s");
      const sep = rawSym.lastIndexOf("::");
      const symParent = sep >= 0 ? rawSym.slice(0, sep) : "";
      const symName = sep >= 0 ? rawSym.slice(sep + 2) : rawSym;
      return { level: "callpath", filePath: p.get("f"), symName, symParent, depth: Number(p.get("d")) || 2 };
    }
    return null;
  }

  function syncDirectionLabels() {
    const label = state.direction === "LR" ? "Flow: L→R" : "Flow: T→B";
    if (btnDir) btnDir.textContent = label;
    if (menuDir) menuDir.textContent = label;
  }

  // Graph builders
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
    return { nodes, edges, nodeW: 224, nodeH: 60, truncation: null };
  }

  function buildComponentFilesGraph(compName) {
    const compFiles = model.files.filter((f) => f.component === compName);
    const compFileIds = new Set(compFiles.map((f) => f.id));
    const nodes = compFiles.map((f) => {
      const badges = [];
      if (f.violations.length) badges.push({ text: `${f.violations.length} P0`, cls: "danger" });
      if (f.in_sibling_cycle) badges.push({ text: "cycle", cls: "warn" });
      if (f.open_findings.length) badges.push({ text: `${f.open_findings.length} open`, cls: "accent" });
      if (f.is_entrypoint) badges.push({ text: "entry", cls: "accent" });
      const syms = symsByFileGet(f.id).length;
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

  function symbolDiagnosticFlags(sym) {
    const f = model.files[sym.fileId];
    if (!f) return { hasViolation: false, hasFrag: false, hasLedger: false, hasCycle: false };
    return {
      hasViolation: f.violations.length > 0,
      hasFrag: f.in_sibling_cycle || Boolean(model.fragmentation_dirs[f.dir]),
      hasLedger: f.open_findings.length > 0,
      hasCycle: Boolean(f.in_sibling_cycle),
    };
  }

  function buildFileSymbolsGraph(fileId) {
    const syms = symsByFileGet(fileId);
    const localIds = new Set(syms.map((s) => s.id));
    const extCap = state.expandCaps ? 200 : 18;

    const nodes = syms.map((s) => {
      const diag = symbolDiagnosticFlags(s);
      return {
        id: `s:${s.id}`,
        nodeType: "symbol",
        targetId: s.id,
        label: s.parent ? `${s.parent}::${s.name}` : s.name,
        sub: `${s.kind} · L${s.line}–${s.endLine} · ${s.vis}`,
        group: s.parent || "top-level",
        badges: [],
        ...diag,
      };
    });

    const edges = [];
    const extCallers = new Set();
    const extCallees = new Set();
    const allExtCallers = new Set();
    const allExtCallees = new Set();

    for (const s of syms) {
      for (const cid of calleesGet(s.id)) {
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
      for (const cid of callersGet(s.id)) {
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
        ...symbolDiagnosticFlags(c),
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
        ...symbolDiagnosticFlags(c),
      });
    }

    const omittedCallers = Math.max(0, allExtCallers.size - extCallers.size);
    const omittedCallees = Math.max(0, allExtCallees.size - extCallees.size);
    let truncation = null;
    if (omittedCallers > 0 || omittedCallees > 0) {
      const parts = [];
      if (omittedCallers > 0) parts.push(`${omittedCallers} external caller${omittedCallers === 1 ? "" : "s"}`);
      if (omittedCallees > 0) parts.push(`${omittedCallees} external callee${omittedCallees === 1 ? "" : "s"}`);
      truncation = { message: `External symbol cap reached — omitted ${parts.join(" and ")}.`, canExpand: !state.expandCaps };
    }

    return { nodes, edges, nodeW: 228, nodeH: 56, truncation };
  }

  function buildCallPathGraph(rootSymId, maxDepth) {
    const rankMap = new Map([[rootSymId, 0]]);
    const edges = [];
    const edgeSet = new Set();

    const perNodeCap = state.expandCaps ? 100 : 14;
    const downNodeCap = state.expandCaps ? 260 : 90;
    const totalNodeCap = state.expandCaps ? 420 : 130;
    let omittedEdges = 0;
    let omittedNodes = 0;

    // BFS downstream callees (+1..+maxDepth)
    let frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const u of frontier) {
        const list = calleesGet(u);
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

    // BFS upstream callers (-1..-maxDepth)
    frontier = [rootSymId];
    for (let d = 1; d <= maxDepth; d += 1) {
      const next = [];
      for (const v of frontier) {
        const list = callersGet(v);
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
        ...symbolDiagnosticFlags(s),
      });
    }

    let truncation = null;
    if (omittedEdges > 0 || omittedNodes > 0) {
      const omittedTotal = omittedEdges + omittedNodes;
      truncation = {
        message: `Call-path view capped at ${nodes.length} nodes (${omittedTotal} additional branch${omittedTotal === 1 ? "" : "es"} omitted).`,
        canExpand: !state.expandCaps,
      };
    }

    return { nodes, edges, nodeW: 232, nodeH: 58, truncation };
  }

  function updateLegendHint() {
    if (!legendHint) return;
    const lvl = state.view.level;
    if (lvl === "components") legendHint.textContent = "Click to inspect · Double-click or chevron to open files";
    else if (lvl === "component") legendHint.textContent = "Click to inspect · Double-click or chevron to open symbols";
    else if (lvl === "file") legendHint.textContent = "Click to inspect · Double-click or chevron to trace call path";
    else legendHint.textContent = "Click to inspect · Double-click or chevron to re-center call path";
  }

  function updateBackButton() {
    const prev = state.history[state.history.length - 1];
    btnBack.disabled = !prev;
    if (!prev) {
      btnBack.title = "No previous view";
      btnBack.setAttribute("aria-label", "Go back (no previous view)");
      return;
    }
    let name = "Components";
    if (prev.level === "component") name = prev.compName;
    else if (prev.level === "file") name = model.files[prev.fileId]?.name || "File";
    else if (prev.level === "callpath") name = symGet(prev.symId)?.name || "Call Path";
    btnBack.title = `Back to ${name}`;
    btnBack.setAttribute("aria-label", `Go back to ${name}`);
  }

  function updateTruncationBanner() {
    const tr = state.graph.truncation;
    if (!tr) {
      bannerTruncation.hidden = true;
      return;
    }
    bannerTruncationText.textContent = tr.message;
    btnExpandCaps.hidden = !tr.canExpand;
    bannerTruncation.hidden = false;
  }

  function updateEmptyState() {
    const isEmpty = state.graph.nodes.length === 0;
    canvasEmpty.hidden = !isEmpty;
    if (!isEmpty) return;
    if (state.view.level === "file") {
      const f = model.files[state.view.fileId];
      emptyTitle.textContent = `No symbols extracted in ${f ? f.name : "this file"}`;
      emptyMsg.textContent = "This file contains no top-level functions, methods, or types recognized by the parser.";
      btnEmptyReturn.textContent = f ? `Back to ${f.component}` : "Back to Components";
    } else if (state.view.level === "component") {
      emptyTitle.textContent = `No files in ${state.view.compName}`;
      emptyMsg.textContent = "No non-test source files were found inside this component for the current scope.";
      btnEmptyReturn.textContent = "Back to Components";
    } else {
      emptyTitle.textContent = "No nodes in scope";
      emptyMsg.textContent = "Run clarity visualize --all to include all source files in the repository.";
      btnEmptyReturn.textContent = "Reload Level 1";
    }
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
        const active = Number(b.getAttribute("data-depth")) === (state.view.depth || 2);
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }

    drawSvg();
    renderBreadcrumbs();
    updateBackButton();
    updateLegendHint();
    updateTruncationBanner();
    updateEmptyState();
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
    syncUrlHash();
    fitViewport();
  }

  function drillIntoNode(n) {
    if (n.nodeType === "component") actions.openComponent(n.targetId);
    else if (n.nodeType === "file") actions.openFile(n.targetId);
    else if (n.nodeType === "symbol") actions.openCallPath(n.targetId);
  }

  function selectGraphNode(n) {
    state.selected = { type: n.nodeType, id: n.targetId, graphNodeId: n.id };
    if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
  }

  function defaultMarkerForEdge(e) {
    if (e.forbidden) return "url(#arrow-danger)";
    if (e.cycle) return "url(#arrow-warn)";
    return "url(#arrow)";
  }

  function drawSvg() {
    groupsLayer.innerHTML = "";
    edgesLayer.innerHTML = "";
    edgeLabelsLayer.innerHTML = "";
    nodesLayer.innerHTML = "";

    const { nodes, edges, positions, groups, rankBrackets, bounds } = state.graph;
    const edgeEls = [];
    const nodeEls = new Map();

    // Draw wrapped same-rank brackets (F24)
    for (const rb of rankBrackets || []) {
      groupsLayer.appendChild(svgEl("rect", { class: "rank-bracket", x: rb.x, y: rb.y, width: rb.w, height: rb.h }));
      const lbl = svgEl("text", { class: "rank-bracket-label", x: rb.x + 10, y: rb.y + 15 });
      lbl.textContent = rb.label;
      groupsLayer.appendChild(lbl);
    }

    // Draw directory / class group containers (F20)
    for (const grp of groups || []) {
      const gWrap = svgEl("g", { class: "group-wrap" });
      gWrap.appendChild(svgEl("rect", { class: "group-box", x: grp.x, y: grp.y, width: grp.w, height: grp.h }));
      const shortLabel = grp.label.length > 26 ? `…${grp.label.slice(-25)}` : grp.label;
      const gTitle = svgEl("text", { class: "group-label", x: grp.x + 10, y: grp.y + 15 });
      gTitle.textContent = shortLabel;
      const tip = svgEl("title");
      tip.textContent = `${grp.label} (${grp.count} items)`;
      gWrap.appendChild(tip);
      gWrap.appendChild(gTitle);
      groupsLayer.appendChild(gWrap);
    }

    // Draw edges + staggered back-edge channels (F24) + component import-weight pills (F20)
    let backEdgeIdx = 0;
    for (const e of edges) {
      const src = positions.get(e.from);
      const dst = positions.get(e.to);
      if (!src || !dst) continue;
      const isBack = isBackEdge(src, dst, state.direction);
      const routeOpts = { bounds, channelIndex: isBack ? backEdgeIdx++ : 0 };

      const cls = ["edge-path"];
      if (e.forbidden) cls.push("forbidden");
      else if (e.cycle) cls.push("cycle");
      const pathEl = svgEl("path", {
        d: routeEdge(src, dst, state.direction, routeOpts),
        class: cls.join(" "),
        "marker-end": defaultMarkerForEdge(e),
      });
      edgesLayer.appendChild(pathEl);

      let pillEl = null;
      if (e.label) {
        const mid = edgeMidpoint(src, dst, state.direction, routeOpts);
        const pw = Math.max(22, String(e.label).length * 7 + 12);
        const ph = 18;
        const pCls = ["edge-pill-g"];
        if (e.forbidden) pCls.push("forbidden");
        else if (e.cycle) pCls.push("cycle");
        pillEl = svgEl("g", { class: pCls.join(" "), transform: `translate(${mid.x},${mid.y})` });
        pillEl.appendChild(svgEl("rect", { class: "edge-pill-bg", x: -pw / 2, y: -ph / 2, width: pw, height: ph }));
        const pt = svgEl("text", { class: "edge-pill-txt", x: 0, y: 0.5 });
        pt.textContent = e.label;
        pillEl.appendChild(pt);
        edgeLabelsLayer.appendChild(pillEl);
      }

      edgeEls.push({ edge: e, el: pathEl, pillEl, routeOpts });
    }

    // Draw nodes with distinct level anatomy (F19), collision-free badges (F11), keyboard/SR access (F1), and drill chevron (F29)
    for (const n of nodes) {
      const pos = positions.get(n.id);
      if (!pos) continue;

      const gCls = ["node-g", `kind-${n.nodeType}`];
      if (n.external) gCls.push("external");
      if (n.hasViolation) gCls.push("has-violation");
      else if (n.hasFrag) gCls.push("has-frag");
      else if (n.hasLedger) gCls.push("has-ledger");
      if (n.isFocus) gCls.push("focus-node");
      if (state.selected && state.selected.type === n.nodeType && state.selected.id === n.targetId) {
        gCls.push("selected");
      }

      const ariaBits = [`${n.nodeType} ${n.label}`, n.sub];
      if (n.badges && n.badges.length) ariaBits.push(n.badges.map((b) => b.text).join(", "));
      ariaBits.push("Press Enter to select, Shift+Enter or double-click to drill in.");

      const g = svgEl("g", {
        class: gCls.join(" "),
        transform: `translate(${pos.x},${pos.y})`,
        tabindex: "0",
        role: "button",
        "aria-label": ariaBits.join(". "),
      });

      const tooltip = svgEl("title");
      tooltip.textContent = `${n.label}\n${n.sub}${n.badges?.length ? `\n${n.badges.map((b) => b.text).join(" · ")}` : ""}`;
      g.appendChild(tooltip);

      // Base frame
      g.appendChild(svgEl("rect", { class: "node-rect", width: pos.w, height: pos.h }));

      // Level-specific architectural geometry (F19, zero left-side bars)
      if (n.nodeType === "component" && !n.external) {
        g.appendChild(svgEl("rect", { class: "node-header-band", x: 1, y: 1, width: pos.w - 2, height: 28, rx: 5, ry: 5 }));
        g.appendChild(svgEl("line", { class: "node-divider", x1: 1, y1: 29, x2: pos.w - 1, y2: 29 }));
      } else if (n.nodeType === "file" && !n.external) {
        g.appendChild(svgEl("path", {
          class: "node-fold",
          d: `M ${pos.w - 11} 1 L ${pos.w - 1} 11 L ${pos.w - 11} 11 Z`,
        }));
      }

      // Compute right-reserved width for badges & drill chevron so title NEVER collides (F11)
      const drillW = 22;
      let badgesW = 0;
      const measuredBadges = (n.badges || []).slice(0, 2).map((b) => {
        const bw = Math.round(b.text.length * 6.4 + 10);
        badgesW += bw + 4;
        return { ...b, bw };
      });

      const titleRightReserve = badgesW + drillW + 16;
      const availTitlePx = Math.max(54, pos.w - 12 - titleRightReserve);
      const maxTitleChars = Math.max(7, Math.floor(availTitlePx / 7.5));
      const titleY = n.nodeType === "component" ? 19 : 21;
      const subY = n.nodeType === "component" ? 46 : 41;

      const titleEl = svgEl("text", { class: "node-title", x: 11, y: titleY });
      titleEl.textContent = truncateStr(n.label, maxTitleChars);
      g.appendChild(titleEl);

      const maxSubChars = Math.max(12, Math.floor((pos.w - 22 - drillW) / 6.3));
      const subEl = svgEl("text", { class: "node-sub", x: 11, y: subY });
      subEl.textContent = truncateStr(n.sub, maxSubChars);
      g.appendChild(subEl);

      // Render badges anchored cleanly left of the drill chevron (F11)
      let bx = pos.w - drillW - 10;
      for (const b of measuredBadges) {
        bx -= b.bw;
        const fill = b.cls === "danger" ? "var(--danger-soft)" : b.cls === "warn" ? "var(--warn-soft)" : "var(--accent-soft)";
        const col = b.cls === "danger" ? "var(--danger)" : b.cls === "warn" ? "var(--warn)" : "var(--accent)";
        const by = n.nodeType === "component" ? 6.5 : 7;
        g.appendChild(svgEl("rect", { class: "node-badge-bg", x: bx, y: by, width: b.bw, height: 16, fill }));
        const bt = svgEl("text", { class: "node-badge-txt", x: bx + 5, y: by + 11.5, fill: col });
        bt.textContent = b.text;
        g.appendChild(bt);
        bx -= 4;
      }

      // Single-click/tap drill-in chevron affordance (F29)
      const drillG = svgEl("g", {
        class: "node-drill",
        transform: `translate(${pos.w - 24}, ${Math.round((pos.h - 20) / 2)})`,
      });
      const drillTip = svgEl("title");
      drillTip.textContent = n.nodeType === "symbol" ? "Trace call path" : `Drill into ${n.label}`;
      drillG.appendChild(drillTip);
      drillG.appendChild(svgEl("rect", { class: "node-drill-bg", x: 0, y: 0, width: 18, height: 20 }));
      drillG.appendChild(svgEl("path", { class: "node-drill-icon", d: "M7 6L11.5 10L7 14" }));
      drillG.addEventListener("mousedown", (ev) => ev.stopPropagation());
      drillG.addEventListener("click", (ev) => {
        ev.stopPropagation();
        drillIntoNode(n);
      });
      g.appendChild(drillG);

      // Drag to reposition node & update connected edges + edge weight pills live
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
              const sPos = positions.get(item.edge.from);
              const dPos = positions.get(item.edge.to);
              item.el.setAttribute("d", routeEdge(sPos, dPos, state.direction, item.routeOpts));
              if (item.pillEl) {
                const mid = edgeMidpoint(sPos, dPos, state.direction, item.routeOpts);
                item.pillEl.setAttribute("transform", `translate(${mid.x},${mid.y})`);
              }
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
        selectGraphNode(n);
      });

      g.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        drillIntoNode(n);
      });

      // Full keyboard selection & drill-down (F1)
      g.addEventListener("keydown", (ev) => {
        if (ev.key === " ") {
          ev.preventDefault();
          selectGraphNode(n);
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          const alreadySelected =
            state.selected && state.selected.type === n.nodeType && state.selected.id === n.targetId;
          if (ev.shiftKey || alreadySelected) {
            drillIntoNode(n);
          } else {
            selectGraphNode(n);
          }
        }
      });

      nodesLayer.appendChild(g);
      nodeEls.set(n.id, { node: n, el: g });
    }

    state.rendered = { nodeEls, edgeEls };
    applyHighlight(nodeEls, edgeEls);
  }

  function overlayLabel(key) {
    if (key === "violations") return "P0 Violations";
    if (key === "cycles") return "Cycles";
    if (key === "frag") return "Fragmentation";
    return "Ledger Findings";
  }

  function applyHighlight(nodeEls, edgeEls) {
    const activeOverlays = Object.entries(state.overlays).filter(([, on]) => on).map(([k]) => k);

    // Match ALL graph node instances corresponding to the selected target (fixes F29 dual external symbols)
    const selectedGids = new Set();
    if (state.selected) {
      for (const [gid, { node }] of nodeEls.entries()) {
        if (node.nodeType === state.selected.type && node.targetId === state.selected.id) {
          selectedGids.add(gid);
        }
      }
      if (selectedGids.size === 0 && state.selected.graphNodeId && nodeEls.has(state.selected.graphNodeId)) {
        selectedGids.add(state.selected.graphNodeId);
      }
    }

    // Compute overlay matches up front so 0-match overlays never silently ghost 100% of the graph (F3)
    const overlayMatchedNodes = new Set();
    const overlayMatchedEdges = new Set();
    if (activeOverlays.length > 0) {
      for (const item of edgeEls) {
        const hit =
          (state.overlays.violations && item.edge.forbidden) ||
          (state.overlays.cycles && item.edge.cycle);
        if (hit) {
          overlayMatchedEdges.add(item);
          overlayMatchedNodes.add(item.edge.from);
          overlayMatchedNodes.add(item.edge.to);
        }
      }
      for (const [gid, { node }] of nodeEls.entries()) {
        const hit =
          (state.overlays.violations && node.hasViolation) ||
          (state.overlays.frag && node.hasFrag) ||
          (state.overlays.ledger && node.hasLedger) ||
          (state.overlays.cycles && node.hasCycle);
        if (hit) overlayMatchedNodes.add(gid);
      }
    }

    const hasSelection = selectedGids.size > 0;
    const overlayHasMatches = overlayMatchedNodes.size > 0 || overlayMatchedEdges.size > 0;
    const connected = new Set(selectedGids);

    for (const item of edgeEls) {
      const { edge, el, pillEl } = item;
      el.classList.remove("hl-in", "hl-out", "dim");
      if (pillEl) pillEl.classList.remove("dim");

      if (hasSelection) {
        const isOut = selectedGids.has(edge.from);
        const isIn = selectedGids.has(edge.to);
        if (isOut) {
          el.classList.add("hl-out");
          el.setAttribute("marker-end", "url(#arrow-out)");
          connected.add(edge.to);
        } else if (isIn) {
          el.classList.add("hl-in");
          el.setAttribute("marker-end", "url(#arrow-in)");
          connected.add(edge.from);
        } else {
          el.classList.add("dim");
          el.setAttribute("marker-end", defaultMarkerForEdge(edge));
          if (pillEl) pillEl.classList.add("dim");
        }
      } else if (activeOverlays.length > 0 && overlayHasMatches) {
        el.setAttribute("marker-end", defaultMarkerForEdge(edge));
        if (!overlayMatchedEdges.has(item)) {
          el.classList.add("dim");
          if (pillEl) pillEl.classList.add("dim");
        }
      } else {
        el.setAttribute("marker-end", defaultMarkerForEdge(edge));
      }
    }

    for (const [gid, { el }] of nodeEls.entries()) {
      el.classList.remove("dim", "selected");
      if (hasSelection) {
        if (selectedGids.has(gid)) el.classList.add("selected");
        if (!connected.has(gid)) el.classList.add("dim");
      } else if (activeOverlays.length > 0 && overlayHasMatches) {
        if (!overlayMatchedNodes.has(gid)) el.classList.add("dim");
      }
    }

    // Truthful overlay status banner (F3)
    if (activeOverlays.length === 0) {
      bannerOverlay.hidden = true;
    } else {
      const names = activeOverlays.map(overlayLabel).join(" + ");
      const count = overlayMatchedNodes.size;
      if (hasSelection) {
        const selNode = nodeEls.get([...selectedGids][0])?.node;
        const selLabel = selNode ? selNode.label : String(state.selected.id);
        bannerOverlayText.textContent = `Focused on ${selLabel} · Active overlay: ${names} (${count} ${count === 1 ? "match" : "matches"} in view)`;
        btnOverlayClearSel.hidden = false;
      } else if (count === 0) {
        bannerOverlayText.textContent = `Overlay (${names}): 0 matches in this view — graph kept visible.`;
        btnOverlayClearSel.hidden = true;
      } else {
        bannerOverlayText.textContent = `Overlay active: ${names} — highlighting ${count} ${count === 1 ? "node" : "nodes"} in this view.`;
        btnOverlayClearSel.hidden = true;
      }
      bannerOverlay.hidden = false;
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
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "/";
        crumbsEl.appendChild(sep);
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `crumb ${it.active ? "active" : ""}`;
      btn.textContent = it.label;
      if (it.active) btn.setAttribute("aria-current", "page");
      if (it.action && !it.active) btn.addEventListener("click", it.action);
      crumbsEl.appendChild(btn);
    });
  }

  function viewsEqual(a, b) {
    if (!a || !b || a.level !== b.level) return false;
    if (a.level === "components") return true;
    if (a.level === "component") return a.compName === b.compName;
    if (a.level === "file") return a.fileId === b.fileId;
    if (a.level === "callpath") return a.symId === b.symId && (a.depth || 2) === (b.depth || 2);
    return false;
  }

  function navigate(nextView, selected = null, pushHistory = true) {
    if (viewsEqual(state.view, nextView)) {
      if (selected) {
        state.selected = selected;
        if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
        renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
      }
      return;
    }
    if (pushHistory && !viewsEqual(state.history[state.history.length - 1], state.view)) {
      state.history.push(state.view);
    }
    state.view = nextView;
    state.selected = selected;
    state.expandCaps = false;
    render();
  }

  const actions = {
    openComponent: (compName) => navigate({ level: "component", compName }, { type: "component", id: compName }),
    openFile: (fileId) => navigate({ level: "file", fileId }, { type: "file", id: fileId }),
    openCallPath: (symId, depth = state.view.depth || 2) =>
      navigate({ level: "callpath", symId, depth }, { type: "symbol", id: symId, graphNodeId: `s:${symId}` }),
    selectNode: (type, id) => {
      state.selected = { type, id };
      if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
      renderInspector(inspectorEl, { model, idx, view: state.view, selected: state.selected, actions });
    },
    closeInspector: () => setInspectorOpen(false),
    goBack: () => {
      const prev = state.history.pop();
      if (prev) navigate(prev, null, false);
    },
  };

  // Pan & zoom interactions with panMoved guard so panning never clears selection (F9)
  let panMoved = false;
  svg.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    closePopovers();
    panMoved = false;
    svg.classList.add("panning");
    const downX = e.clientX;
    const downY = e.clientY;
    const sx = e.clientX - state.pan.x;
    const sy = e.clientY - state.pan.y;
    const onMove = (me) => {
      if (Math.hypot(me.clientX - downX, me.clientY - downY) > 4) {
        panMoved = true;
      }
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
    if (panMoved) {
      panMoved = false;
      return;
    }
    if (!state.selected) return;
    state.selected = null;
    if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
  });

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
  }, { passive: false });

  // Overlays UI sync
  function syncOverlayButtons() {
    let activeCount = 0;
    document.querySelectorAll("[data-overlay]").forEach((btn) => {
      const key = btn.getAttribute("data-overlay");
      const on = Boolean(state.overlays[key]);
      if (on) activeCount += 1;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    btnHealth.classList.toggle("active", activeCount > 0);
  }

  function clearAllOverlays() {
    for (const k of Object.keys(state.overlays)) state.overlays[k] = false;
    syncOverlayButtons();
    if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    syncUrlHash();
  }

  document.querySelectorAll("[data-overlay]").forEach((btn) => {
    const key = btn.getAttribute("data-overlay");
    btn.addEventListener("click", () => {
      state.overlays[key] = !state.overlays[key];
      syncOverlayButtons();
      if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
      syncUrlHash();
    });
  });

  document.getElementById("btn-clear-overlays").addEventListener("click", clearAllOverlays);
  document.getElementById("btn-overlay-clear").addEventListener("click", clearAllOverlays);
  btnOverlayClearSel.addEventListener("click", () => {
    state.selected = null;
    if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
    if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
  });

  // Toolbar controls
  document.getElementById("btn-search").addEventListener("click", () => { closePopovers(); search?.open(); });
  btnHealth.addEventListener("click", (e) => { e.stopPropagation(); togglePopover(btnHealth, healthMenu); });
  btnMore.addEventListener("click", (e) => { e.stopPropagation(); togglePopover(btnMore, moreMenu); });

  function toggleDirection() {
    state.direction = state.direction === "LR" ? "TB" : "LR";
    syncDirectionLabels();
    if (model) render();
  }
  btnDir.addEventListener("click", toggleDirection);
  menuDir.addEventListener("click", () => { closePopovers(); toggleDirection(); });

  btnTheme.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    setTheme(next, true);
  });

  btnInspector.addEventListener("click", () => {
    closePopovers();
    setInspectorOpen(mainGrid.classList.contains("inspector-closed"));
  });
  inspectorScrim.addEventListener("click", () => setInspectorOpen(false));

  btnBack.addEventListener("click", actions.goBack);
  document.getElementById("btn-fit").addEventListener("click", fitViewport);
  document.getElementById("btn-zoom-in").addEventListener("click", () => {
    const rect = svg.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1.2);
  });
  document.getElementById("btn-zoom-out").addEventListener("click", () => {
    const rect = svg.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1 / 1.2);
  });

  // Onboarding, truncation, empty-state, and toast buttons
  document.getElementById("btn-onboard-l1").addEventListener("click", () => {
    bannerOnboard.hidden = true;
    navigate({ level: "components" });
  });
  document.getElementById("btn-onboard-dismiss").addEventListener("click", () => {
    state.onboardDismissed = true;
    bannerOnboard.hidden = true;
  });

  btnExpandCaps.addEventListener("click", () => {
    state.expandCaps = true;
    render();
  });

  btnEmptyReturn.addEventListener("click", () => {
    if (state.view.level === "file") {
      const f = model.files[state.view.fileId];
      if (f) actions.openComponent(f.component);
      else navigate({ level: "components" });
    } else {
      navigate({ level: "components" });
    }
  });

  document.getElementById("btn-toast-dismiss").addEventListener("click", () => { toastError.hidden = true; });
  document.getElementById("btn-toast-retry").addEventListener("click", () => {
    toastError.hidden = true;
    if (typeof lastRefreshRetry === "function") lastRefreshRetry();
  });

  depthBar.querySelectorAll("[data-depth]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.view.level === "callpath") {
        actions.openCallPath(state.view.symId, Number(btn.getAttribute("data-depth")));
      }
    });
  });

  // Accessible Help & Shortcuts modal (F16)
  function openHelp() {
    closePopovers();
    helpReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    helpModal.hidden = false;
    requestAnimationFrame(() => btnHelpClose.focus());
  }
  function closeHelp() {
    if (helpModal.hidden) return;
    helpModal.hidden = true;
    if (helpReturnFocus && helpReturnFocus.isConnected) helpReturnFocus.focus();
    helpReturnFocus = null;
  }
  document.getElementById("btn-help").addEventListener("click", openHelp);
  document.getElementById("btn-help-fab").addEventListener("click", openHelp);
  btnHelpClose.addEventListener("click", closeHelp);
  helpModal.addEventListener("click", (e) => { if (e.target === helpModal) closeHelp(); });
  helpModal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeHelp(); }
  });

  // Accessible Load Snapshot dialog (F4)
  function showLoader(message, hintPath) {
    closePopovers();
    loaderReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (message) loaderMsg.textContent = message;
    if (hintPath) {
      loaderHint.textContent = hintPath;
      loaderHint.style.display = "block";
    } else {
      loaderHint.style.display = "none";
    }
    const canDismiss = Boolean(model);
    btnLoaderClose.hidden = !canDismiss;
    btnLoaderCancel.hidden = !canDismiss;
    loaderOverlay.hidden = false;
    requestAnimationFrame(() => document.getElementById("btn-pick-file").focus());
  }

  function closeLoader() {
    if (loaderOverlay.hidden || !model) return;
    loaderOverlay.hidden = true;
    if (loaderReturnFocus && loaderReturnFocus.isConnected) loaderReturnFocus.focus();
    loaderReturnFocus = null;
  }

  btnLoaderClose.addEventListener("click", closeLoader);
  btnLoaderCancel.addEventListener("click", closeLoader);
  loaderOverlay.addEventListener("click", (e) => { if (e.target === loaderOverlay) closeLoader(); });
  loaderOverlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeLoader();
    } else if (e.key === "Tab") {
      const focusables = [...loaderOverlay.querySelectorAll("button:not([hidden])")];
      if (focusables.length === 0) return;
      const cur = focusables.indexOf(document.activeElement);
      if (e.shiftKey && cur <= 0) {
        e.preventDefault();
        focusables[focusables.length - 1].focus();
      } else if (!e.shiftKey && cur === focusables.length - 1) {
        e.preventDefault();
        focusables[0].focus();
      }
    }
  });

  // Global keyboard shortcuts (F1, F4, F16, F21)
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA";
    const modalOpen = search?.isOpen() || !helpModal.hidden || !loaderOverlay.hidden;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      closePopovers();
      if (!helpModal.hidden) closeHelp();
      search?.open();
      return;
    }

    if (e.key === "Escape") {
      if (!helpModal.hidden) { closeHelp(); return; }
      if (!loaderOverlay.hidden) { closeLoader(); return; }
      if (healthMenu.classList.contains("open") || moreMenu.classList.contains("open")) {
        closePopovers();
        return;
      }
      if (!search?.isOpen()) {
        if (window.innerWidth <= 900 && !mainGrid.classList.contains("inspector-closed")) {
          setInspectorOpen(false);
          return;
        }
        state.selected = null;
        if (state.rendered) applyHighlight(state.rendered.nodeEls, state.rendered.edgeEls);
        if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
      }
      return;
    }

    if (isTyping || modalOpen) return;

    if (e.key === "/") {
      e.preventDefault();
      closePopovers();
      search?.open();
    } else if (e.key === "?") {
      e.preventDefault();
      openHelp();
    } else if (e.key === "f") {
      e.preventDefault();
      fitViewport();
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(rect.width / 2, rect.height / 2, 1.2);
    } else if (e.key === "-") {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(rect.width / 2, rect.height / 2, 1 / 1.2);
    } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      const step = 64;
      if (e.key === "ArrowUp") state.pan.y += step;
      else if (e.key === "ArrowDown") state.pan.y -= step;
      else if (e.key === "ArrowLeft") state.pan.x += step;
      else if (e.key === "ArrowRight") state.pan.x -= step;
      applyTransform();
    }
  });

  // Live HTTP Refresh with non-blocking error toast & view preservation (F12, F13)
  const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
  async function runLiveRefresh() {
    if (!isHttp) return;
    btnRefresh.textContent = "Scanning…";
    btnRefresh.disabled = true;
    menuRefresh.disabled = true;
    toastError.hidden = true;
    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          if (errBody?.error) detail = `${detail} — ${errBody.error}`;
        } catch { /* ignore */ }
        throw new Error(detail);
      }
      const nextModel = await res.json();
      const preserved = describeViewForPersist(state.view);
      mountModel(nextModel, preserved);
    } catch (err) {
      lastRefreshRetry = runLiveRefresh;
      toastErrorText.textContent = `Live refresh failed (${err.message}). Keeping your current view.`;
      toastError.hidden = false;
    } finally {
      btnRefresh.textContent = "Refresh";
      btnRefresh.disabled = false;
      menuRefresh.disabled = false;
    }
  }

  if (isHttp) {
    btnRefresh.style.display = "inline-flex";
    menuRefresh.style.display = "flex";
    btnRefresh.addEventListener("click", runLiveRefresh);
    menuRefresh.addEventListener("click", () => { closePopovers(); runLiveRefresh(); });
  }

  function updateDiagnosticCounts(m) {
    const counts = {
      violations: m.violations_count || 0,
      cycles: m.cycles_count || 0,
      frag: m.fragmentation_count || 0,
      ledger: m.open_findings_count || 0,
    };
    document.getElementById("count-violations").textContent = String(counts.violations);
    document.getElementById("count-cycles").textContent = String(counts.cycles);
    document.getElementById("count-frag").textContent = String(counts.frag);
    document.getElementById("count-ledger").textContent = String(counts.ledger);

    const total = counts.violations + counts.cycles + counts.frag + counts.ledger;
    const totalBadge = document.getElementById("count-health-total");
    totalBadge.textContent = String(total);

    document.querySelectorAll("[data-overlay]").forEach((row) => {
      const key = row.getAttribute("data-overlay");
      row.classList.toggle("zero-count", counts[key] === 0);
    });
  }

  function mountModel(nextModel, preserveDesc = null) {
    const isInitialMount = !model;
    model = nextModel;
    idx = indexModel(model);

    let initialView = null;
    if (preserveDesc) {
      initialView = resolvePersistedView(preserveDesc);
    } else if (isInitialMount) {
      const hashDesc = parseInitialHash();
      if (hashDesc) initialView = resolvePersistedView(hashDesc);
    }

    // 1-component / uninitialized repo auto-entry into Level 2 Files with onboarding banner (F5)
    let showOnboard = false;
    if (!initialView) {
      if (model.components.length === 1) {
        const lone = model.components[0];
        initialView = { level: "component", compName: lone.name };
        showOnboard = !state.onboardDismissed;
        if (lone.name === "unowned") {
          bannerOnboardText.textContent = `No component boundaries configured yet — showing all ${lone.files} files. Run clarity init to define components.`;
        } else {
          bannerOnboardText.textContent = `Single component (${lone.name}) — showing all ${lone.files} files directly.`;
        }
      } else {
        initialView = { level: "components" };
      }
    }
    bannerOnboard.hidden = !showOnboard;

    state.view = initialView;
    state.history = [];
    state.selected = null;
    state.expandCaps = false;

    document.title = `Clarity Map — ${model.meta.repo_name} (${model.meta.scope})`;
    updateDiagnosticCounts(model.meta);
    syncOverlayButtons();
    search = setupSearch(model, idx, actions);
    loaderOverlay.hidden = true;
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

  document.getElementById("btn-load").addEventListener("click", () => {
    showLoader("Select or drop a .clarity/graph.js (or .json) snapshot:", "");
  });
  document.getElementById("btn-pick-file").addEventListener("click", () => filePicker.click());
  filePicker.addEventListener("change", () => { if (filePicker.files?.[0]) loadFromFile(filePicker.files[0]); });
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
