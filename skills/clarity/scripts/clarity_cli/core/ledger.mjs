/**
 * Persistent findings ledger (.clarity/ledger.json) and structural JSON waiver recording.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { normalizeRelPath, updateBoundariesConfig, writeJsonAtomic } from "./config.mjs";

const VALID_SEVERITIES = new Set(["P0", "P1", "P2", "P3"]);
const VALID_STATUSES = new Set(["open", "fixed", "waived", "wontfix"]);
const VALID_CATEGORIES = new Set([
  "ownership",
  "modularity",
  "correctness",
  "duplication",
  "simplicity",
  "maintainability",
]);
const LEGACY_CATEGORY_ALIASES = {
  "over-engineering": "simplicity",
};

function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function ledgerPath(repoRoot) {
  return path.join(repoRoot, ".clarity", "ledger.json");
}

function emptyLedger() {
  return { schema: 1, next_id: 1, findings: [] };
}

export function loadLedger(repoRoot) {
  const file = ledgerPath(repoRoot);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return emptyLedger();
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    schema: Number(data.schema ?? 1),
    next_id: Number(data.next_id ?? 1),
    findings: Array.isArray(data.findings) ? data.findings : [],
  };
}

export function saveLedger(repoRoot, data) {
  data.findings.sort((a, b) =>
    String(a.id || "").localeCompare(String(b.id || ""), undefined, { numeric: true }),
  );
  const file = ledgerPath(repoRoot);
  writeJsonAtomic(file, data);
  return file;
}

export function initLedger(repoRoot) {
  const file = ledgerPath(repoRoot);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) {
    return { path: file, created: false };
  }
  saveLedger(repoRoot, emptyLedger());
  return { path: file, created: true };
}

export function stripLineRef(fileRef) {
  const norm = normalizeRelPath(fileRef);
  const idx = norm.lastIndexOf(":");
  if (idx !== -1) {
    const tail = norm.slice(idx + 1);
    if (/^\d+(?:-\d+)?$/.test(tail)) return norm.slice(0, idx);
  }
  return norm;
}

export function fileFingerprint(repoRoot, fileRef) {
  const rel = stripLineRef(fileRef);
  const abs = path.join(repoRoot, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return "missing";
  const hash = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex").slice(0, 16);
  return `sha256:${hash}`;
}

export function computeFingerprints(repoRoot, fileRefs) {
  const keys = [...new Set(fileRefs.map(stripLineRef))].sort();
  const fps = {};
  for (const rel of keys) fps[rel] = fileFingerprint(repoRoot, rel);
  return fps;
}

export function isFindingStale(repoRoot, finding) {
  if (finding.status !== "open") return false;
  const stored = finding.fingerprints || {};
  const entries = Object.entries(stored);
  if (entries.length === 0) return false;
  return entries.some(([rel, oldFp]) => fileFingerprint(repoRoot, rel) !== oldFp);
}

export function addFindings(repoRoot, items) {
  const ledger = loadLedger(repoRoot);
  const now = utcNowIso();
  const results = [];

  for (const item of items) {
    const severity = String(item.severity || "P1").toUpperCase();
    if (!VALID_SEVERITIES.has(severity)) {
      throw new Error(`Invalid severity '${severity}'; expected one of P0, P1, P2, P3`);
    }
    const rawCategory = String(item.category || "maintainability").toLowerCase();
    const category = LEGACY_CATEGORY_ALIASES[rawCategory] || rawCategory;
    if (!VALID_CATEGORIES.has(category)) {
      throw new Error(`Invalid category '${rawCategory}'`);
    }
    const title = String(item.title || "").trim();
    if (!title) throw new Error("Finding requires a non-empty 'title'");

    const component = String(item.component || "unowned").trim() || "unowned";
    const files = (item.files || []).map((f) => normalizeRelPath(String(f))).filter(Boolean);
    const fps = computeFingerprints(repoRoot, files);

    const existing = ledger.findings.find(
      (f) =>
        f.status === "open" &&
        f.component === component &&
        String(f.title || "").toLowerCase() === title.toLowerCase(),
    );

    if (existing) {
      existing.severity = severity;
      existing.files = files.length > 0 ? files : existing.files;
      existing.rule = String(item.rule ?? existing.rule ?? "");
      existing.why = String(item.why ?? existing.why ?? "");
      existing.fix = String(item.fix ?? existing.fix ?? "");
      existing.behavior_risk = String(item.behavior_risk ?? existing.behavior_risk ?? "");
      existing.fingerprints = fps;
      existing.updated_at = now;
      results.push({ id: existing.id, action: "updated" });
      continue;
    }

    const fid = `C${ledger.next_id}`;
    ledger.next_id += 1;
    ledger.findings.push({
      id: fid,
      status: "open",
      severity,
      category,
      component,
      rule: String(item.rule || ""),
      files,
      title,
      why: String(item.why || ""),
      fix: String(item.fix || ""),
      behavior_risk: String(item.behavior_risk || ""),
      fingerprints: fps,
      created_at: now,
      updated_at: now,
      notes: [],
    });
    results.push({ id: fid, action: "created" });
  }

  saveLedger(repoRoot, ledger);
  return results;
}

export function updateFinding(repoRoot, findingId, { status, note = "" }) {
  if (!VALID_STATUSES.has(status)) {
    throw new Error(`Invalid status '${status}'; expected one of open, fixed, waived, wontfix`);
  }
  const ledger = loadLedger(repoRoot);
  const target = ledger.findings.find((f) => f.id === findingId);
  if (!target) throw new Error(`Finding '${findingId}' not found in ledger`);

  const now = utcNowIso();
  target.status = status;
  target.updated_at = now;
  if (status === "open") {
    target.fingerprints = computeFingerprints(repoRoot, target.files || []);
  }
  if (note) {
    target.notes = target.notes || [];
    target.notes.push({ at: now, text: note });
  }
  saveLedger(repoRoot, ledger);
  return target;
}

export function listFindings(repoRoot, { status = "open", component = null, file = null } = {}) {
  const ledger = loadLedger(repoRoot);
  const normFile = file ? stripLineRef(file) : null;
  const out = [];

  for (const f of ledger.findings) {
    if (status !== "all" && f.status !== status) continue;
    if (component && f.component !== component) continue;
    if (normFile) {
      const baseSet = new Set((f.files || []).map(stripLineRef));
      if (!baseSet.has(normFile)) continue;
    }
    out.push({ ...f, stale: isFindingStale(repoRoot, f) });
  }
  return out;
}

export function summarizeOpen(repoRoot) {
  const openItems = listFindings(repoRoot, { status: "open" });
  const bySeverity = { P0: 0, P1: 0, P2: 0, P3: 0 };
  let stale = 0;
  for (const f of openItems) {
    if (f.severity in bySeverity) bySeverity[f.severity] += 1;
    if (f.stale) stale += 1;
  }
  return { total: openItems.length, by_severity: bySeverity, stale };
}

export function appendWaiver(cfg, { rule, target, reason, match = "", revisit = "", findingId = null }) {
  if (!cfg.exists) {
    throw new Error(`Cannot record waiver: ${cfg.configPath} does not exist. Run init first.`);
  }
  if (!String(reason || "").trim()) {
    throw new Error("Waiver requires a non-empty --reason");
  }

  const { result: entry } = updateBoundariesConfig(cfg, (raw) => {
    raw.waivers = Array.isArray(raw.waivers) ? raw.waivers : [];

    let nextNum = 1;
    for (const w of raw.waivers) {
      const m = String(w.id || "").match(/^W-?(\d+)$/);
      if (m) nextNum = Math.max(nextNum, Number(m[1]) + 1);
    }
    const waiverId = `W${nextNum}`;
    const nextEntry = {
      id: waiverId,
      rule: String(rule),
      target: normalizeRelPath(target),
      reason: String(reason).trim(),
    };
    if (match) nextEntry.match = String(match);
    if (revisit) nextEntry.revisit = String(revisit).trim();

    raw.waivers.push(nextEntry);
    return nextEntry;
  });
  const waiverId = entry.id;

  let updatedFinding = null;
  if (findingId) {
    updatedFinding = updateFinding(cfg.repoRoot, findingId, {
      status: "waived",
      note: `Waived as ${waiverId}: ${entry.reason}`,
    });
  }

  return {
    waiver_id: waiverId,
    rule: entry.rule,
    target: entry.target,
    finding_updated: updatedFinding ? updatedFinding.id : null,
  };
}
