#!/usr/bin/env node
/**
 * Standalone zero-dependency local preview server for the Clarity landing site (docs/).
 * Completely separate from the Clarity CLI and architecture viewer.
 *
 * Usage:
 *   node scripts/preview-docs.mjs [--port 4180] [--open] [--no-reload]
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = path.resolve(__dirname, "..", "docs");
const LIVE_RELOAD_PATH = "/__docs_live_reload";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const LIVE_RELOAD_SNIPPET = `
<script>
(function () {
  var es = new EventSource("${LIVE_RELOAD_PATH}");
  es.onmessage = function (ev) { if (ev.data === "reload") location.reload(); };
})();
</script>
`;

function parseArgs(argv) {
  const opts = { port: 4180, open: false, reload: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg === "--open") {
      opts.open = true;
    } else if (arg === "--no-reload") {
      opts.reload = false;
    } else if (arg === "-h" || arg === "--help") {
      console.log("Usage: node scripts/preview-docs.mjs [--port 4180] [--open] [--no-reload]");
      process.exit(0);
    }
  }
  return opts;
}

function tryOpenBrowser(url) {
  const cmd =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    // Non-fatal if browser launcher is unavailable
  }
}

function resolveDocFile(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }

  const normalized = path.posix.normalize(decoded);
  const rel = normalized.replace(/^\/+/, "");
  const candidate = path.resolve(DOCS_DIR, rel);

  if (candidate !== DOCS_DIR && !candidate.startsWith(`${DOCS_DIR}${path.sep}`)) {
    return null;
  }

  if (fs.existsSync(candidate)) {
    const stat = fs.statSync(candidate);
    if (stat.isDirectory()) {
      const indexFile = path.join(candidate, "index.html");
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        return { file: indexFile, redirectDir: !decoded.endsWith("/") };
      }
      return null;
    }
    if (stat.isFile()) {
      return { file: candidate, redirectDir: false };
    }
  }

  return null;
}

function listenWithFallback(server, preferredPort) {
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

function startWatch(onChange) {
  let timer = null;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 80);
  };

  try {
    return fs.watch(DOCS_DIR, { recursive: true }, trigger);
  } catch {
    // Fallback for platforms without recursive fs.watch
    const watchers = [];
    const walk = (dir) => {
      watchers.push(fs.watch(dir, trigger));
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name));
      }
    };
    walk(DOCS_DIR);
    return { close: () => watchers.forEach((w) => w.close()) };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(DOCS_DIR)) {
    console.error(`docs directory not found at ${DOCS_DIR}`);
    process.exit(1);
  }

  const sseClients = new Set();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (opts.reload && req.method === "GET" && reqUrl.pathname === LIVE_RELOAD_PATH) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    const resolved = resolveDocFile(reqUrl.pathname);
    if (!resolved) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    if (resolved.redirectDir) {
      res.writeHead(301, { Location: `${reqUrl.pathname}/${reqUrl.search}` });
      res.end();
      return;
    }

    const ext = path.extname(resolved.file).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    if (opts.reload && ext === ".html") {
      let html = fs.readFileSync(resolved.file, "utf8");
      html = html.includes("</body>")
        ? html.replace("</body>", `${LIVE_RELOAD_SNIPPET}</body>`)
        : `${html}${LIVE_RELOAD_SNIPPET}`;
      res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : html);
      return;
    }

    const buf = fs.readFileSync(resolved.file);
    res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : buf);
  });

  const watcher = opts.reload
    ? startWatch(() => {
        for (const client of sseClients) {
          client.write("data: reload\n\n");
        }
      })
    : null;

  const port = await listenWithFallback(server, opts.port);
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log(`Clarity Docs Preview (live-reload ${opts.reload ? "on" : "off"}):`);
  console.log(`  Landing page:   ${baseUrl}/`);
  console.log(`  Agent install:  ${baseUrl}/install/`);
  console.log(`  Setup prompt:   ${baseUrl}/prompts/agent-setup.md`);
  console.log("Press Ctrl+C to stop.");

  if (opts.open) {
    tryOpenBrowser(`${baseUrl}/`);
  }

  const shutdown = () => {
    if (watcher) watcher.close();
    for (const client of sseClients) client.end();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
