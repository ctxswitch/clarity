/**
 * Deterministic evidence-anchored pillar scoring and verdict calculation.
 */

export const PILLARS = [
  "ownership",
  "over-engineering",
  "duplication",
  "simplicity",
  "maintainability",
];

function scoreForCounts({ P0, P1, P2 }) {
  if (P0 >= 2) return 0;
  if (P0 === 1 || P1 >= 3) return 1;
  if (P1 >= 1) return 2;
  if (P2 >= 1) return 3;
  return 4;
}

export function computeScore(findings, { mode = "critique" } = {}) {
  const counts = {};
  for (const pillar of PILLARS) {
    counts[pillar] = { P0: 0, P1: 0, P2: 0 };
  }

  let totalP0 = 0;
  let totalP1 = 0;
  let totalP2 = 0;

  for (const f of findings || []) {
    if (f.status && f.status !== "open") continue;
    const cat = String(f.category || "maintainability").toLowerCase();
    const sev = String(f.severity || "P2").toUpperCase();
    const bucket = counts[cat] || counts.maintainability;
    if (sev === "P0") {
      bucket.P0 += 1;
      totalP0 += 1;
    } else if (sev === "P1") {
      bucket.P1 += 1;
      totalP1 += 1;
    } else {
      bucket.P2 += 1;
      totalP2 += 1;
    }
  }

  const pillars = {};
  let total = 0;
  for (const pillar of PILLARS) {
    const score = scoreForCounts(counts[pillar]);
    pillars[pillar] = { score, max: 4, counts: counts[pillar] };
    total += score;
  }

  let verdict = "clean";
  if (totalP0 > 0) {
    verdict = "boundary-broken";
  } else if (totalP1 > 0) {
    verdict = mode === "review" ? "needs-fixes" : "needs-simplification";
  }

  return {
    verdict,
    total,
    max: PILLARS.length * 4,
    totals_by_severity: { P0: totalP0, P1: totalP1, P2: totalP2 },
    pillars,
  };
}
