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

  function layoutLayeredGraph(nodes, edges, opts = {}) {
    const direction = opts.direction || "LR";
    const nodeW = opts.nodeW || 196;
    const nodeH = opts.nodeH || 54;
    const rankGap = opts.rankGap || (direction === "LR" ? 96 : 68);
    const itemGap = opts.itemGap || (direction === "LR" ? 18 : 24);
    const maxPerBand = opts.maxPerBand || 12;

    if (nodes.length === 0) {
      return { positions: new Map(), width: 400, height: 300, nodeW, nodeH };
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

    // Build neighbor lookup for 3 sweeps of barycenter crossing reduction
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
        const list = byRank.get(r);
        list.sort((a, b) => {
          const score = (node) => {
            const nbrs = neighbors.get(node.id) || [];
            if (nbrs.length === 0) return orderPos.get(node.id) || 0;
            let sum = 0;
            for (const nid of nbrs) sum += orderPos.get(nid) || 0;
            return sum / nbrs.length;
          };
          return score(a) - score(b) || String(a.label).localeCompare(String(b.label));
        });
      }
    }

    // Wrap overcrowded ranks into sub-columns so tall graphs stay scannable
    const columns = [];
    for (const r of rankKeys) {
      const list = byRank.get(r);
      if (list.length <= maxPerBand) {
        columns.push(list);
      } else {
        const chunks = Math.ceil(list.length / maxPerBand);
        const perChunk = Math.ceil(list.length / chunks);
        for (let i = 0; i < list.length; i += perChunk) {
          columns.push(list.slice(i, i + perChunk));
        }
      }
    }

    const pad = 44;
    const positions = new Map();
    let maxX = 0;
    let maxY = 0;

    if (direction === "LR") {
      const maxColCount = Math.max(...columns.map((c) => c.length));
      const totalH = maxColCount * nodeH + Math.max(0, maxColCount - 1) * itemGap;
      columns.forEach((col, cIdx) => {
        const colH = col.length * nodeH + Math.max(0, col.length - 1) * itemGap;
        const startY = pad + (totalH - colH) / 2;
        const x = pad + cIdx * (nodeW + rankGap);
        col.forEach((n, idx) => {
          const y = startY + idx * (nodeH + itemGap);
          positions.set(n.id, { x, y, w: nodeW, h: nodeH });
          maxX = Math.max(maxX, x + nodeW);
          maxY = Math.max(maxY, y + nodeH);
        });
      });
    } else {
      const maxRowCount = Math.max(...columns.map((c) => c.length));
      const totalW = maxRowCount * nodeW + Math.max(0, maxRowCount - 1) * itemGap;
      columns.forEach((row, rIdx) => {
        const rowW = row.length * nodeW + Math.max(0, row.length - 1) * itemGap;
        const startX = pad + (totalW - rowW) / 2;
        const y = pad + rIdx * (nodeH + rankGap);
        row.forEach((n, idx) => {
          const x = startX + idx * (nodeW + itemGap);
          positions.set(n.id, { x, y, w: nodeW, h: nodeH });
          maxX = Math.max(maxX, x + nodeW);
          maxY = Math.max(maxY, y + nodeH);
        });
      });
    }

    return { positions, width: maxX + pad, height: maxY + pad, nodeW, nodeH };
  }

  function routeEdge(src, dst, direction) {
    if (direction === "TB") {
      const sx = src.x + src.w / 2;
      const sy = src.y + src.h;
      const tx = dst.x + dst.w / 2;
      const ty = dst.y;
      const dy = Math.max(30, Math.abs(ty - sy) * 0.48);
      if (ty < sy) {
        const arcX = Math.max(src.x + src.w, dst.x + dst.w) + 42;
        return `M ${src.x + src.w} ${src.y + src.h / 2} C ${arcX} ${src.y + src.h / 2}, ${arcX} ${dst.y + dst.h / 2}, ${dst.x + dst.w} ${dst.y + dst.h / 2}`;
      }
      return `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
    }

    const sx = src.x + src.w;
    const sy = src.y + src.h / 2;
    const tx = dst.x;
    const ty = dst.y + dst.h / 2;
    if (tx < sx - 10) {
      // Back-edge arch above both nodes so cycles stand out cleanly
      const archY = Math.min(src.y, dst.y) - 34;
      return `M ${src.x + src.w / 2} ${src.y} C ${src.x + src.w / 2} ${archY}, ${dst.x + dst.w / 2} ${archY}, ${dst.x + dst.w / 2} ${dst.y}`;
    }
    const dx = Math.max(32, Math.abs(tx - sx) * 0.48);
    return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
  }

  const api = { assignRanks, layoutLayeredGraph, routeEdge };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ClarityLayout = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
