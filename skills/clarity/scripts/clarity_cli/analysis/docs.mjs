/**
 * Deterministic documentation & context drift detector.
 * Scans README.md, AGENTS.md, CLAUDE.md, CONTRIBUTING.md, and docs/**\/*.md
 * for broken local markdown links and broken backticked repo paths.
 */

import fs from "node:fs";
import path from "node:path";
import { normalizeRelPath } from "../core/config.mjs";

const ROOT_DOC_NAMES = ["README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "ARCHITECTURE.md"];
const PACKAGE_DOC_NAMES = new Set(["README.md", "AGENTS.md", "CLAUDE.md"]);
const FILE_EXT_RE = /\.[a-z0-9]{1,8}$/i;

function collectDocFiles(cfg) {
  const found = new Set();
  for (const name of ROOT_DOC_NAMES) {
    const abs = path.join(cfg.repoRoot, name);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile() && !cfg.isIgnored(name)) {
      found.add(name);
    }
  }

  function walk(dir, depth, insideDocs) {
    if (!insideDocs && depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = normalizeRelPath(path.relative(cfg.repoRoot, abs));
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "target") continue;
        if (!cfg.isIgnored(`${rel}/`)) {
          walk(abs, depth + 1, insideDocs || (depth === 0 && entry.name === "docs"));
        }
      } else if (entry.isFile() && !cfg.isIgnored(rel)) {
        if (insideDocs && entry.name.toLowerCase().endsWith(".md")) {
          found.add(rel);
        } else if (depth > 0 && PACKAGE_DOC_NAMES.has(entry.name)) {
          found.add(rel);
        }
      }
    }
  }
  walk(cfg.repoRoot, 0, false);

  return [...found].sort();
}

function repoTopLevelDirs(repoRoot) {
  const dirs = new Set();
  try {
    for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) dirs.add(entry.name);
    }
  } catch {
    // ignore
  }
  return dirs;
}

function cleanPathToken(raw) {
  let token = String(raw || "").trim();
  if (!token) return null;
  if (/^(?:https?:|mailto:|file:|data:|#)/i.test(token)) return null;
  if (/[<>{}*?$]|^\.\.\.|\/\.{3}/.test(token)) return null;
  token = token.split("#")[0].split("?")[0];
  token = token.replace(/:\d+(?:-\d+)?$/, "");
  token = token.replace(/\/+$/, "");
  if (!token || token === "." || token === "..") return null;
  return token;
}

function resolveDocTarget(repoRoot, docRel, target) {
  if (target.startsWith("/")) {
    return path.join(repoRoot, target.slice(1));
  }
  const relToDoc = path.resolve(repoRoot, path.posix.dirname(docRel), target);
  if (fs.existsSync(relToDoc)) return relToDoc;
  return path.resolve(repoRoot, target);
}

export function detectDocDrift(cfg, { maxFindings = 100 } = {}) {
  const docFiles = collectDocFiles(cfg);
  const topDirs = repoTopLevelDirs(cfg.repoRoot);
  const broken = [];
  const seen = new Set();

  for (const docRel of docFiles) {
    const abs = path.join(cfg.repoRoot, docRel);
    let text;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }

    const lines = text.split(/\r?\n/);
    let inFence = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;

      // 1. Local Markdown links: [label](target)
      const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
      let lm;
      while ((lm = linkRe.exec(line)) !== null) {
        const cleaned = cleanPathToken(lm[1]);
        if (!cleaned) continue;
        const resolved = resolveDocTarget(cfg.repoRoot, docRel, cleaned);
        if (!fs.existsSync(resolved)) {
          const key = `${docRel}:${i + 1}:${cleaned}`;
          if (!seen.has(key) && broken.length < maxFindings) {
            seen.add(key);
            broken.push({ doc: docRel, line: i + 1, ref: cleaned, kind: "broken_link" });
          }
        }
      }

      // 2. Backticked repo-relative file paths (anchored to a real top-level dir & ending in a file extension)
      const tickRe = /`([^`\n]+)`/g;
      let tm;
      while ((tm = tickRe.exec(line)) !== null) {
        const raw = tm[1].trim();
        if (/\s/.test(raw) || !raw.includes("/")) continue;
        const cleaned = cleanPathToken(raw);
        if (!cleaned || !FILE_EXT_RE.test(cleaned)) continue;
        const norm = normalizeRelPath(cleaned);
        const firstSeg = norm.split("/")[0];
        if (!topDirs.has(firstSeg)) continue;
        if (cfg.isIgnored(norm)) continue;
        const absTarget = path.join(cfg.repoRoot, norm);
        if (!fs.existsSync(absTarget)) {
          const key = `${docRel}:${i + 1}:${norm}`;
          if (!seen.has(key) && broken.length < maxFindings) {
            seen.add(key);
            broken.push({ doc: docRel, line: i + 1, ref: norm, kind: "broken_path" });
          }
        }
      }
    }
  }

  return {
    docs_scanned: docFiles.length,
    doc_files: docFiles,
    broken_references: broken,
  };
}
