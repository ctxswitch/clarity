/**
 * Thin interactive controller for Clarity Visualize.
 * Coordinates navigation, viewport pan/zoom, toolbar popovers/modals, URL/theme
 * persistence, and HTTP/file:// loading while delegating graph projection to
 * ClarityGraphModel, layout to ClarityLayout, SVG drawing to ClarityRenderer,
 * and sidebar/search to ClarityInspector.
 */

(function initApp() {
  const { layoutLayeredGraph } = window.ClarityLayout;
  const {
    formatLanguageLabel,
    collectLanguageStats,
    filterModelByLanguages,
    indexModel,
    buildGraphForView,
    describeViewForPersist,
    resolvePersistedView,
    viewsEqual,
  } = window.ClarityGraphModel;
  const { drawGraphSvg, applyHighlight } = window.ClarityRenderer;
  const { renderInspector, setupSearch } = window.ClarityInspector;

  const THEME_STORAGE_KEY = "clarity-viewer-theme";

  let rawModel = null;
  let availableLangs = [];
  let model = null;
  let idx = null;
  let search = null;

  const state = {
    view: { level: "components" },
    history: [],
    selected: null,
    focusedGroup: null,
    direction: "TB",
    languages: new Set(),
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

  // DOM handles
  const mainGrid = document.getElementById("main-grid");
  const svg = document.getElementById("graph-svg");
  const viewport = document.getElementById("viewport");
  const svgLayers = {
    groupsLayer: document.getElementById("groups-layer"),
    edgesLayer: document.getElementById("edges-layer"),
    edgeLabelsLayer: document.getElementById("edge-labels-layer"),
    nodesLayer: document.getElementById("nodes-layer"),
  };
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
  const langWrap = document.getElementById("lang-wrap");
  const btnLang = document.getElementById("btn-lang");
  const langBtnLabel = document.getElementById("lang-btn-label");
  const countLang = document.getElementById("count-lang");
  const langMenu = document.getElementById("lang-menu");
  const langList = document.getElementById("lang-list");
  const btnClearLangs = document.getElementById("btn-clear-langs");
  const bannerLang = document.getElementById("banner-lang");
  const bannerLangText = document.getElementById("banner-lang-text");
  const btnLangBannerClear = document.getElementById("btn-lang-banner-clear");
  const btnHealth = document.getElementById("btn-health");
  const healthMenu = document.getElementById("health-menu");
  const btnMore = document.getElementById("btn-more");
  const moreMenu = document.getElementById("more-menu");

  const bannerOnboard = document.getElementById("banner-onboard");
  const bannerOnboardText = document.getElementById("banner-onboard-text");
  const overlayUi = {
    bannerOverlay: document.getElementById("banner-overlay"),
    bannerOverlayText: document.getElementById("banner-overlay-text"),
    btnOverlayClearSel: document.getElementById("btn-overlay-clear-sel"),
  };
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

  function fitBox(box, maxScale = 1.25) {
    const rect = svg.getBoundingClientRect();
    const topStack = document.getElementById("canvas-top-stack");
    const topInset = topStack ? Math.min(rect.height * 0.35, Math.max(56, topStack.offsetHeight + 22)) : 68;
    const bottomInset = 56;
    const sideInset = Math.min(32, Math.max(12, rect.width * 0.04));
    const availW = Math.max(120, rect.width - sideInset * 2);
    const availH = Math.max(120, rect.height - topInset - bottomInset);
    const pad = 28;
    const bw = Math.max(1, box.w + pad * 2);
    const bh = Math.max(1, box.h + pad * 2);
    const scale = Math.min(maxScale, Math.max(0.08, Math.min(availW / bw, availH / bh)));
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    state.pan.k = scale;
    state.pan.x = rect.width / 2 - cx * scale;
    state.pan.y = topInset + availH / 2 - cy * scale;
    applyTransform();
  }

  function fitViewport() {
    fitBox({ x: 0, y: 0, w: Math.max(1, state.graph.width), h: Math.max(1, state.graph.height) }, 1.15);
  }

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
    if (saved === "dark" || saved === "light") setTheme(saved, false);
    else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) setTheme("dark", false);
    else setTheme("light", false);
  })();

  function setInspectorOpen(open) {
    mainGrid.classList.toggle("inspector-closed", !open);
    btnInspector.setAttribute("aria-pressed", String(open));
    btnInspector.classList.toggle("active", open);
    if (inspectorScrim) inspectorScrim.hidden = !open || window.innerWidth > 900;
  }

  function syncResponsiveChrome() {
    const narrow = window.innerWidth <= 900;
    inspectorScrim.hidden = !(narrow && !mainGrid.classList.contains("inspector-closed"));
    if (window.innerWidth <= 720 && canvasLegend && canvasLegend.hasAttribute("open")) {
      canvasLegend.removeAttribute("open");
    }
  }

  setInspectorOpen(window.innerWidth > 900);
  syncResponsiveChrome();
  window.addEventListener("resize", syncResponsiveChrome);

  function closePopovers() {
    if (langMenu) langMenu.classList.remove("open");
    if (btnLang) btnLang.setAttribute("aria-expanded", "false");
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

  function syncDirectionLabels() {
    const label = state.direction === "LR" ? "Flow: L→R" : "Flow: T→B";
    if (btnDir) btnDir.textContent = label;
    if (menuDir) menuDir.textContent = label;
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
      const s = idx.symById.get(v.symId);
      const f = s ? model.files[s.fileId] : null;
      if (s && f) {
        p.set("f", f.path);
        p.set("s", s.parent ? `${s.parent}::${s.name}` : s.name);
        p.set("d", String(v.depth || 2));
      }
    }
    if (state.direction !== "TB") p.set("dir", state.direction);
    if (state.languages.size > 0) p.set("lang", [...state.languages].sort().join(","));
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
    const langParam = p.get("lang");
    if (langParam) {
      state.languages = new Set(
        langParam
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
    }
    const level = p.get("l");
    if (level === "components") return { level: "components" };
    if (level === "component" && p.get("c")) return { level: "component", compName: p.get("c") };
    if (level === "file" && p.get("f")) return { level: "file", filePath: p.get("f") };
    if (level === "callpath" && p.get("f") && p.get("s")) {
      const rawSym = p.get("s");
      const sep = rawSym.lastIndexOf("::");
      return {
        level: "callpath",
        filePath: p.get("f"),
        symParent: sep >= 0 ? rawSym.slice(0, sep) : "",
        symName: sep >= 0 ? rawSym.slice(sep + 2) : rawSym,
        depth: Number(p.get("d")) || 2,
      };
    }
    return null;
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
    else if (prev.level === "callpath") name = idx.symById.get(prev.symId)?.name || "Call Path";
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
      const s = idx.symById.get(v.symId);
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

  function inspectorSelection() {
    if (state.selected) return state.selected;
    if (state.focusedGroup) return { type: "group", group: state.focusedGroup };
    return null;
  }

  function refreshHighlight() {
    if (state.rendered) {
      applyHighlight(
        state.rendered.nodeEls,
        state.rendered.edgeEls,
        state,
        overlayUi,
        state.rendered.groupEls,
      );
    }
  }

  function drillIntoNode(n) {
    if (n.nodeType === "component") actions.openComponent(n.targetId);
    else if (n.nodeType === "file") actions.openFile(n.targetId);
    else if (n.nodeType === "symbol") actions.openCallPath(n.targetId);
  }

  function selectGraphNode(n) {
    state.selected = { type: n.nodeType, id: n.targetId, graphNodeId: n.id };
    state.focusedGroup = null;
    refreshHighlight();
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: inspectorSelection(), actions });
  }

  function focusGroup(grp) {
    if (state.focusedGroup && state.focusedGroup.key === grp.key) {
      actions.clearGroupFocus();
      return;
    }
    state.selected = null;
    state.focusedGroup = grp;
    refreshHighlight();
    fitBox(grp, 1.35);
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: inspectorSelection(), actions });
  }

  function render() {
    const built = buildGraphForView(model, idx, state.view, { expandCaps: state.expandCaps });
    const layout = layoutLayeredGraph(built.nodes, built.edges, {
      direction: state.direction,
      nodeW: built.nodeW,
      nodeH: built.nodeH,
    });
    state.graph = { ...built, ...layout };
    state.focusedGroup = null;

    depthBar.classList.toggle("visible", state.view.level === "callpath");
    if (state.view.level === "callpath") {
      depthBar.querySelectorAll("[data-depth]").forEach((b) => {
        const active = Number(b.getAttribute("data-depth")) === (state.view.depth || 2);
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }

    state.rendered = drawGraphSvg(svgLayers, state, {
      onSelect: selectGraphNode,
      onDrill: drillIntoNode,
      onFocusGroup: focusGroup,
      wasPanMoved: () => panMoved,
    });
    refreshHighlight();
    renderBreadcrumbs();
    updateBackButton();
    updateLegendHint();
    updateTruncationBanner();
    updateEmptyState();
    renderInspector(inspectorEl, { model, idx, view: state.view, selected: inspectorSelection(), actions });
    syncUrlHash();
    fitViewport();
  }

  function navigate(nextView, selected = null, pushHistory = true) {
    if (viewsEqual(state.view, nextView)) {
      if (selected) {
        state.selected = selected;
        refreshHighlight();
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
      state.focusedGroup = null;
      refreshHighlight();
      renderInspector(inspectorEl, { model, idx, view: state.view, selected: inspectorSelection(), actions });
    },
    clearGroupFocus: () => {
      state.focusedGroup = null;
      state.selected = null;
      refreshHighlight();
      fitViewport();
      if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
    },
    closeInspector: () => setInspectorOpen(false),
    goBack: () => {
      const prev = state.history.pop();
      if (prev) navigate(prev, null, false);
    },
  };

  // Pan & zoom interactions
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
      if (Math.hypot(me.clientX - downX, me.clientY - downY) > 4) panMoved = true;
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
    if (state.focusedGroup) {
      actions.clearGroupFocus();
      return;
    }
    if (!state.selected) return;
    state.selected = null;
    refreshHighlight();
    if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
  });

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 0.89);
  }, { passive: false });

  // Overlays UI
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
    refreshHighlight();
    syncUrlHash();
  }

  document.querySelectorAll("[data-overlay]").forEach((btn) => {
    const key = btn.getAttribute("data-overlay");
    btn.addEventListener("click", () => {
      state.overlays[key] = !state.overlays[key];
      syncOverlayButtons();
      refreshHighlight();
      syncUrlHash();
    });
  });

  document.getElementById("btn-clear-overlays").addEventListener("click", clearAllOverlays);
  document.getElementById("btn-overlay-clear").addEventListener("click", clearAllOverlays);
  overlayUi.btnOverlayClearSel.addEventListener("click", () => {
    state.selected = null;
    refreshHighlight();
    if (model) renderInspector(inspectorEl, { model, idx, view: state.view, selected: null, actions });
  });

  // Language filter UI
  function syncLanguageUI() {
    if (!langWrap || !langList) return;
    if (availableLangs.length === 0) {
      langWrap.style.display = "none";
      if (bannerLang) bannerLang.hidden = true;
      return;
    }
    langWrap.style.display = "";
    const active = [...state.languages].sort();
    const isFiltered = active.length > 0 && active.length < availableLangs.length;

    btnLang.classList.toggle("active", isFiltered);
    if (!isFiltered) {
      langBtnLabel.textContent = "Languages";
      countLang.textContent = availableLangs.length === 1 ? availableLangs[0].label : "All";
      btnClearLangs.disabled = true;
    } else if (active.length === 1) {
      langBtnLabel.textContent = formatLanguageLabel(active[0]);
      countLang.textContent = String(model?.meta?.files_count ?? 0);
      btnClearLangs.disabled = false;
    } else {
      langBtnLabel.textContent = `${active.length} langs`;
      countLang.textContent = String(model?.meta?.files_count ?? 0);
      btnClearLangs.disabled = false;
    }

    langList.innerHTML = "";
    for (const item of availableLangs) {
      const selected = state.languages.has(item.lang);
      const row = document.createElement("button");
      row.type = "button";
      row.className = `overlay-row accent${selected ? " active" : ""}`;
      row.setAttribute("data-lang", item.lang);
      row.setAttribute("aria-pressed", String(selected));
      row.title = selected
        ? `Remove ${item.label} from language filter`
        : state.languages.size === 0
          ? `Show only ${item.label} files`
          : `Add ${item.label} to language filter`;

      const mainSpan = document.createElement("span");
      mainSpan.className = "overlay-row-main";
      const nameSpan = document.createElement("span");
      nameSpan.className = "overlay-name";
      nameSpan.textContent = item.label;
      const descSpan = document.createElement("span");
      descSpan.className = "overlay-desc";
      descSpan.textContent = `${item.loc.toLocaleString()} LOC · ${item.components} ${item.components === 1 ? "component" : "components"}`;
      mainSpan.appendChild(nameSpan);
      mainSpan.appendChild(descSpan);

      const pill = document.createElement("span");
      pill.className = "pill-count";
      pill.textContent = String(item.files);

      row.appendChild(mainSpan);
      row.appendChild(pill);
      row.addEventListener("click", () => toggleLanguage(item.lang));
      langList.appendChild(row);
    }

    if (bannerLang) {
      if (isFiltered && rawModel && model) {
        const names = active.map(formatLanguageLabel).join(", ");
        bannerLangText.textContent = `Filtered to ${names} (${model.meta.files_count} of ${rawModel.meta.files_count} files · ${model.meta.components_count} of ${rawModel.meta.components_count} components)`;
        bannerLang.hidden = false;
      } else {
        bannerLang.hidden = true;
      }
    }
  }

  function applyLanguageFilter(nextLangs) {
    if (!rawModel) return;
    const valid = new Set(availableLangs.map((l) => l.lang));
    const cleaned = new Set([...nextLangs].filter((l) => valid.has(l)));
    if (cleaned.size >= valid.size) cleaned.clear();

    const prevDesc = model && idx ? describeViewForPersist(model, idx, state.view) : null;
    state.languages = cleaned;
    model = filterModelByLanguages(rawModel, state.languages);
    idx = indexModel(model);

    let nextView = prevDesc ? resolvePersistedView(model, idx, prevDesc) : null;
    if (!nextView) {
      nextView = model.components.length === 1
        ? { level: "component", compName: model.components[0].name }
        : { level: "components" };
    }
    state.view = nextView;
    state.history = [];
    state.selected = null;
    state.expandCaps = false;

    updateDiagnosticCounts(model.meta);
    syncLanguageUI();
    search = setupSearch(model, idx, actions);
    render();
  }

  function toggleLanguage(lang) {
    const next = new Set(state.languages);
    if (next.has(lang)) next.delete(lang);
    else next.add(lang);
    applyLanguageFilter(next);
  }

  function clearLanguageFilter() {
    if (state.languages.size === 0) return;
    applyLanguageFilter(new Set());
  }

  if (btnLang) btnLang.addEventListener("click", (e) => { e.stopPropagation(); togglePopover(btnLang, langMenu); });
  if (btnClearLangs) btnClearLangs.addEventListener("click", clearLanguageFilter);
  if (btnLangBannerClear) btnLangBannerClear.addEventListener("click", clearLanguageFilter);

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
    setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
  });

  btnInspector.addEventListener("click", () => {
    closePopovers();
    setInspectorOpen(mainGrid.classList.contains("inspector-closed"));
  });
  inspectorScrim.addEventListener("click", () => setInspectorOpen(false));

  btnBack.addEventListener("click", actions.goBack);
  document.getElementById("btn-fit").addEventListener("click", () => {
    if (state.focusedGroup) {
      actions.clearGroupFocus();
    } else {
      fitViewport();
    }
  });
  document.getElementById("btn-zoom-in").addEventListener("click", () => {
    const rect = svg.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1.2);
  });
  document.getElementById("btn-zoom-out").addEventListener("click", () => {
    const rect = svg.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1 / 1.2);
  });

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

  // Help & Load dialogs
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

  // Global keyboard shortcuts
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
      if (
        (langMenu && langMenu.classList.contains("open")) ||
        healthMenu.classList.contains("open") ||
        moreMenu.classList.contains("open")
      ) {
        closePopovers();
        return;
      }
      if (!search?.isOpen()) {
        if (window.innerWidth <= 900 && !mainGrid.classList.contains("inspector-closed")) {
          setInspectorOpen(false);
          return;
        }
        if (state.focusedGroup) {
          actions.clearGroupFocus();
          return;
        }
        state.selected = null;
        refreshHighlight();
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
      if (state.focusedGroup) actions.clearGroupFocus();
      else fitViewport();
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

  // Live HTTP refresh & model mounting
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
      mountModel(nextModel, describeViewForPersist(model, idx, state.view));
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
    document.getElementById("count-health-total").textContent = String(
      counts.violations + counts.cycles + counts.frag + counts.ledger,
    );
    document.querySelectorAll("[data-overlay]").forEach((row) => {
      const key = row.getAttribute("data-overlay");
      row.classList.toggle("zero-count", counts[key] === 0);
    });
  }

  function mountModel(nextModel, preserveDesc = null) {
    const isInitialMount = !rawModel;
    rawModel = nextModel;
    availableLangs = collectLanguageStats(rawModel);

    let hashDesc = null;
    if (isInitialMount) {
      hashDesc = parseInitialHash();
    }

    // Prune any persisted language filter entries not present in this snapshot
    const validLangs = new Set(availableLangs.map((l) => l.lang));
    const pruned = new Set([...state.languages].filter((l) => validLangs.has(l)));
    if (pruned.size >= validLangs.size) pruned.clear();
    state.languages = pruned;

    model = filterModelByLanguages(rawModel, state.languages);
    idx = indexModel(model);

    let initialView = null;
    if (preserveDesc) {
      initialView = resolvePersistedView(model, idx, preserveDesc);
    } else if (hashDesc) {
      initialView = resolvePersistedView(model, idx, hashDesc);
    }

    let showOnboard = false;
    if (!initialView) {
      if (model.components.length === 1) {
        const lone = model.components[0];
        initialView = { level: "component", compName: lone.name };
        showOnboard = !state.onboardDismissed && state.languages.size === 0;
        bannerOnboardText.textContent =
          lone.name === "unowned"
            ? `No component boundaries configured yet — showing all ${lone.files} files. Run clarity init to define components.`
            : `Single component (${lone.name}) — showing all ${lone.files} files directly.`;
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
    syncLanguageUI();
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
