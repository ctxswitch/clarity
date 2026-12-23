/**
 * Zero-dependency loopback HTTP server for the static Clarity Viewer (<skill-dir>/viewer/).
 * Serves static viewer assets directly from the skill directory, /api/graph JSON in-memory,
 * POST /api/refresh for live re-scans, and strictly-scoped /api/source snippets.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { loadBoundaries } from "./config.mjs";
import { VIEWER_HTML_PATH, tryOpenInBrowser } from "./viz.mjs";
import { buildVisualizationModel } from "./viz_model.mjs";

const VIEWER_DIR = path.dirname(VIEWER_HTML_PATH);
const STATIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/layout.js", { file: "layout.js", type: "application/javascript; charset=utf-8" }],
  ["/inspector.js", { file: "inspector.js", type: "application/javascript; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "application/javascript; charset=utf-8" }],
]);

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readSourceSnippet(repoRoot, allowedFiles, relPath, startLine, endLine) {
  if (!relPath || !allowedFiles.has(relPath)) return null;
  const rootAbs = path.resolve(repoRoot);
  const abs = path.resolve(rootAbs, relPath);
  if (!abs.startsWith(`${rootAbs}${path.sep}`)) return null;
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;

  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
  const s = Math.max(1, Number(startLine) || 1);
  const maxEnd = Math.min(lines.length, s + 119);
  const e = Math.min(maxEnd, Math.max(s, Number(endLine) || maxEnd));
  const slice = lines.slice(s - 1, e);
  return { file: relPath, start: s, end: e, truncated: Number(endLine) > maxEnd, lines: slice };
}

export function createVisualizeServer(cfg, opts = {}) {
  let currentCfg = cfg;
  let model = buildVisualizationModel(currentCfg, opts);
  let allowedFiles = new Set(model.files.map((f) => f.path));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (req.method === "GET" && STATIC_FILES.has(pathname)) {
      const entry = STATIC_FILES.get(pathname);
      const abs = path.join(VIEWER_DIR, entry.file);
      res.writeHead(200, { "Content-Type": entry.type, "Cache-Control": "no-store" });
      res.end(fs.readFileSync(abs));
      return;
    }

    if (req.method === "GET" && pathname === "/api/graph") {
      sendJson(res, 200, model);
      return;
    }

    if (req.method === "POST" && pathname === "/api/refresh") {
      try {
        currentCfg = loadBoundaries(currentCfg.repoRoot, opts.configPath || null);
        model = buildVisualizationModel(currentCfg, opts);
        allowedFiles = new Set(model.files.map((f) => f.path));
        sendJson(res, 200, model);
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/source") {
      const snippet = readSourceSnippet(
        currentCfg.repoRoot,
        allowedFiles,
        url.searchParams.get("file"),
        url.searchParams.get("start"),
        url.searchParams.get("end"),
      );
      if (!snippet) {
        sendJson(res, 404, { error: "Source file not in visualization scope" });
        return;
      }
      sendJson(res, 200, snippet);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  return { server, getModel: () => model };
}

export function listenVisualizeServer(server, preferredPort = 4173) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === "EADDRINUSE" && preferredPort !== 0) {
        server.removeListener("error", onError);
        server.listen(0, "127.0.0.1", () => resolve(server.address().port));
      } else {
        reject(err);
      }
    };
    server.once("error", onError);
    server.listen(preferredPort, "127.0.0.1", () => {
      server.removeListener("error", onError);
      resolve(server.address().port);
    });
  });
}

export async function startVisualizeServer(cfg, opts = {}) {
  const { server, getModel } = createVisualizeServer(cfg, opts);
  const preferredPort = opts.port !== undefined ? Number(opts.port) : 4173;
  const port = await listenVisualizeServer(server, preferredPort);
  const url = `http://127.0.0.1:${port}/`;
  const m = getModel().meta;

  process.stderr.write(
    `[clarity] visualize: ${m.components_count} components, ${m.files_count} files, ` +
      `${m.symbols_count} symbols, ${m.call_edges_count} call edges\n`,
  );
  console.log(`Clarity Viewer: ${url}`);
  console.log(
    `Summary: ${m.components_count} components · ${m.files_count} files · ${m.symbols_count} symbols · ` +
      `${m.call_edges_count} call edges · ${m.violations_count} P0 violations · ${m.cycles_count} cycles`,
  );
  console.log("Press Ctrl+C to stop.");

  if (opts.open) {
    tryOpenInBrowser(url);
  }

  return new Promise((resolve) => {
    const shutdown = () => {
      server.close(() => resolve(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}
