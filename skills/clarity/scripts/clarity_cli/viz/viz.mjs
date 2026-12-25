/**
 * Generates only the repo's graph data file (.clarity/graph.js) for the static
 * viewer inside <skill-dir>/viewer/index.html. Never regenerates HTML/CSS/JS.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVisualizationModel } from "./viz_model.mjs";

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const VIEWER_HTML_PATH = path.join(SKILL_DIR, "viewer", "index.html");

function ensureClarityGitignore(clarityDir, entry) {
  const giPath = path.join(clarityDir, ".gitignore");
  let existing = "";
  if (fs.existsSync(giPath)) {
    existing = fs.readFileSync(giPath, "utf8");
    if (existing.split(/\r?\n/).some((line) => line.trim() === entry)) return;
  }
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  fs.writeFileSync(giPath, `${existing}${prefix}${entry}\n`, "utf8");
}

export function tryOpenInBrowser(targetUrl) {
  const plat = process.platform;
  const cmd = plat === "darwin" ? "open" : plat === "win32" ? "cmd" : "xdg-open";
  const args = plat === "win32" ? ["/c", "start", "", targetUrl] : [targetUrl];
  const proc = spawnSync(cmd, args, { stdio: "ignore" });
  return proc.status === 0;
}

export function runVisualize(cfg, opts = {}) {
  const model = buildVisualizationModel(cfg, opts);
  const defaultOut = path.join(cfg.repoRoot, ".clarity", "graph.js");
  const dataPath = opts.outPath ? path.resolve(cfg.repoRoot, opts.outPath) : defaultOut;

  fs.mkdirSync(path.dirname(dataPath), { recursive: true });
  const isJsonOnly = dataPath.endsWith(".json");
  const content = isJsonOnly
    ? `${JSON.stringify(model)}\n`
    : `window.CLARITY_MODEL = ${JSON.stringify(model)};\n`;
  fs.writeFileSync(dataPath, content, "utf8");

  if (!opts.outPath) {
    ensureClarityGitignore(path.join(cfg.repoRoot, ".clarity"), "graph.js");
  }

  const dataUrl = `file://${encodeURI(dataPath)}`;
  const viewerUrl = `file://${encodeURI(VIEWER_HTML_PATH)}?data=${encodeURIComponent(dataUrl)}`;

  let opened = false;
  if (opts.open) {
    opened = tryOpenInBrowser(viewerUrl);
  }

  return {
    data_path: dataPath,
    viewer_path: VIEWER_HTML_PATH,
    viewer_url: viewerUrl,
    opened,
    bytes: Buffer.byteLength(content, "utf8"),
    meta: model.meta,
  };
}
