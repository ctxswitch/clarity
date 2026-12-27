/**
 * Persistence layer for .clarity/graph.json (cached incremental 13-language code relationship graph
 * plus hash-pinned signal annotations). Owned by cli-core to preserve the layered CLI DAG.
 */

import fs from "node:fs";
import path from "node:path";
import { normalizeRelPath, writeJsonAtomic } from "./config.mjs";

export const GRAPH_SCHEMA = 3;

export function graphPath(cfg) {
  return path.join(cfg.repoRoot, ".clarity", "graph.json");
}

export function loadGraph(cfg) {
  const gp = graphPath(cfg);
  if (!fs.existsSync(gp) || !fs.statSync(gp).isFile()) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(gp, "utf8"));
    if (!raw || raw.schema !== GRAPH_SCHEMA || typeof raw.files !== "object") return null;
    if (!raw.annotations || typeof raw.annotations !== "object") raw.annotations = {};
    return raw;
  } catch {
    return null;
  }
}

export function saveGraph(cfg, graph) {
  const gp = graphPath(cfg);
  writeJsonAtomic(gp, {
    schema: GRAPH_SCHEMA,
    updated_at: new Date().toISOString(),
    annotations: {},
    ...graph,
  });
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
  if (!graph) throw new Error("No .clarity/graph.json found. Run `clarity check --all --graph --save-graph` first.");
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
  graph.annotations = { ...(graph.annotations || {}), [key]: entry };
  saveGraph(cfg, graph);
  return { key, ...entry, stale: false };
}
