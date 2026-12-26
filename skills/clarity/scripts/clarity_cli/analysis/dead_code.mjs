/**
 * Deterministic zombie-code & dead-export detector using Clarity's import and symbol graph.
 * Flags unreferenced internal source files and zero-caller exported functions while sparing
 * declared entrypoints, root/index modules, package-sibling languages (Go/C/Swift), and tests.
 */

import fs from "node:fs";
import path from "node:path";
import { globMatch, normalizeRelPath } from "../core/config.mjs";
import { relativeCandidates } from "./files.mjs";
import { extractFileSymbols } from "./symbols.mjs";

const ENTRY_BASENAMES = new Set([
  "main.rs",
  "lib.rs",
  "mod.rs",
  "build.rs",
  "index.ts",
  "index.tsx",
  "index.js",
  "index.mjs",
  "index.cjs",
  "main.ts",
  "main.js",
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
]);

const PACKAGE_SIBLING_LANGS = new Set(["go", "swift", "java", "kotlin", "csharp", "c", "cpp"]);

function isDeclaredEntrypoint(cfg, relPath) {
  const norm = normalizeRelPath(relPath);
  for (const comp of cfg.components) {
    for (const pat of comp.entrypoints || []) {
      if (globMatch(norm, pat)) return true;
    }
  }
  return false;
}

function isImplicitEntryFile(relPath) {
  const norm = normalizeRelPath(relPath);
  const base = path.posix.basename(norm);
  if (ENTRY_BASENAMES.has(base)) return true;
  if (/(?:^|\/)(?:bin|cmd|pages|routes|scripts|docs|viewer)\//.test(norm)) return true;
  if (/\.(?:config|setup)\.[a-z]+$/i.test(base)) return true;
  return false;
}

function collectHtmlScriptRefs(repoRoot) {
  const refs = new Set();
  const scanRoots = [path.join(repoRoot, "docs"), path.join(repoRoot, "skills"), path.join(repoRoot, "public")];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== ".git") walk(abs);
      } else if (entry.isFile() && entry.name.endsWith(".html")) {
        try {
          const html = fs.readFileSync(abs, "utf8");
          const re = /<script\b[^>]*\bsrc=["']([^"'?#]+)/gi;
          let m;
          while ((m = re.exec(html)) !== null) {
            const target = path.resolve(path.dirname(abs), m[1]);
            refs.add(normalizeRelPath(path.relative(repoRoot, target)));
          }
        } catch {
          // ignore
        }
      }
    }
  }
  for (const r of scanRoots) walk(r);
  return refs;
}

export function detectDeadCode(cfg, analyses, { maxUnusedExports = 50 } = {}) {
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
    if (isDeclaredEntrypoint(cfg, a.relPath) || isImplicitEntryFile(a.relPath)) continue;
    if ((inboundCount.get(a.relPath) || 0) === 0) {
      const comp = cfg.ownerFor(a.relPath);
      unreferencedFiles.push({
        file: a.relPath,
        component: comp ? comp.name : "unowned",
        non_test_loc: a.nonTestLoc,
      });
    }
  }

  // Zero-caller exported functions (verified by cross-file identifier scan to avoid dynamic/test false positives)
  const fileTexts = new Map();
  for (const a of analyses) {
    if (a.language === "cargo") continue;
    try {
      fileTexts.set(a.relPath, fs.readFileSync(path.join(cfg.repoRoot, a.relPath), "utf8"));
    } catch {
      // ignore
    }
  }

  const unreferencedSet = new Set(unreferencedFiles.map((u) => u.file));
  const unusedExports = [];
  for (const a of analyses) {
    if (unusedExports.length >= maxUnusedExports) break;
    if (a.isTestFile || a.language === "cargo") continue;
    if (unreferencedSet.has(a.relPath)) continue;
    if (isDeclaredEntrypoint(cfg, a.relPath) || isImplicitEntryFile(a.relPath)) continue;
    if (a.nonTestLoc === 0) continue;

    const syms = extractFileSymbols(cfg.repoRoot, a.relPath, a.language);
    for (const sym of syms) {
      if (unusedExports.length >= maxUnusedExports) break;
      if (sym.kind !== "fn" || sym.parent) continue;
      if (sym.vis !== "pub" && sym.vis !== "export") continue;
      if (!sym.name || sym.name.length < 3 || SKIP_EXPORT_NAMES.has(sym.name)) continue;

      const wordRe = new RegExp(`\\b${sym.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
      let referencedElsewhere = false;
      for (const [otherPath, otherText] of fileTexts.entries()) {
        if (otherPath === a.relPath) continue;
        if (wordRe.test(otherText)) {
          referencedElsewhere = true;
          break;
        }
      }
      if (!referencedElsewhere) {
        const comp = cfg.ownerFor(a.relPath);
        unusedExports.push({
          file: a.relPath,
          line: sym.line,
          name: sym.name,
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
