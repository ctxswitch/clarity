/**
 * Deterministic cycle-safe layered DAG layout engine.
 * Shared between browser visualization (via window.ClarityLayout) and Node unit tests.
 */

(function initLayout(root) {
  const ARROW_TIP_OFFSET = 10;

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

  function partitionIntoLanes(nodes, edges) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) {
      if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
      adj.get(e.from).push(e.to);
      adj.get(e.to).push(e.from);
    }

    const visited = new Set();
    const connected = [];
    const isolated = [];
    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      const stack = [n.id];
      visited.add(n.id);
      const members = [];
      while (stack.length > 0) {
        const u = stack.pop();
        members.push(byId.get(u));
        for (const v of adj.get(u) || []) {
          if (!visited.has(v)) {
            visited.add(v);
            stack.push(v);
          }
        }
      }
      if (members.length === 1) {
        isolated.push(members[0]);
      } else {
        members.sort((a, b) => String(a.id).localeCompare(String(b.id)));
        connected.push(members);
      }
    }

    if (connected.length === 0) {
      return { connected: [isolated], isolated: [], allIsolated: true };
    }

    connected.sort(
      (a, b) => b.length - a.length || String(a[0].id).localeCompare(String(b[0].id)),
    );
    isolated.sort(
      (a, b) => (a.group || "").localeCompare(b.group || "") || String(a.label).localeCompare(String(b.label)),
    );
    return { connected, isolated, allIsolated: false };
  }

  function deriveLaneMeta(laneNodes, isStandalone) {
    const realNodes = laneNodes.filter((n) => !n.external);
    const count = realNodes.length || laneNodes.length;
    if (isStandalone) {
      return { label: `standalone · ${count}`, singleGroup: "" };
    }
    const groupCounts = new Map();
    for (const n of realNodes) {
      if (n.group && n.group !== "top-level") {
        groupCounts.set(n.group, (groupCounts.get(n.group) || 0) + 1);
      }
    }
    const sortedGroups = [...groupCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    if (sortedGroups.length === 1 && sortedGroups[0][1] === realNodes.length) {
      return { label: `${sortedGroups[0][0]} · ${count}`, singleGroup: sortedGroups[0][0] };
    }
    if (sortedGroups.length > 0) {
      const top = sortedGroups.slice(0, 3).map(([g]) => g);
      return { label: `${top.join(" · ")} (${count})`, singleGroup: "" };
    }
    return { label: `cluster · ${count}`, singleGroup: "" };
  }

  function sortWithGroupLocality(list, scoreFn) {
    const hasGroups = list.some((n) => !n.external && n.group);
    if (!hasGroups) {
      list.sort(
        (a, b) => scoreFn(a) - scoreFn(b) || String(a.label || a.id).localeCompare(String(b.label || b.id)),
      );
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
      c.items.sort(
        (a, b) => scoreFn(a) - scoreFn(b) || String(a.label || a.id).localeCompare(String(b.label || b.id)),
      );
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

  function gapBetweenItems(prev, curr, itemGap, groupExtraGap) {
    if ((prev.group || "") !== (curr.group || "") && (prev.group || curr.group)) {
      return itemGap + groupExtraGap;
    }
    return itemGap;
  }

  function computeBandLength(items, nodeSize, itemGap, groupExtraGap) {
    if (items.length === 0) return 0;
    let total = items.length * nodeSize;
    for (let i = 1; i < items.length; i += 1) {
      total += gapBetweenItems(items[i - 1], items[i], itemGap, groupExtraGap);
    }
    return total;
  }

  // Weighted Pool Adjacent Violators (PAV) projection onto monotone non-overlapping centers
  function projectBlockCenters(blocks) {
    if (blocks.length === 0) return [];
    const off = new Array(blocks.length).fill(0);
    for (let i = 1; i < blocks.length; i += 1) {
      off[i] = off[i - 1] + blocks[i - 1].size / 2 + blocks[i].gapBefore + blocks[i].size / 2;
    }
    const pool = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const z = blocks[i].desired - off[i];
      const w = blocks[i].weight;
      pool.push({ start: i, end: i, wSum: w, wzSum: w * z });
      while (pool.length >= 2) {
        const b = pool[pool.length - 1];
        const a = pool[pool.length - 2];
        if (a.wzSum / a.wSum <= b.wzSum / b.wSum) break;
        a.end = b.end;
        a.wSum += b.wSum;
        a.wzSum += b.wzSum;
        pool.pop();
      }
    }
    const out = new Array(blocks.length);
    for (const seg of pool) {
      const val = seg.wzSum / seg.wSum;
      for (let i = seg.start; i <= seg.end; i += 1) {
        out[i] = val + off[i];
      }
    }
    return out;
  }

  function buildRelaxBlocks(items, centers, desiredFn, nodeSize, itemGap, groupExtraGap) {
    const blocks = [];
    let i = 0;
    while (i < items.length) {
      const first = items[i];
      const gName = !first.external && first.group && first.group !== "top-level" ? first.group : "";
      let j = i + 1;
      if (gName) {
        while (j < items.length && !items[j].external && items[j].group === gName) {
          j += 1;
        }
      }
      const slice = items.slice(i, j);
      const size = computeBandLength(slice, nodeSize, itemGap, 0);
      const gapBefore = i === 0 ? 0 : gapBetweenItems(items[i - 1], first, itemGap, groupExtraGap);
      let curSum = 0;
      let desSum = 0;
      let hasDes = 0;
      for (const it of slice) {
        const cur = centers.get(it.id) || 0;
        curSum += cur;
        const d = desiredFn(it);
        if (Number.isFinite(d)) {
          desSum += d;
          hasDes += 1;
        }
      }
      const curCenter = curSum / slice.length;
      const target = hasDes > 0 ? desSum / hasDes : curCenter;
      blocks.push({
        items: slice,
        size,
        gapBefore,
        desired: curCenter + (target - curCenter) * 0.62,
        weight: slice.length,
      });
      i = j;
    }
    return blocks;
  }

  function layoutSingleLane(laneNodes, indexedEdges, opts) {
    const { direction, nodeW, nodeH, rankGap, itemGap, groupExtraGap, maxPerBand, singleGroup } = opts;
    const nodeCross = direction === "LR" ? nodeH : nodeW;
    const nodeFlow = direction === "LR" ? nodeW : nodeH;

    const rawEdges = indexedEdges.map((item) => item.edge);
    const ranks = assignRanks(laneNodes, rawEdges);

    const adjPreds = new Map();
    const adjSuccs = new Map();
    for (const n of laneNodes) {
      adjPreds.set(n.id, []);
      adjSuccs.set(n.id, []);
    }
    for (const { edge } of indexedEdges) {
      const r0 = ranks.get(edge.from);
      const r1 = ranks.get(edge.to);
      if (r0 === undefined || r1 === undefined || edge.from === edge.to) continue;
      const w = Math.log2(Math.max(1, Number(edge.weight || edge.label || 1)) + 1);
      if (r1 > r0) {
        // Weight shorter edges slightly higher so immediate neighbors align closely
        const spanWeight = w / Math.sqrt(r1 - r0);
        adjSuccs.get(edge.from).push({ id: edge.to, w: spanWeight });
        adjPreds.get(edge.to).push({ id: edge.from, w: spanWeight });
      } else {
        adjSuccs.get(edge.to).push({ id: edge.from, w: w * 0.35 });
        adjPreds.get(edge.from).push({ id: edge.to, w: w * 0.35 });
      }
    }

    const byRank = new Map();
    for (const n of laneNodes) {
      const r = ranks.get(n.id) || 0;
      const arr = byRank.get(r) || [];
      arr.push(n);
      byRank.set(r, arr);
    }
    const rankKeys = [...byRank.keys()].sort((a, b) => a - b);
    for (const r of rankKeys) {
      byRank.get(r).sort(
        (a, b) => (a.group || "").localeCompare(b.group || "") || String(a.label || a.id).localeCompare(String(b.label || b.id)),
      );
    }

    // Directional weighted normalized Sugiyama barycenter sweeps + combined settling passes,
    // retaining the lowest-crossing ordering seen across passes.
    const normPos = new Map();
    function updateNormPosForRank(r) {
      const list = byRank.get(r);
      if (list.length === 0) return;
      if (list.length === 1) {
        normPos.set(list[0].id, 0.5);
        return;
      }
      const denom = list.length - 1;
      list.forEach((n, idx) => normPos.set(n.id, idx / denom));
    }

    function countCrossings() {
      const idxMap = new Map();
      for (const r of rankKeys) {
        byRank.get(r).forEach((n, i) => idxMap.set(n.id, i));
      }
      let total = 0;
      for (let ri = 0; ri < rankKeys.length - 1; ri += 1) {
        const r = rankKeys[ri];
        const nextR = rankKeys[ri + 1];
        const pairs = [];
        for (const n of byRank.get(r)) {
          const uPos = idxMap.get(n.id);
          for (const nb of adjSuccs.get(n.id) || []) {
            if (ranks.get(nb.id) === nextR) {
              pairs.push([uPos, idxMap.get(nb.id)]);
            }
          }
        }
        for (let i = 0; i < pairs.length; i += 1) {
          const [u1, v1] = pairs[i];
          for (let j = i + 1; j < pairs.length; j += 1) {
            const [u2, v2] = pairs[j];
            if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) total += 1;
          }
        }
      }
      return total;
    }

    for (const r of rankKeys) updateNormPosForRank(r);
    let bestCrossings = countCrossings();
    let bestByRank = new Map(rankKeys.map((r) => [r, [...byRank.get(r)]]));

    for (let pass = 0; pass < 12; pass += 1) {
      const forward = pass % 2 === 0;
      const settling = pass >= 6;
      const sweep = settling
        ? (forward ? rankKeys : [...rankKeys].reverse())
        : (forward ? rankKeys.slice(1) : [...rankKeys].reverse().slice(1));
      for (const r of sweep) {
        const list = byRank.get(r);
        const scoreFn = (node) => {
          const primary = forward ? adjPreds.get(node.id) || [] : adjSuccs.get(node.id) || [];
          const secondary = forward ? adjSuccs.get(node.id) || [] : adjPreds.get(node.id) || [];
          let sum = 0;
          let wSum = 0;
          for (const nb of primary) {
            const p = normPos.get(nb.id);
            if (p !== undefined) {
              sum += p * nb.w;
              wSum += nb.w;
            }
          }
          if (settling || wSum === 0) {
            const secMul = settling ? 0.65 : 1.0;
            for (const nb of secondary) {
              const p = normPos.get(nb.id);
              if (p !== undefined) {
                sum += p * nb.w * secMul;
                wSum += nb.w * secMul;
              }
            }
          }
          return wSum > 0 ? sum / wSum : (normPos.get(node.id) ?? 0.5);
        };
        byRank.set(r, sortWithGroupLocality(list, scoreFn));
        updateNormPosForRank(r);
      }
      const crossings = countCrossings();
      if (crossings < bestCrossings) {
        bestCrossings = crossings;
        bestByRank = new Map(rankKeys.map((r) => [r, [...byRank.get(r)]]));
      }
    }
    for (const r of rankKeys) byRank.set(r, bestByRank.get(r));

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

    // Initial centered placement per column along cross axis
    const colLengths = columns.map((c) => computeBandLength(c.items, nodeCross, itemGap, groupExtraGap));
    const maxLen = Math.max(...colLengths, nodeCross);
    const centers = new Map();
    columns.forEach((col, cIdx) => {
      let cur = (maxLen - colLengths[cIdx]) / 2;
      col.items.forEach((it, idx) => {
        if (idx > 0) cur += gapBetweenItems(col.items[idx - 1], it, itemGap, groupExtraGap);
        centers.set(it.id, cur + nodeCross / 2);
        cur += nodeCross;
      });
    });

    // Light coordinate relaxation via rigid-group weighted PAV sweeps
    for (let iter = 0; iter < 6; iter += 1) {
      const forward = iter % 2 === 0;
      const colOrder = forward ? columns : [...columns].reverse();
      for (const col of colOrder) {
        const desiredFn = (it) => {
          const preds = adjPreds.get(it.id) || [];
          const succs = adjSuccs.get(it.id) || [];
          const pMul = forward ? 2.0 : 1.0;
          const sMul = forward ? 1.0 : 2.0;
          let sum = 0;
          let wSum = 0;
          for (const nb of preds) {
            const c = centers.get(nb.id);
            if (c !== undefined) {
              sum += c * nb.w * pMul;
              wSum += nb.w * pMul;
            }
          }
          for (const nb of succs) {
            const c = centers.get(nb.id);
            if (c !== undefined) {
              sum += c * nb.w * sMul;
              wSum += nb.w * sMul;
            }
          }
          return wSum > 0 ? sum / wSum : NaN;
        };
        const blocks = buildRelaxBlocks(col.items, centers, desiredFn, nodeCross, itemGap, groupExtraGap);
        const projected = projectBlockCenters(blocks);
        for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
          const blk = blocks[bIdx];
          let cur = projected[bIdx] - blk.size / 2;
          blk.items.forEach((it, idx) => {
            if (idx > 0) cur += itemGap;
            centers.set(it.id, cur + nodeCross / 2);
            cur += nodeCross;
          });
        }
      }
    }

    const colFlowPos = [];
    let flowCursor = 0;
    columns.forEach((col, cIdx) => {
      if (cIdx > 0) {
        const prev = columns[cIdx - 1];
        const gap = prev.rank === col.rank ? Math.round(rankGap * 0.56) : rankGap;
        flowCursor += nodeFlow + gap;
      }
      colFlowPos.push(flowCursor);
    });

    let minCross = Infinity;
    for (const col of columns) {
      for (const it of col.items) {
        minCross = Math.min(minCross, (centers.get(it.id) || 0) - nodeCross / 2);
      }
    }
    if (!Number.isFinite(minCross)) minCross = 0;

    const positions = new Map();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    columns.forEach((col, cIdx) => {
      const fPos = colFlowPos[cIdx];
      for (const it of col.items) {
        const crossCenter = (centers.get(it.id) || 0) - minCross;
        const x = direction === "LR" ? fPos : crossCenter - nodeW / 2;
        const y = direction === "LR" ? crossCenter - nodeH / 2 : fPos;
        positions.set(it.id, { x, y, w: nodeW, h: nodeH, rank: col.rank });
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + nodeW);
        maxY = Math.max(maxY, y + nodeH);
      }
    });

    // Build contiguous inner group bounding boxes (skip if redundant with single-group lane header)
    const groups = [];
    for (const col of columns) {
      let runStart = 0;
      while (runStart < col.items.length) {
        const first = col.items[runStart];
        const gName =
          !first.external && first.group && first.group !== "top-level" && first.group !== singleGroup
            ? first.group
            : "";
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

    // Normalize lane local origin to (0, 0)
    const shiftX = Number.isFinite(minX) ? -minX : 0;
    const shiftY = Number.isFinite(minY) ? -minY : 0;
    for (const p of positions.values()) {
      p.x += shiftX;
      p.y += shiftY;
    }
    for (const g of groups) {
      g.x += shiftX;
      g.y += shiftY;
    }
    for (const rb of rankBrackets) {
      rb.x += shiftX;
      rb.y += shiftY;
    }

    return {
      positions,
      groups,
      rankBrackets,
      width: Math.max(nodeW, Number.isFinite(maxX) ? maxX + shiftX : nodeW),
      height: Math.max(nodeH, Number.isFinite(maxY) ? maxY + shiftY : nodeH),
    };
  }

  function layoutIsolatedStrip(isolatedNodes, opts) {
    const { nodeW, nodeH, itemGap } = opts;
    const maxCols = Math.max(2, Math.min(6, Math.ceil(Math.sqrt(isolatedNodes.length * 2))));
    const positions = new Map();
    const hGap = Math.max(24, itemGap);
    const vGap = 20;
    let maxX = 0;
    let maxY = 0;
    isolatedNodes.forEach((n, idx) => {
      const col = idx % maxCols;
      const row = Math.floor(idx / maxCols);
      const x = col * (nodeW + hGap);
      const y = row * (nodeH + vGap);
      positions.set(n.id, { x, y, w: nodeW, h: nodeH, rank: 0 });
      maxX = Math.max(maxX, x + nodeW);
      maxY = Math.max(maxY, y + nodeH);
    });
    return {
      positions,
      groups: [],
      rankBrackets: [],
      width: Math.max(nodeW, maxX),
      height: Math.max(nodeH, maxY),
    };
  }

  function computeEdgeRoutes(edges, edgeLaneBounds) {
    return edges.map((_e, idx) => ({
      laneBounds: edgeLaneBounds.get(idx) || null,
    }));
  }

  function layoutLayeredGraph(nodes, edges, opts = {}) {
    const direction = opts.direction || "TB";
    const nodeW = opts.nodeW || 204;
    const nodeH = opts.nodeH || 58;
    const rankGap = opts.rankGap || (direction === "LR" ? 114 : 88);
    const itemGap = opts.itemGap || (direction === "LR" ? 22 : 28);
    const groupExtraGap = 24;
    const maxPerBand = opts.maxPerBand || 12;

    if (nodes.length === 0) {
      return {
        positions: new Map(),
        groups: [],
        lanes: [],
        rankBrackets: [],
        edgeRoutes: [],
        bounds: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
        width: 400,
        height: 300,
        nodeW,
        nodeH,
      };
    }

    const { connected, isolated, allIsolated } = partitionIntoLanes(nodes, edges);
    const showLaneFrames = !allIsolated && (connected.length > 1 || isolated.length > 0);
    const lanePadX = showLaneFrames ? 20 : 0;
    const lanePadTop = showLaneFrames ? 34 : 0;
    const lanePadBottom = showLaneFrames ? 18 : 0;
    const laneGap = 44;

    const nodeToLane = new Map();
    connected.forEach((members, lIdx) => {
      for (const n of members) nodeToLane.set(n.id, lIdx);
    });
    const edgesByLane = connected.map(() => []);
    edges.forEach((edge, idx) => {
      const lIdx = nodeToLane.get(edge.from);
      if (lIdx !== undefined && nodeToLane.get(edge.to) === lIdx) {
        edgesByLane[lIdx].push({ idx, edge });
      }
    });

    const laneResults = connected.map((members, lIdx) => {
      const meta = deriveLaneMeta(members, false);
      const res = layoutSingleLane(members, edgesByLane[lIdx], {
        direction,
        nodeW,
        nodeH,
        rankGap,
        itemGap,
        groupExtraGap,
        maxPerBand,
        singleGroup: showLaneFrames ? meta.singleGroup : "",
      });
      return {
        meta,
        standalone: false,
        res,
        edgeIndices: edgesByLane[lIdx].map((x) => x.idx),
      };
    });

    let standaloneResult = null;
    if (isolated.length > 0) {
      standaloneResult = {
        meta: deriveLaneMeta(isolated, true),
        standalone: true,
        res: layoutIsolatedStrip(isolated, { nodeW, nodeH, itemGap }),
        edgeIndices: [],
      };
    }

    const pad = 56;
    const positions = new Map();
    const edgeLaneBounds = new Map();
    const groups = [];
    const rankBrackets = [];
    const lanes = [];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    function placeSection(section, originX, originY) {
      const { res, meta, standalone, edgeIndices } = section;
      const innerX = originX + lanePadX;
      const innerY = originY + lanePadTop;

      for (const [id, p] of res.positions.entries()) {
        positions.set(id, { ...p, x: p.x + innerX, y: p.y + innerY });
      }
      for (const g of res.groups) {
        groups.push({ ...g, x: g.x + innerX, y: g.y + innerY });
      }
      for (const rb of res.rankBrackets) {
        rankBrackets.push({ ...rb, x: rb.x + innerX, y: rb.y + innerY });
      }

      const outerW = res.width + lanePadX * 2;
      const outerH = res.height + lanePadTop + lanePadBottom;
      const secBounds = {
        minX: originX,
        minY: originY,
        maxX: originX + outerW,
        maxY: originY + outerH,
      };
      for (const eIdx of edgeIndices) {
        edgeLaneBounds.set(eIdx, secBounds);
      }

      if (showLaneFrames) {
        lanes.push({
          key: `lane:${lanes.length}:${meta.label}`,
          label: meta.label,
          standalone,
          memberIds: [...res.positions.keys()],
          x: originX,
          y: originY,
          w: outerW,
          h: outerH,
        });
      }

      minX = Math.min(minX, secBounds.minX);
      minY = Math.min(minY, secBounds.minY);
      maxX = Math.max(maxX, secBounds.maxX);
      maxY = Math.max(maxY, secBounds.maxY);

      return { outerW, outerH };
    }

    if (direction === "TB") {
      const tallestLaneH = Math.max(
        nodeH + lanePadTop + lanePadBottom,
        ...laneResults.map((s) => s.res.height + lanePadTop + lanePadBottom),
      );
      const maxRowWidth = Math.max(2400, Math.round(tallestLaneH * 3.1));
      let cursorX = pad;
      let cursorY = pad;
      let rowMaxH = 0;
      const placedCols = [];

      for (const sec of laneResults) {
        const nextW = sec.res.width + lanePadX * 2;
        if (cursorX > pad && cursorX - pad + nextW > maxRowWidth) {
          cursorX = pad;
          cursorY += rowMaxH + laneGap;
          rowMaxH = 0;
        }
        const { outerW, outerH } = placeSection(sec, cursorX, cursorY);
        placedCols.push({ x: cursorX, y: cursorY, w: outerW, bottomY: cursorY + outerH });
        cursorX += outerW + laneGap;
        rowMaxH = Math.max(rowMaxH, outerH);
      }
      if (standaloneResult) {
        const stW = standaloneResult.res.width + lanePadX * 2;
        const stH = standaloneResult.res.height + lanePadTop + lanePadBottom;
        const bottomRowMaxY = cursorY + rowMaxH;
        const candidate = placedCols
          .filter((c) => c.w >= stW && c.bottomY + laneGap + stH <= bottomRowMaxY + 40)
          .sort((a, b) => a.bottomY - b.bottomY || b.x - a.x)[0];
        if (candidate) {
          placeSection(standaloneResult, candidate.x, candidate.bottomY + laneGap);
        } else {
          placeSection(standaloneResult, pad, bottomRowMaxY + laneGap);
        }
      }
    } else {
      let cursorY = pad;
      for (const sec of laneResults) {
        const { outerH } = placeSection(sec, pad, cursorY);
        cursorY += outerH + laneGap;
      }
      if (standaloneResult) {
        placeSection(standaloneResult, pad, cursorY);
      }
    }

    const bounds = {
      minX: Number.isFinite(minX) ? minX : pad,
      minY: Number.isFinite(minY) ? minY : pad,
      maxX: Math.max(Number.isFinite(maxX) ? maxX : pad + nodeW, pad + nodeW),
      maxY: Math.max(Number.isFinite(maxY) ? maxY : pad + nodeH, pad + nodeH),
    };

    const edgeRoutes = computeEdgeRoutes(edges, edgeLaneBounds);

    return {
      positions,
      groups,
      lanes,
      rankBrackets,
      edgeRoutes,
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

  function routeEdge(src, dst, direction, opts = {}) {
    const channel = opts.channelIndex || 0;
    const bounds = opts.laneBounds || opts.bounds || null;

    if (direction === "TB") {
      const sx = src.x + src.w / 2;
      const sy = src.y + src.h;
      const tx = dst.x + dst.w / 2;
      const ty = dst.y;
      if (ty < sy - 10) {
        const outerX = Math.max(src.x + src.w, dst.x + dst.w, bounds ? bounds.maxX : 0) + 28 + channel * 18;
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
      const topRef = bounds ? Math.min(src.y, dst.y, bounds.minY) : Math.min(src.y, dst.y);
      const archY = topRef - 24 - channel * 18;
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
    const bounds = opts.laneBounds || opts.bounds || null;

    if (direction === "TB") {
      const sy = src.y + src.h;
      const ty = dst.y;
      if (ty < sy - 10) {
        const outerX = Math.max(src.x + src.w, dst.x + dst.w, bounds ? bounds.maxX : 0) + 28 + channel * 18;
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
      const archY = topRef - 24 - channel * 18;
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
