/**
 * Deterministic 13-language dead-code signal detector (unreferenced internal files and
 * zero-caller exported symbols). Emits directional signals for LLM verification — never verdicts.
 */

import fs from "node:fs";
import path from "node:path";
import { normalizeRelPath } from "../core/config.mjs";
import { relativeCandidates } from "./files.mjs";
import { extractFileSymbols } from "./symbols.mjs";
import { COMMON_NAMES } from "./symbols_lang.mjs";

const ENTRY_BASENAMES = new Set([
  "main.rs",
  "lib.rs",
  "mod.rs",
  "build.rs",
  "index.ts",
  "index.tsx",
  "index.mts",
  "index.cts",
  "index.js",
  "index.jsx",
  "index.mjs",
  "index.cjs",
  "main.ts",
  "main.tsx",
  "main.js",
  "main.jsx",
  "main.mjs",
  "main.py",
  "__init__.py",
  "__main__.py",
  "main.go",
  "main.zig",
  "build.zig",
  "Package.swift",
  "Program.cs",
]);

const SKIP_EXPORT_NAMES = new Set([
  "main",
  "default",
  "init",
  "new",
  "setup",
  "teardown",
  "handler",
  "render",
  "fmt",
  "from",
  "into",
  "drop",
  "constructor",
  "dispose",
  "close",
  "equals",
  "hashCode",
  "compareTo",
  "toString",
  "valueOf",
  "serialize",
  "deserialize",
]);

// Languages where sibling files in the same package/module share scope without explicit file imports
const PACKAGE_SIBLING_LANGS = new Set(["go", "swift", "java", "kotlin", "csharp", "c", "cpp"]);

function isImplicitEntryFile(relPath) {
  const norm = normalizeRelPath(relPath);
  const base = path.posix.basename(norm);
  if (ENTRY_BASENAMES.has(base)) return true;
  if (base.endsWith(".d.ts")) return true;
  if (/(?:^|\/)(?:bin|cmd|pages|routes|scripts|docs)\//.test(norm)) return true;
  if (/\.(?:config|setup)\.[a-z]+$/i.test(base)) return true;
  return false;
}

function collectHtmlScriptRefs(repoRoot) {
  const refs = new Set();
  const rootHtml = path.join(repoRoot, "index.html");
  const scanRoots = [
    path.join(repoRoot, "public"),
    path.join(repoRoot, "docs"),
    path.join(repoRoot, "static"),
    path.join(repoRoot, "web"),
    path.join(repoRoot, "src"),
    path.join(repoRoot, "app"),
  ];

  function scanHtmlFile(abs) {
    try {
      const html = fs.readFileSync(abs, "utf8");
      const re = /<script\b[^>]*\bsrc=["']([^"'?#]+)/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        const src = m[1];
        if (/^(?:https?:|\/\/)/i.test(src)) continue;
        const target = src.startsWith("/")
          ? path.join(repoRoot, src.slice(1))
          : path.resolve(path.dirname(abs), src);
        refs.add(normalizeRelPath(path.relative(repoRoot, target)));
      }
    } catch {
      // ignore unreadable html
    }
  }

  function walk(dir, depth) {
    if (depth > 4 || !fs.existsSync(dir)) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "target") continue;
        walk(abs, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".html")) {
        scanHtmlFile(abs);
      }
    }
  }

  if (fs.existsSync(rootHtml)) scanHtmlFile(rootHtml);
  for (const r of scanRoots) walk(r, 0);
  return refs;
}

export function detectDeadCode(cfg, analyses, { maxUnusedExports = Infinity } = {}) {
  const allFileSet = new Set(analyses.map((a) => a.relPath));
  const inboundCount = new Map();
  for (const a of analyses) inboundCount.set(a.relPath, 0);

  const htmlRefs = collectHtmlScriptRefs(cfg.repoRoot);
  for (const ref of htmlRefs) {
    if (inboundCount.has(ref)) inboundCount.set(ref, inboundCount.get(ref) + 1);
  }

  for (const a of analyses) {
    for (const imp of a.imports || []) {
      if (!imp.resolvedPath) continue;
      for (const cand of relativeCandidates(imp.resolvedPath)) {
        if (allFileSet.has(cand) && cand !== a.relPath) {
          inboundCount.set(cand, (inboundCount.get(cand) || 0) + 1);
          break;
        }
      }
    }
  }

  const unreferencedFiles = [];
  for (const a of analyses) {
    if (a.isTestFile || a.language === "cargo") continue;
    if (PACKAGE_SIBLING_LANGS.has(a.language)) continue;
    if (cfg.isEntrypoint(a.relPath) || isImplicitEntryFile(a.relPath)) continue;
    if ((inboundCount.get(a.relPath) || 0) === 0) {
      const comp = cfg.ownerFor(a.relPath);
      unreferencedFiles.push({
        signal_key: `dead_file:${a.relPath}`,
        file: a.relPath,
        component: comp ? comp.name : "unowned",
        non_test_loc: a.nonTestLoc,
      });
    }
  }

  const fileTexts = new Map();
  for (const a of analyses) {
    if (a.language === "cargo") continue;
    try {
      fileTexts.set(a.relPath, fs.readFileSync(path.join(cfg.repoRoot, a.relPath), "utf8"));
    } catch {
      // ignore unreadable file
    }
  }

  const unreferencedSet = new Set(unreferencedFiles.map((u) => u.file));
  const unusedExports = [];
  for (const a of analyses) {
    if (unusedExports.length >= maxUnusedExports) break;
    if (a.isTestFile || a.language === "cargo") continue;
    if (unreferencedSet.has(a.relPath)) continue;
    if (cfg.isEntrypoint(a.relPath) || isImplicitEntryFile(a.relPath)) continue;
    if (a.nonTestLoc === 0) continue;

    const syms = extractFileSymbols(cfg.repoRoot, a.relPath, a.language);
    for (const sym of syms) {
      if (unusedExports.length >= maxUnusedExports) break;
      if (sym.kind !== "fn" && sym.kind !== "component" && sym.kind !== "method") continue;
      if (!sym.vis || !sym.vis.startsWith("pub")) continue;
      // Skip trait/impl methods in Rust/Go/TS unless standalone fn/component to avoid interface-impl noise
      if (sym.kind === "method" && !["java", "kotlin", "csharp", "php", "ruby", "swift"].includes(a.language)) {
        continue;
      }
      if (!sym.name || sym.name.length < 3) continue;
      if (sym.name.startsWith("__") || SKIP_EXPORT_NAMES.has(sym.name) || COMMON_NAMES.has(sym.name)) {
        continue;
      }

      const wordRe = new RegExp(`\\b${sym.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
      const ownText = fileTexts.get(a.relPath) || "";
      const ownMatches = ownText.match(wordRe);
      if (ownMatches && ownMatches.length >= 2) continue;
      let referencedElsewhere = false;
      for (const [otherPath, otherText] of fileTexts.entries()) {
        if (otherPath === a.relPath) continue;
        wordRe.lastIndex = 0;
        if (wordRe.test(otherText)) {
          referencedElsewhere = true;
          break;
        }
      }
      if (!referencedElsewhere) {
        const comp = cfg.ownerFor(a.relPath);
        unusedExports.push({
          signal_key: `dead_export:${a.relPath}:${sym.name}`,
          file: a.relPath,
          line: sym.line,
          name: sym.name,
          kind: sym.kind,
          component: comp ? comp.name : "unowned",
        });
      }
    }
  }

  return {
    unreferenced_files: unreferencedFiles.sort((a, b) => a.file.localeCompare(b.file)),
    unused_exports: unusedExports.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
  };
}
