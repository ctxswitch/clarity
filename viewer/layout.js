/**
 * Deterministic cycle-safe layered DAG layout engine.
 * Shared between browser visualization (via window.ClarityLayout) and Node unit tests.
 */

(function initLayout(root) {
  function assignRanks(nodes, edges) {
    const idSet = new Set(nodes.map((n) => n.id));
    const fixed = new Map();
    const outAdj = new Map();
    const inDeg = new Map();
    for (const n of nodes) {
      outAdj.set(n.id, []);
      inDeg.set(n.id, 0);
      if (typeof n.fixedRank === "number") fixed.set(n.id, n.fixedRank);
    }
    for (const e of edges) {
      if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
      outAdj.get(e.from).push(e.to);
      inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    }

    // Break cycles via DFS starting from lowest in-degree nodes
    const state = new Map(); // 0=unvisited, 1=visiting, 2=done
    const dagOut = new Map();
    const dagIn = new Map();
    for (const n of nodes) {
      dagOut.set(n.id, []);
      dagIn.set(n.id, []);
    }
    const ordered = [...nodes].sort(
      (a, b) => (inDeg.get(a.id) || 0) - (inDeg.get(b.id) || 0) || String(a.id).localeCompare(String(b.id)),
    );
    function dfs(u) {
      state.set(u, 1);
      for (const v of outAdj.get(u) || []) {
        const st = state.get(v) || 0;
        if (st === 1) continue; // back-edge breaks cycle
        dagOut.get(u).push(v);
        dagIn.get(v).push(u);
        if (st === 0) dfs(v);
      }
      state.set(u, 2);
    }
    for (const n of ordered) {
      if (!state.get(n.id)) dfs(n.id);
    }

    // Longest-path rank on DAG for non-fixed nodes
    const ranks = new Map();
    const visiting = new Set();
    function computeRank(u) {
      if (ranks.has(u)) return ranks.get(u);
      if (fixed.has(u)) {
        ranks.set(u, fixed.get(u));
        return fixed.get(u);
      }
      if (visiting.has(u)) return 0;
      visiting.add(u);
      let best = 0;
      for (const p of dagIn.get(u) || []) {
        best = Math.max(best, computeRank(p) + 1);
      }
      visiting.delete(u);
      ranks.set(u, best);
      return best;
    }
    for (const n of nodes) computeRank(n.id);

    // Shift non-fixed nodes if any fixedRank uses negative numbers (e.g. call-path view)
    const minRank = Math.min(...[...ranks.values(), 0]);
    if (minRank < 0) {
      for (const [k, v] of ranks.entries()) ranks.set(k, v - minRank);
    }
    // Pin any fixedRank === Infinity to maxRank + 1 (rightmost external boundary pills)
    const finiteMax = Math.max(
      0,
      ...[...ranks.values()].filter((v) => Number.isFinite(v)),
    );
    for (const n of nodes) {
      if (n.fixedRank === Infinity) ranks.set(n.id, finiteMax + 1);
    }
    return ranks;
  }

  function sortWithGroupLocality(list, scoreFn) {
    const hasGroups = list.some((n) => n.group && !n.external);
    if (!hasGroups) {
      list.sort((a, b) => scoreFn(a) - scoreFn(b) || String(a.label).localeCompare(String(b.label)));
      return list;
    }

    const clusters = new Map();
    for (const n of list) {
      const gKey = !n.external && n.group ? `g:${n.group}` : `u:${n.id}`;
      const bucket = clusters.get(gKey) || { key: gKey, group: !n.external ? n.group : "", items: [] };
      bucket.items.push(n);
      clusters.set(gKey, bucket);
    }

    const clusterList = [...clusters.values()];
    for (const c of clusterList) {
      c.items.sort((a, b) => scoreFn(a) - scoreFn(b) || String(a.label).localeCompare(String(b.label)));
      let sum = 0;
      for (const it of c.items) sum += scoreFn(it);
      c.score = sum / c.items.length;
    }
    clusterList.sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));

    const flattened = [];
    for (const c of clusterList) {
      for (const it of c.items) flattened.push(it);
    }
    return flattened;
  }

  function computeColumnLength(col, nodeSize, itemGap, groupExtraGap) {
    if (col.length === 0) return 0;
    let total = col.length * nodeSize + Math.max(0, col.length - 1) * itemGap;
    for (let i = 1; i < col.length; i += 1) {
      const prev = col[i - 1];
      const curr = col[i];
      if ((prev.group || "") !== (curr.group || "") && (prev.group || curr.group)) {
        total += groupExtraGap;
      }
    }
    return total;
  }

  function layoutLayeredGraph(nodes, edges, opts = {}) {
    const direction = opts.direction || "TB";
    const nodeW = opts.nodeW || 204;
    const nodeH = opts.nodeH || 58;
    const rankGap = opts.rankGap || (direction === "LR" ? 104 : 76);
    const itemGap = opts.itemGap || (direction === "LR" ? 20 : 26);
    const groupExtraGap = 24;
    const maxPerBand = opts.maxPerBand || 12;

    if (nodes.length === 0) {
      return {
        positions: new Map(),
        groups: [],
        rankBrackets: [],
        bounds: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
        width: 400,
        height: 300,
        nodeW,
        nodeH,
      };
    }

    const ranks = assignRanks(nodes, edges);
    const byRank = new Map();
    for (const n of nodes) {
      const r = ranks.get(n.id) || 0;
      const arr = byRank.get(r) || [];
      arr.push(n);
      byRank.set(r, arr);
    }

    const rankKeys = [...byRank.keys()].sort((a, b) => a - b);
    for (const r of rankKeys) {
      byRank.get(r).sort((a, b) => (a.group || "").localeCompare(b.group || "") || String(a.label).localeCompare(String(b.label)));
    }

    // Build neighbor lookup for 3 sweeps of barycenter crossing reduction (preserving group locality)
    const neighbors = new Map();
    for (const n of nodes) neighbors.set(n.id, []);
    for (const e of edges) {
      if (neighbors.has(e.from) && neighbors.has(e.to)) {
        neighbors.get(e.from).push(e.to);
        neighbors.get(e.to).push(e.from);
      }
    }

    for (let pass = 0; pass < 3; pass += 1) {
      const orderPos = new Map();
      for (const r of rankKeys) {
        byRank.get(r).forEach((n, idx) => orderPos.set(n.id, idx));
      }
      const sweep = pass % 2 === 0 ? rankKeys : [...rankKeys].reverse();
      for (const r of sweep) {
        const scoreFn = (node) => {
          const nbrs = neighbors.get(node.id) || [];
          if (nbrs.length === 0) return orderPos.get(node.id) || 0;
          let sum = 0;
          for (const nid of nbrs) sum += orderPos.get(nid) || 0;
          return sum / nbrs.length;
        };
        byRank.set(r, sortWithGroupLocality(byRank.get(r), scoreFn));
      }
    }

    // Wrap overcrowded ranks into sub-columns while tracking rank provenance for brackets
    const columns = [];
    for (const r of rankKeys) {
      const list = byRank.get(r);
      if (list.length <= maxPerBand) {
        columns.push({ rank: r, subIndex: 0, subCount: 1, items: list });
      } else {
        const chunks = Math.ceil(list.length / maxPerBand);
        const perChunk = Math.ceil(list.length / chunks);
        for (let i = 0, subIdx = 0; i < list.length; i += perChunk, subIdx += 1) {
          columns.push({ rank: r, subIndex: subIdx, subCount: chunks, items: list.slice(i, i + perChunk) });
        }
      }
    }

    const pad = 56;
    const positions = new Map();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = 0;
    let maxY = 0;

    if (direction === "LR") {
      const colHeights = columns.map((c) => computeColumnLength(c.items, nodeH, itemGap, groupExtraGap));
      const totalH = Math.max(...colHeights, nodeH);
      let cursorX = pad;
      columns.forEach((col, cIdx) => {
        if (cIdx > 0) {
          const prev = columns[cIdx - 1];
          const gap = prev.rank === col.rank ? Math.round(rankGap * 0.56) : rankGap;
          cursorX += nodeW + gap;
        }
        const colH = colHeights[cIdx];
        let cursorY = pad + (totalH - colH) / 2;
        col.items.forEach((n, idx) => {
          if (idx > 0) {
            const prev = col.items[idx - 1];
            cursorY += nodeH + itemGap;
            if ((prev.group || "") !== (n.group || "") && (prev.group || n.group)) {
              cursorY += groupExtraGap;
            }
          }
          positions.set(n.id, { x: cursorX, y: cursorY, w: nodeW, h: nodeH, rank: col.rank });
          minX = Math.min(minX, cursorX);
          minY = Math.min(minY, cursorY);
          maxX = Math.max(maxX, cursorX + nodeW);
          maxY = Math.max(maxY, cursorY + nodeH);
        });
      });
    } else {
      const rowWidths = columns.map((c) => computeColumnLength(c.items, nodeW, itemGap, groupExtraGap));
      const totalW = Math.max(...rowWidths, nodeW);
      let cursorY = pad;
      columns.forEach((row, rIdx) => {
        if (rIdx > 0) {
          const prev = columns[rIdx - 1];
          const gap = prev.rank === row.rank ? Math.round(rankGap * 0.56) : rankGap;
          cursorY += nodeH + gap;
        }
        const rowW = rowWidths[rIdx];
        let cursorX = pad + (totalW - rowW) / 2;
        row.items.forEach((n, idx) => {
          if (idx > 0) {
            const prev = row.items[idx - 1];
            cursorX += nodeW + itemGap;
            if ((prev.group || "") !== (n.group || "") && (prev.group || n.group)) {
              cursorX += groupExtraGap;
            }
          }
          positions.set(n.id, { x: cursorX, y: cursorY, w: nodeW, h: nodeH, rank: row.rank });
          minX = Math.min(minX, cursorX);
          minY = Math.min(minY, cursorY);
          maxX = Math.max(maxX, cursorX + nodeW);
          maxY = Math.max(maxY, cursorY + nodeH);
        });
      });
    }

    // Build contiguous group bounding boxes for multi-node directory/class clusters
    const groups = [];
    for (const col of columns) {
      let runStart = 0;
      while (runStart < col.items.length) {
        const first = col.items[runStart];
        const gName = !first.external && first.group && first.group !== "top-level" ? first.group : "";
        let runEnd = runStart + 1;
        if (gName) {
          while (
            runEnd < col.items.length &&
            !col.items[runEnd].external &&
            col.items[runEnd].group === gName
          ) {
            runEnd += 1;
          }
        }
        const count = runEnd - runStart;
        if (gName && count >= 2) {
          let gx1 = Infinity;
          let gy1 = Infinity;
          let gx2 = -Infinity;
          let gy2 = -Infinity;
          const memberIds = [];
          for (let i = runStart; i < runEnd; i += 1) {
            const p = positions.get(col.items[i].id);
            if (!p) continue;
            memberIds.push(col.items[i].id);
            gx1 = Math.min(gx1, p.x);
            gy1 = Math.min(gy1, p.y);
            gx2 = Math.max(gx2, p.x + p.w);
            gy2 = Math.max(gy2, p.y + p.h);
          }
          if (Number.isFinite(gx1)) {
            const box = {
              key: `${col.rank}:${col.subIndex}:${gName}`,
              label: gName,
              count,
              memberIds,
              x: gx1 - 10,
              y: gy1 - 24,
              w: gx2 - gx1 + 20,
              h: gy2 - gy1 + 34,
            };
            groups.push(box);
            minX = Math.min(minX, box.x);
            minY = Math.min(minY, box.y);
            maxX = Math.max(maxX, box.x + box.w);
            maxY = Math.max(maxY, box.y + box.h);
          }
        }
        runStart = runEnd;
      }
    }

    // Build rank brackets whenever a single topological rank wrapped across multiple sub-columns
    const rankBrackets = [];
    const bySplitRank = new Map();
    for (const col of columns) {
      if (col.subCount > 1) {
        const arr = bySplitRank.get(col.rank) || [];
        arr.push(...col.items);
        bySplitRank.set(col.rank, arr);
      }
    }
    for (const [rank, items] of bySplitRank.entries()) {
      let rx1 = Infinity;
      let ry1 = Infinity;
      let rx2 = -Infinity;
      let ry2 = -Infinity;
      for (const n of items) {
        const p = positions.get(n.id);
        if (!p) continue;
        rx1 = Math.min(rx1, p.x);
        ry1 = Math.min(ry1, p.y);
        rx2 = Math.max(rx2, p.x + p.w);
        ry2 = Math.max(ry2, p.y + p.h);
      }
      if (Number.isFinite(rx1)) {
        const bracket = {
          rank,
          label: `Same depth (${items.length})`,
          x: rx1 - 16,
          y: ry1 - 34,
          w: rx2 - rx1 + 32,
          h: ry2 - ry1 + 48,
        };
        rankBrackets.push(bracket);
        minX = Math.min(minX, bracket.x);
        minY = Math.min(minY, bracket.y);
        maxX = Math.max(maxX, bracket.x + bracket.w);
        maxY = Math.max(maxY, bracket.y + bracket.h);
      }
    }

    const bounds = {
      minX: Number.isFinite(minX) ? minX : pad,
      minY: Number.isFinite(minY) ? minY : pad,
      maxX: Math.max(maxX, pad + nodeW),
      maxY: Math.max(maxY, pad + nodeH),
    };

    return {
      positions,
      groups,
      rankBrackets,
      bounds,
      width: bounds.maxX + pad,
      height: bounds.maxY + pad,
      nodeW,
      nodeH,
    };
  }

  function isBackEdge(src, dst, direction) {
    if (direction === "TB") return dst.y < src.y + src.h - 10;
    return dst.x < src.x + src.w - 10;
  }

  const ARROW_TIP_OFFSET = 10;

  function routeEdge(src, dst, direction, opts = {}) {
    const channel = opts.channelIndex || 0;
    const bounds = opts.bounds || null;

    if (direction === "TB") {
      const sx = src.x + src.w / 2;
      const sy = src.y + src.h;
      const tx = dst.x + dst.w / 2;
      const ty = dst.y;
      if (ty < sy - 10) {
        const outerX = Math.max(src.x + src.w, dst.x + dst.w, bounds ? bounds.maxX : 0) + 34 + channel * 18;
        const py0 = src.y + src.h / 2;
        const py1 = dst.y + dst.h / 2;
        const endX = dst.x + dst.w + ARROW_TIP_OFFSET;
        const stubX = endX + 6;
        return `M ${src.x + src.w} ${py0} C ${outerX} ${py0}, ${outerX} ${py1}, ${stubX} ${py1} L ${endX} ${py1}`;
      }
      const endY = ty - ARROW_TIP_OFFSET;
      const gap = endY - sy;
      if (gap <= 10) {
        return `M ${sx} ${sy} L ${tx} ${endY}`;
      }
      const stubLen = Math.min(6, Math.max(3, gap * 0.14));
      const stubY = endY - stubLen;
      const dy = Math.max(22, (stubY - sy) * 0.5);
      return `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${stubY - dy}, ${tx} ${stubY} L ${tx} ${endY}`;
    }

    const sx = src.x + src.w;
    const sy = src.y + src.h / 2;
    const tx = dst.x;
    const ty = dst.y + dst.h / 2;
    if (tx < sx - 10) {
      // Staggered back-edge channel routed cleanly above column bounds
      const topRef = bounds ? Math.min(src.y, dst.y, bounds.minY) : Math.min(src.y, dst.y);
      const archY = topRef - 28 - channel * 18;
      const px0 = src.x + src.w / 2;
      const px1 = dst.x + dst.w / 2;
      const endY = dst.y - ARROW_TIP_OFFSET;
      const stubY = endY - 6;
      return `M ${px0} ${src.y} C ${px0} ${archY}, ${px1} ${archY}, ${px1} ${stubY} L ${px1} ${endY}`;
    }
    const endX = tx - ARROW_TIP_OFFSET;
    const gap = endX - sx;
    if (gap <= 10) {
      return `M ${sx} ${sy} L ${endX} ${ty}`;
    }
    const stubLen = Math.min(6, Math.max(3, gap * 0.14));
    const stubX = endX - stubLen;
    const dx = Math.max(24, (stubX - sx) * 0.5);
    return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${stubX - dx} ${ty}, ${stubX} ${ty} L ${endX} ${ty}`;
  }

  function edgeMidpoint(src, dst, direction, opts = {}) {
    const channel = opts.channelIndex || 0;
    const bounds = opts.bounds || null;

    if (direction === "TB") {
      const sy = src.y + src.h;
      const ty = dst.y;
      if (ty < sy - 10) {
        const outerX = Math.max(src.x + src.w, dst.x + dst.w, bounds ? bounds.maxX : 0) + 34 + channel * 18;
        const p0x = src.x + src.w;
        const p3x = dst.x + dst.w + ARROW_TIP_OFFSET + 6;
        return {
          x: 0.125 * p0x + 0.75 * outerX + 0.125 * p3x,
          y: (src.y + src.h / 2 + dst.y + dst.h / 2) / 2,
        };
      }
      return {
        x: (src.x + src.w / 2 + dst.x + dst.w / 2) / 2,
        y: (sy + (ty - ARROW_TIP_OFFSET)) / 2,
      };
    }

    const sx = src.x + src.w;
    const tx = dst.x;
    if (tx < sx - 10) {
      const topRef = bounds ? Math.min(src.y, dst.y, bounds.minY) : Math.min(src.y, dst.y);
      const archY = topRef - 28 - channel * 18;
      return {
        x: (src.x + src.w / 2 + dst.x + dst.w / 2) / 2,
        y: 0.125 * src.y + 0.75 * archY + 0.125 * (dst.y - ARROW_TIP_OFFSET - 6),
      };
    }
    return {
      x: (sx + (tx - ARROW_TIP_OFFSET)) / 2,
      y: (src.y + src.h / 2 + dst.y + dst.h / 2) / 2,
    };
  }

  const api = { assignRanks, layoutLayeredGraph, routeEdge, edgeMidpoint, isBackEdge };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ClarityLayout = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
