/**
 * Persistence layer for `.clarity/graph.json` (gitignored compact incremental 13-language parse cache)
 * and `.clarity/annotations.json` (committed, sorted, hash-pinned benign signal annotations).
 * Owned by cli-core to preserve the layered CLI DAG.
 */

import fs from "node:fs";
import path from "node:path";
import { normalizeRelPath, writeJsonAtomic } from "./config.mjs";

export const GRAPH_SCHEMA = 4;
export const ANNOTATIONS_SCHEMA = 1;

export function graphPath(cfg) {
  return path.join(cfg.repoRoot, ".clarity", "graph.json");
}

export function annotationsPath(cfg) {
  return path.join(cfg.repoRoot, ".clarity", "annotations.json");
}

function ensureLocalGitignore(dirPath, entry) {
  fs.mkdirSync(dirPath, { recursive: true });
  const giPath = path.join(dirPath, ".gitignore");
  let existing = "";
  if (fs.existsSync(giPath)) {
    existing = fs.readFileSync(giPath, "utf8");
    if (existing.split(/\r?\n/).some((line) => line.trim() === entry)) return;
  }
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  fs.writeFileSync(giPath, `${existing}${prefix}${entry}\n`, "utf8");
}

function readLegacyGraphAnnotations(cfg) {
  const gp = graphPath(cfg);
  if (!fs.existsSync(gp) || !fs.statSync(gp).isFile()) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(gp, "utf8"));
    return raw?.annotations && typeof raw.annotations === "object" ? raw.annotations : {};
  } catch {
    return {};
  }
}

export function loadAnnotations(cfg) {
  const legacy = readLegacyGraphAnnotations(cfg);
  const ap = annotationsPath(cfg);
  let current = {};
  if (fs.existsSync(ap) && fs.statSync(ap).isFile()) {
    try {
      const raw = JSON.parse(fs.readFileSync(ap, "utf8"));
      if (raw && typeof raw === "object") {
        current = raw.annotations && typeof raw.annotations === "object" ? raw.annotations : {};
      }
    } catch {
      current = {};
    }
  }
  return { ...legacy, ...current };
}

export function saveAnnotations(cfg, annotations) {
  const ap = annotationsPath(cfg);
  const sorted = {};
  for (const key of Object.keys(annotations || {}).sort()) {
    sorted[key] = annotations[key];
  }
  writeJsonAtomic(ap, {
    schema: ANNOTATIONS_SCHEMA,
    annotations: sorted,
  });
  return ap;
}

export function loadGraph(cfg) {
  const annotations = loadAnnotations(cfg);
  const hasAnnotations = Object.keys(annotations).length > 0;
  const gp = graphPath(cfg);
  if (!fs.existsSync(gp) || !fs.statSync(gp).isFile()) {
    return hasAnnotations ? { schema: GRAPH_SCHEMA, files: {}, annotations, stale_schema: true } : null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(gp, "utf8"));
    if (!raw || typeof raw !== "object") {
      return hasAnnotations ? { schema: GRAPH_SCHEMA, files: {}, annotations, stale_schema: true } : null;
    }
    if (raw.schema !== GRAPH_SCHEMA || typeof raw.files !== "object") {
      // Schema changed: invalidate cached parsed files so they rebuild cleanly,
      // while preserving committed hash-pinned annotations across upgrades.
      return { schema: GRAPH_SCHEMA, files: {}, annotations, stale_schema: true };
    }
    return { ...raw, annotations };
  } catch {
    return hasAnnotations ? { schema: GRAPH_SCHEMA, files: {}, annotations, stale_schema: true } : null;
  }
}

export function saveGraph(cfg, graph) {
  const gp = graphPath(cfg);
  const { annotations, stale_schema: _stale, ...cachePayload } = graph || {};
  writeJsonAtomic(
    gp,
    {
      schema: GRAPH_SCHEMA,
      updated_at: new Date().toISOString(),
      ...cachePayload,
    },
    { compact: true },
  );
  ensureLocalGitignore(path.dirname(gp), "graph.json");

  // Seamlessly migrate legacy annotations embedded in graph.json into annotations.json
  if (annotations && typeof annotations === "object" && Object.keys(annotations).length > 0) {
    const ap = annotationsPath(cfg);
    if (!fs.existsSync(ap)) {
      saveAnnotations(cfg, annotations);
    }
  }
  return gp;
}

export function isAnnotationFresh(annotation, graphFiles) {
  if (!annotation || !annotation.files || typeof annotation.files !== "object") return false;
  const entries = Object.entries(annotation.files);
  if (entries.length === 0) return false;
  for (const [rel, expectedHash] of entries) {
    if (!graphFiles?.[rel] || graphFiles[rel].hash !== expectedHash) return false;
  }
  return true;
}

export function annotateSignal(cfg, { key, files = [], verdict = "benign", note = "" }) {
  if (!key || typeof key !== "string") throw new Error("Signal key is required");
  const graph = loadGraph(cfg);
  if (!graph || graph.stale_schema) {
    throw new Error("No current .clarity/graph.json found. Run `clarity check --all --graph --save-graph` first.");
  }
  const normalizedFiles = [...new Set(files.map((f) => normalizeRelPath(f)).filter(Boolean))];
  if (normalizedFiles.length === 0) {
    const parts = key.split(":");
    if (parts.length >= 2 && graph.files[parts[1]]) normalizedFiles.push(parts[1]);
  }
  if (normalizedFiles.length === 0) {
    throw new Error(`Could not infer file from signal key "${key}"; pass files explicitly`);
  }
  const fileHashes = {};
  for (const rel of normalizedFiles) {
    if (!graph.files[rel]) throw new Error(`File "${rel}" is not indexed in .clarity/graph.json`);
    fileHashes[rel] = graph.files[rel].hash;
  }
  const cleanVerdict = verdict === "expected" ? "expected" : "benign";
  const entry = {
    verdict: cleanVerdict,
    note: String(note || "").trim(),
    files: fileHashes,
    updated_at: new Date().toISOString(),
  };
  const nextAnnotations = { ...(graph.annotations || {}), [key]: entry };
  saveAnnotations(cfg, nextAnnotations);
  return { key, ...entry, stale: false };
}
