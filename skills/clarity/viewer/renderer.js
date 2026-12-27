/**
 * SVG graph renderer, node dragging, and selection/overlay highlight engine.
 */

(function initRenderer(root) {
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

  function defaultMarkerForEdge(e) {
    if (e.forbidden) return "url(#arrow-danger)";
    if (e.cycle) return "url(#arrow-warn)";
    return "url(#arrow)";
  }

  function overlayLabel(key) {
    if (key === "violations") return "P0 Violations";
    if (key === "cycles") return "Cycles";
    if (key === "frag") return "Fragmentation";
    return "Ledger Findings";
  }

  function applyHighlight(nodeEls, edgeEls, state, ui, groupEls) {
    const activeOverlays = Object.entries(state.overlays).filter(([, on]) => on).map(([k]) => k);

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

    const focusedGroup = !state.selected && state.focusedGroup ? state.focusedGroup : null;
    const focusedMemberIds = focusedGroup ? new Set(focusedGroup.memberIds || []) : null;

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
    const hasGroupFocus = Boolean(focusedMemberIds && focusedMemberIds.size > 0);
    const overlayHasMatches = overlayMatchedNodes.size > 0 || overlayMatchedEdges.size > 0;
    const connected = new Set(hasSelection ? selectedGids : hasGroupFocus ? focusedMemberIds : []);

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
      } else if (hasGroupFocus) {
        const fromIn = focusedMemberIds.has(edge.from);
        const toIn = focusedMemberIds.has(edge.to);
        if (fromIn && toIn) {
          el.setAttribute("marker-end", defaultMarkerForEdge(edge));
        } else if (fromIn && !toIn) {
          el.classList.add("hl-out");
          el.setAttribute("marker-end", "url(#arrow-out)");
          connected.add(edge.to);
        } else if (!fromIn && toIn) {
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
      } else if (hasGroupFocus) {
        if (!connected.has(gid)) el.classList.add("dim");
      } else if (activeOverlays.length > 0 && overlayHasMatches) {
        if (!overlayMatchedNodes.has(gid)) el.classList.add("dim");
      }
    }

    if (groupEls) {
      for (const [key, { el, group }] of groupEls.entries()) {
        el.classList.remove("selected", "dim");
        if (hasGroupFocus) {
          if (key === focusedGroup.key) {
            el.classList.add("selected");
          } else {
            const overlapsFocused = (group.memberIds || []).some((id) => focusedMemberIds.has(id));
            if (!overlapsFocused) el.classList.add("dim");
          }
        }
      }
    }

    if (!ui?.bannerOverlay) return;
    if (activeOverlays.length === 0) {
      ui.bannerOverlay.hidden = true;
    } else {
      const names = activeOverlays.map(overlayLabel).join(" + ");
      const count = overlayMatchedNodes.size;
      if (hasSelection) {
        const selNode = nodeEls.get([...selectedGids][0])?.node;
        const selLabel = selNode ? selNode.label : String(state.selected.id);
        ui.bannerOverlayText.textContent = `Focused on ${selLabel} · Active overlay: ${names} (${count} ${count === 1 ? "match" : "matches"} in view)`;
        ui.btnOverlayClearSel.hidden = false;
      } else if (count === 0) {
        ui.bannerOverlayText.textContent = `Overlay (${names}): 0 matches in this view — graph kept visible.`;
        ui.btnOverlayClearSel.hidden = true;
      } else {
        ui.bannerOverlayText.textContent = `Overlay active: ${names} — highlighting ${count} ${count === 1 ? "node" : "nodes"} in this view.`;
        ui.btnOverlayClearSel.hidden = true;
      }
      ui.bannerOverlay.hidden = false;
    }
  }

  function drawGraphSvg(layers, state, callbacks) {
    const { routeEdge, edgeMidpoint, isBackEdge } = root.ClarityLayout;
    const { groupsLayer, edgesLayer, edgeLabelsLayer, nodesLayer } = layers;
    groupsLayer.innerHTML = "";
    edgesLayer.innerHTML = "";
    edgeLabelsLayer.innerHTML = "";
    nodesLayer.innerHTML = "";

    const { nodes, edges, positions, groups, lanes, rankBrackets, edgeRoutes, bounds } = state.graph;
    const edgeEls = [];
    const nodeEls = new Map();
    const groupEls = new Map();

    // Compute per-node drag bounds from any owning swimlane / inner group container
    const dragBoundsByNode = new Map();
    function applyContainerConstraint(memberIds, minX, minY, maxX, maxY) {
      for (const id of memberIds || []) {
        const cur = dragBoundsByNode.get(id);
        if (!cur) {
          dragBoundsByNode.set(id, { minX, minY, maxX, maxY });
        } else {
          cur.minX = Math.max(cur.minX, minX);
          cur.minY = Math.max(cur.minY, minY);
          cur.maxX = Math.min(cur.maxX, maxX);
          cur.maxY = Math.min(cur.maxY, maxY);
        }
      }
    }
    for (const lane of lanes || []) {
      applyContainerConstraint(lane.memberIds, lane.x + 12, lane.y + 28, lane.x + lane.w - 12, lane.y + lane.h - 12);
    }
    for (const grp of groups || []) {
      applyContainerConstraint(grp.memberIds, grp.x + 10, grp.y + 24, grp.x + grp.w - 10, grp.y + grp.h - 10);
    }

    function bindGroupFocus(el, groupObj) {
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (callbacks.wasPanMoved && callbacks.wasPanMoved()) return;
        if (callbacks.onFocusGroup) callbacks.onFocusGroup(groupObj);
      });
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          ev.stopPropagation();
          if (callbacks.onFocusGroup) callbacks.onFocusGroup(groupObj);
        }
      });
    }

    for (const lane of lanes || []) {
      const laneKey = lane.key || `lane:${lane.label}`;
      const laneObj = { ...lane, key: laneKey, kind: "lane" };
      const lWrap = svgEl("g", {
        class: `lane-wrap${state.focusedGroup?.key === laneKey ? " selected" : ""}`,
        tabindex: "0",
        role: "button",
        "aria-label": `Focus subsystem ${lane.label}`,
      });
      const tip = svgEl("title");
      tip.textContent = `Click to focus ${lane.label}`;
      lWrap.appendChild(tip);
      lWrap.appendChild(
        svgEl("rect", {
          class: `lane-box${lane.standalone ? " standalone" : ""}`,
          x: lane.x,
          y: lane.y,
          width: lane.w,
          height: lane.h,
        }),
      );
      const lTitle = svgEl("text", { class: "lane-label", x: lane.x + 14, y: lane.y + 20 });
      lTitle.textContent = lane.label;
      lWrap.appendChild(lTitle);
      bindGroupFocus(lWrap, laneObj);
      groupsLayer.appendChild(lWrap);
      groupEls.set(laneKey, { el: lWrap, group: laneObj });
    }

    for (const rb of rankBrackets || []) {
      groupsLayer.appendChild(svgEl("rect", { class: "rank-bracket", x: rb.x, y: rb.y, width: rb.w, height: rb.h }));
      const lbl = svgEl("text", { class: "rank-bracket-label", x: rb.x + 10, y: rb.y + 15 });
      lbl.textContent = rb.label;
      groupsLayer.appendChild(lbl);
    }

    for (const grp of groups || []) {
      const grpObj = { ...grp, kind: "group" };
      const gWrap = svgEl("g", {
        class: `group-wrap${state.focusedGroup?.key === grp.key ? " selected" : ""}`,
        tabindex: "0",
        role: "button",
        "aria-label": `Focus group ${grp.label} (${grp.count} items)`,
      });
      gWrap.appendChild(svgEl("rect", { class: "group-box", x: grp.x, y: grp.y, width: grp.w, height: grp.h }));
      const shortLabel = grp.label.length > 26 ? `…${grp.label.slice(-25)}` : grp.label;
      const gTitle = svgEl("text", { class: "group-label", x: grp.x + 10, y: grp.y + 15 });
      gTitle.textContent = shortLabel;
      const tip = svgEl("title");
      tip.textContent = `${grp.label} (${grp.count} items) · Click to focus`;
      gWrap.appendChild(tip);
      gWrap.appendChild(gTitle);
      bindGroupFocus(gWrap, grpObj);
      groupsLayer.appendChild(gWrap);
      groupEls.set(grp.key, { el: gWrap, group: grpObj });
    }

    let backEdgeIdx = 0;
    edges.forEach((e, eIdx) => {
      const src = positions.get(e.from);
      const dst = positions.get(e.to);
      if (!src || !dst) return;
      const isBack = isBackEdge(src, dst, state.direction);
      const routeMeta = edgeRoutes?.[eIdx] || {};
      const routeOpts = {
        bounds,
        laneBounds: routeMeta.laneBounds || bounds,
        channelIndex: isBack ? backEdgeIdx++ : 0,
      };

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
    });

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

      g.appendChild(svgEl("rect", { class: "node-rect", width: pos.w, height: pos.h }));

      if (n.nodeType === "component" && !n.external) {
        g.appendChild(svgEl("rect", { class: "node-header-band", x: 1, y: 1, width: pos.w - 2, height: 28, rx: 5, ry: 5 }));
        g.appendChild(svgEl("line", { class: "node-divider", x1: 1, y1: 29, x2: pos.w - 1, y2: 29 }));
      } else if (n.nodeType === "file" && !n.external) {
        g.appendChild(svgEl("path", {
          class: "node-fold",
          d: `M ${pos.w - 11} 1 L ${pos.w - 1} 11 L ${pos.w - 11} 11 Z`,
        }));
      }

      const drillW = 22;
      let badgesW = 0;
      const measuredBadges = (n.badges || []).slice(0, 2).map((b) => {
        const bw = Math.round(b.text.length * 6.4 + 10);
        badgesW += bw + 4;
        return { ...b, bw };
      });

      const isCompCard = n.nodeType === "component" && !n.external;
      const titleRightReserve = isCompCard ? drillW + 14 : badgesW + drillW + 16;
      const availTitlePx = Math.max(54, pos.w - 12 - titleRightReserve);
      const maxTitleChars = Math.max(7, Math.floor(availTitlePx / 7.5));
      const titleY = isCompCard ? 19 : 21;
      const subY = isCompCard ? 49 : 41;

      const titleEl = svgEl("text", { class: "node-title", x: 11, y: titleY });
      titleEl.textContent = truncateStr(n.label, maxTitleChars);
      g.appendChild(titleEl);

      const subRightReserve = isCompCard ? badgesW + 14 : drillW + 14;
      const maxSubChars = Math.max(10, Math.floor((pos.w - 11 - subRightReserve) / 6.3));
      const subEl = svgEl("text", { class: "node-sub", x: 11, y: subY });
      subEl.textContent = truncateStr(n.sub, maxSubChars);
      g.appendChild(subEl);

      let bx = isCompCard ? pos.w - 8 : pos.w - drillW - 10;
      for (const b of measuredBadges) {
        bx -= b.bw;
        const fill = b.cls === "danger" ? "var(--danger-soft)" : b.cls === "warn" ? "var(--warn-soft)" : "var(--accent-soft)";
        const col = b.cls === "danger" ? "var(--danger)" : b.cls === "warn" ? "var(--warn)" : "var(--accent)";
        const by = isCompCard ? 37.5 : 7;
        g.appendChild(svgEl("rect", { class: "node-badge-bg", x: bx, y: by, width: b.bw, height: 16, fill }));
        const bt = svgEl("text", { class: "node-badge-txt", x: bx + 5, y: by + 11.5, fill: col });
        bt.textContent = b.text;
        g.appendChild(bt);
        bx -= 4;
      }

      const drillG = svgEl("g", {
        class: "node-drill",
        transform: `translate(${pos.w - 24}, ${isCompCard ? 5 : Math.round((pos.h - 20) / 2)})`,
      });
      const drillTip = svgEl("title");
      drillTip.textContent = n.nodeType === "symbol" ? "Trace call path" : `Drill into ${n.label}`;
      drillG.appendChild(drillTip);
      drillG.appendChild(svgEl("rect", { class: "node-drill-bg", x: 0, y: 0, width: 18, height: 20 }));
      drillG.appendChild(svgEl("path", { class: "node-drill-icon", d: "M7 6L11.5 10L7 14" }));
      drillG.addEventListener("mousedown", (ev) => ev.stopPropagation());
      drillG.addEventListener("click", (ev) => {
        ev.stopPropagation();
        callbacks.onDrill(n);
      });
      g.appendChild(drillG);

      const containerBounds = dragBoundsByNode.get(n.id) || null;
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
          let nextX = origX + dx;
          let nextY = origY + dy;
          if (containerBounds) {
            const maxX = Math.max(containerBounds.minX, containerBounds.maxX - pos.w);
            const maxY = Math.max(containerBounds.minY, containerBounds.maxY - pos.h);
            nextX = Math.max(containerBounds.minX, Math.min(maxX, nextX));
            nextY = Math.max(containerBounds.minY, Math.min(maxY, nextY));
          }
          pos.x = nextX;
          pos.y = nextY;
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
        callbacks.onSelect(n);
      });

      g.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        callbacks.onDrill(n);
      });

      g.addEventListener("keydown", (ev) => {
        if (ev.key === " ") {
          ev.preventDefault();
          callbacks.onSelect(n);
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          const alreadySelected =
            state.selected && state.selected.type === n.nodeType && state.selected.id === n.targetId;
          if (ev.shiftKey || alreadySelected) {
            callbacks.onDrill(n);
          } else {
            callbacks.onSelect(n);
          }
        }
      });

      nodesLayer.appendChild(g);
      nodeEls.set(n.id, { node: n, el: g });
    }

    return { nodeEls, edgeEls, groupEls };
  }

  root.ClarityRenderer = { drawGraphSvg, applyHighlight, overlayLabel };
})(window);
