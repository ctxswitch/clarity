/**
 * Deterministic 1-4 median rating calculation from P0-P3 findings.
 *
 * Scale (4 = best, 1 = worst):
 *   P0 -> 1 (critical boundary break, cycle, or data-integrity/correctness bug)
 *   P1 -> 2 (material structural or code-health defect)
 *   P2 -> 3 (minor cleanup or local polish)
 *   P3 -> 4 (informational note; 0 findings also rates 4)
 */

export const STRUCTURE_CATEGORIES = ["ownership", "modularity"];
export const HEALTH_CATEGORIES = ["correctness", "duplication", "simplicity", "maintainability"];
export const ALL_CATEGORIES = [...STRUCTURE_CATEGORIES, ...HEALTH_CATEGORIES];

export const SEVERITY_RATING = {
  P0: 1,
  P1: 2,
  P2: 3,
  P3: 4,
};

const LEGACY_CATEGORY_MAP = {
  "over-engineering": "simplicity",
};

export function normalizeCategory(raw) {
  const key = String(raw || "maintainability").toLowerCase();
  return LEGACY_CATEGORY_MAP[key] || key;
}

export function categoriesForMode(mode) {
  const m = String(mode || "review").toLowerCase();
  if (m === "dissect") return STRUCTURE_CATEGORIES;
  if (m === "audit") return HEALTH_CATEGORIES;
  return ALL_CATEGORIES;
}

export function medianRating(severities) {
  if (!severities || severities.length === 0) return 4;
  const values = severities
    .map((s) => SEVERITY_RATING[String(s || "P2").toUpperCase()] ?? 3)
    .sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[mid];
  return Math.floor((values[mid - 1] + values[mid]) / 2);
}

export function computeScore(findings, { mode = "review" } = {}) {
  const normalizedMode = String(mode || "review").toLowerCase();
  const activeCategories = categoriesForMode(normalizedMode);
  const activeSet = new Set(activeCategories);

  const countsByCategory = {};
  const severitiesByCategory = {};
  for (const cat of activeCategories) {
    countsByCategory[cat] = { P0: 0, P1: 0, P2: 0, P3: 0 };
    severitiesByCategory[cat] = [];
  }

  const totalsBySeverity = { P0: 0, P1: 0, P2: 0, P3: 0 };
  const allActiveSeverities = [];

  for (const f of findings || []) {
    if (f.status && f.status !== "open") continue;
    const cat = normalizeCategory(f.category);
    if (!activeSet.has(cat)) continue;

    const rawSev = String(f.severity || "P2").toUpperCase();
    const sev = rawSev in SEVERITY_RATING ? rawSev : "P2";

    countsByCategory[cat][sev] += 1;
    severitiesByCategory[cat].push(sev);
    totalsBySeverity[sev] += 1;
    allActiveSeverities.push(sev);
  }

  const categories = {};
  for (const cat of activeCategories) {
    categories[cat] = {
      rating: medianRating(severitiesByCategory[cat]),
      max: 4,
      counts: countsByCategory[cat],
    };
  }

  return {
    mode: normalizedMode,
    rating: medianRating(allActiveSeverities),
    max: 4,
    totals_by_severity: totalsBySeverity,
    categories,
  };
}
