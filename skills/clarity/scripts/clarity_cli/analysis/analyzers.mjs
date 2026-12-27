/**
 * Language-specific import extraction and non-test LOC counting.
 * Supports Rust, TypeScript/JS, Go, Python, Java, Kotlin, C#, C, C++, Ruby, PHP, Swift, and Zig.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeCargoToml, analyzeRust, lineNumberAt, splitLines } from "./analyzers_rust.mjs";
import {
  analyzeCFamily,
  analyzeCSharp,
  analyzeJava,
  analyzeKotlin,
  analyzePhp,
  analyzeRuby,
  analyzeSwift,
  analyzeZig,
  resolveRelativePath,
  stripCCommentsPreserveLines,
} from "./analyzers_lang.mjs";
import { normalizeRelPath } from "../core/config.mjs";

const TS_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"]);
const C_FAMILY_EXTENSIONS = new Set([".c", ".h", ".cc", ".cpp", ".cxx", ".hh", ".hpp", ".hxx"]);
const KOTLIN_EXTENSIONS = new Set([".kt", ".kts"]);
const SUPPORTED_EXTENSIONS = new Set([
  ".rs",
  ".go",
  ".py",
  ".java",
  ".cs",
  ".rb",
  ".php",
  ".swift",
  ".zig",
  ...TS_EXTENSIONS,
  ...C_FAMILY_EXTENSIONS,
  ...KOTLIN_EXTENSIONS,
]);

export function isSupportedFile(relPath) {
  const base = path.posix.basename(normalizeRelPath(relPath));
  if (base === "Cargo.toml") return true;
  return SUPPORTED_EXTENSIONS.has(path.posix.extname(base).toLowerCase());
}

export function analyzeFile(repoRoot, relPath, projectAliases = []) {
  const norm = normalizeRelPath(relPath);
  const absPath = path.join(repoRoot, norm);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null;

  const base = path.basename(absPath);
  if (base === "Cargo.toml") return analyzeCargoToml(absPath, norm);

  const ext = path.extname(absPath).toLowerCase();
  if (ext === ".rs") return analyzeRust(absPath, norm);
  if (TS_EXTENSIONS.has(ext)) return analyzeTs(absPath, norm, projectAliases);
  if (ext === ".go") return analyzeGo(absPath, norm, projectAliases);
  if (ext === ".py") return analyzePython(repoRoot, absPath, norm, projectAliases);
  if (ext === ".java") return analyzeJava(repoRoot, absPath, norm, projectAliases);
  if (KOTLIN_EXTENSIONS.has(ext)) return analyzeKotlin(repoRoot, absPath, norm, projectAliases);
  if (ext === ".cs") return analyzeCSharp(repoRoot, absPath, norm, projectAliases);
  if (C_FAMILY_EXTENSIONS.has(ext)) return analyzeCFamily(repoRoot, absPath, norm, projectAliases);
  if (ext === ".rb") return analyzeRuby(repoRoot, absPath, norm);
  if (ext === ".php") return analyzePhp(absPath, norm, projectAliases);
  if (ext === ".swift") return analyzeSwift(absPath, norm, projectAliases);
  if (ext === ".zig") return analyzeZig(absPath, norm);
  return null;
}

export const SKIP_DIRS = new Set([
  ".git",
  ".clarity",
  ".tools",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".gradle",
  ".build",
  ".zig-cache",
  "zig-cache",
  "zig-out",
  "cmake-build-debug",
  "cmake-build-release",
  "DerivedData",
  "target",
  "node_modules",
  "vendor",
  "Pods",
  "coverage",
  "__pycache__",
  ".venv",
  "dist",
  "build",
  "generated",
]);

export function parseTsconfigAliases(absFile, relFile, relDir) {
  const out = [];
  try {
    const raw = stripCCommentsPreserveLines(fs.readFileSync(absFile, "utf8")).replace(/,\s*([}\]])/g, "$1");
    const parsed = JSON.parse(raw);
    const baseUrl = parsed?.compilerOptions?.baseUrl || "";
    const pathsObj = parsed?.compilerOptions?.paths || {};
    for (const [alias, targets] of Object.entries(pathsObj)) {
      if (Array.isArray(targets) && targets.length > 0) {
        const prefix = alias.replace(/\*$/, "");
        const targetBase = normalizeRelPath(
          path.posix.join(relDir || ".", baseUrl, String(targets[0]).replace(/\*$/, "")),
        );
        out.push({ kind: "ts", manifest: relFile, scopeDir: relDir || "", prefix, target: targetBase });
      }
    }
  } catch {
    // Ignore JSONC edge cases
  }
  return out;
}

export function parseComposerAliases(absFile, relFile, relDir) {
  const out = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(absFile, "utf8"));
    const psr4 = parsed?.autoload?.["psr-4"] || {};
    for (const [ns, rawTarget] of Object.entries(psr4)) {
      const targetStr = Array.isArray(rawTarget) ? rawTarget[0] : rawTarget;
      if (!ns || !targetStr) continue;
      const prefix = ns.endsWith("\\") ? ns : `${ns}\\`;
      const targetBase = normalizeRelPath(path.posix.join(relDir || ".", String(targetStr)));
      out.push({ kind: "php", manifest: relFile, scopeDir: relDir || "", prefix, target: targetBase });
    }
  } catch {
    // Ignore malformed composer.json
  }
  return out;
}

export function loadProjectResolvers(repoRoot) {
  const aliases = [];
  function walk(absDir, depth) {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    const relDir = normalizeRelPath(path.relative(repoRoot, absDir));
    for (const entry of entries) {
      const full = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        // Collect JVM source roots, C/C++ include roots, and Swift Sources/<Target> roots
        if (entry.name === "include") {
          aliases.push({ kind: "c_include", manifest: "", scopeDir: relDir || "", prefix: "", target: relDir ? `${relDir}/include` : "include" });
        }
        if (entry.name === "java" || entry.name === "kotlin") {
          const cand = relDir ? `${relDir}/${entry.name}` : entry.name;
          if (/(?:^|\/)src\/(?:main|commonMain)\/(?:java|kotlin)$/.test(cand)) {
            aliases.push({ kind: "jvm", manifest: "", scopeDir: "", prefix: "", target: cand });
          }
        }
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const relFile = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.name === "tsconfig.json") {
          aliases.push(...parseTsconfigAliases(full, relFile, relDir));
        } else if (entry.name === "composer.json") {
          aliases.push(...parseComposerAliases(full, relFile, relDir));
        } else if (entry.name === "go.mod") {
          try {
            const m = fs.readFileSync(full, "utf8").match(/^\s*module\s+(\S+)/m);
            if (m) aliases.push({ kind: "go", manifest: relFile, scopeDir: relDir || "", prefix: m[1], target: relDir || "" });
          } catch {}
        } else if (entry.name === "pyproject.toml" || entry.name === "setup.py") {
          aliases.push({ kind: "python", manifest: relFile, scopeDir: relDir || "", prefix: "", target: relDir || "" });
          if (fs.existsSync(path.join(absDir, "src"))) {
            aliases.push({ kind: "python", manifest: relFile, scopeDir: relDir || "", prefix: "", target: relDir ? `${relDir}/src` : "src" });
          }
        } else if (entry.name.endsWith(".csproj")) {
          try {
            const xml = fs.readFileSync(full, "utf8");
            const ns = xml.match(/<RootNamespace>([^<]+)<\/RootNamespace>/)?.[1]?.trim() || entry.name.replace(/\.csproj$/, "");
            if (ns) aliases.push({ kind: "csharp", manifest: relFile, scopeDir: relDir || "", prefix: ns, target: relDir || "" });
          } catch {}
        } else if (entry.name === "Package.swift") {
          const sourcesDir = path.join(absDir, "Sources");
          if (fs.existsSync(sourcesDir) && fs.statSync(sourcesDir).isDirectory()) {
            for (const sub of fs.readdirSync(sourcesDir, { withFileTypes: true })) {
              if (sub.isDirectory() && !sub.name.startsWith(".")) {
                const targetPath = relDir ? `${relDir}/Sources/${sub.name}` : `Sources/${sub.name}`;
                aliases.push({ kind: "swift", manifest: relFile, scopeDir: relDir || "", prefix: sub.name, target: targetPath });
              }
            }
          }
        }
      }
    }
  }
  walk(repoRoot, 0);
  aliases.sort((a, b) => b.scopeDir.length - a.scopeDir.length || b.prefix.length - a.prefix.length);
  return aliases;
}

export const loadTsconfigAliases = loadProjectResolvers;

// --- TypeScript / JavaScript ------------------------------------------------

const TS_IMPORT_RE =
  /\b(import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function isTsTestFile(norm) {
  const name = path.posix.basename(norm);
  const parts = norm.split("/");
  return (
    parts.includes("__tests__") ||
    name.includes(".test.") ||
    name.includes(".spec.") ||
    name.includes(".stories.")
  );
}

function resolveTsAliasPath(fromRel, spec, tsAliases) {
  if (!tsAliases || tsAliases.length === 0) return null;
  for (const a of tsAliases) {
    if (a.kind && a.kind !== "ts") continue;
    if (a.scopeDir && fromRel !== a.scopeDir && !fromRel.startsWith(`${a.scopeDir}/`)) continue;
    if (a.prefix && spec.startsWith(a.prefix)) {
      const rest = spec.slice(a.prefix.length);
      const base = a.target.endsWith("/") ? a.target : `${a.target}/`;
      return normalizeRelPath(`${base}${rest}`);
    }
  }
  return null;
}

function analyzeTs(absPath, norm, tsAliases = []) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (isTsTestFile(norm)) {
    return { relPath: norm, language: "typescript", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text, { blankTemplateStrings: true });
  const imports = [];
  for (const m of cleaned.matchAll(TS_IMPORT_RE)) {
    const isReexport = m[1] === "export";
    const spec = m[2] || m[3];
    if (!spec) continue;
    const resolvedPath =
      (spec.startsWith(".") ? resolveRelativePath(norm, spec) : null) ||
      resolveTsAliasPath(norm, spec, tsAliases);
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath,
      isLocal: false,
      ...(isReexport ? { isReexport: true } : {}),
    });
  }
  return { relPath: norm, language: "typescript", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- Go ---------------------------------------------------------------------

const GO_SINGLE_IMPORT_RE = /^\s*import\s+(?:[A-Za-z0-9_.]+\s+)?"([^"]+)"/gm;
const GO_BLOCK_IMPORT_RE = /\bimport\s*\(([\s\S]*?)\)/g;
const GO_QUOTED_RE = /"([^"]+)"/g;

function resolveGoImport(spec, aliases = []) {
  for (const a of aliases) {
    if (a.kind !== "go" || !a.prefix) continue;
    if (spec === a.prefix || spec.startsWith(`${a.prefix}/`)) {
      const rest = spec === a.prefix ? "" : spec.slice(a.prefix.length + 1);
      return normalizeRelPath(a.target ? (rest ? `${a.target}/${rest}` : a.target) : rest);
    }
  }
  return null;
}

function analyzeGo(absPath, norm, aliases = []) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (norm.endsWith("_test.go")) {
    return { relPath: norm, language: "go", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text, { blankTemplateStrings: true });
  const imports = [];
  for (const m of cleaned.matchAll(GO_SINGLE_IMPORT_RE)) {
    imports.push({
      specifier: m[1],
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: resolveGoImport(m[1], aliases),
      isLocal: false,
    });
  }
  for (const block of cleaned.matchAll(GO_BLOCK_IMPORT_RE)) {
    const innerStart = block.index + block[0].indexOf("(") + 1;
    for (const q of block[1].matchAll(GO_QUOTED_RE)) {
      imports.push({
        specifier: q[1],
        line: lineNumberAt(cleaned, innerStart + q.index),
        resolvedPath: resolveGoImport(q[1], aliases),
        isLocal: false,
      });
    }
  }
  return { relPath: norm, language: "go", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- Python -----------------------------------------------------------------

function isPythonTestFile(norm) {
  const name = path.posix.basename(norm);
  const parts = norm.split("/");
  return parts.slice(0, -1).includes("tests") || name.startsWith("test_") || name.endsWith("_test.py");
}

function stripPythonStringsAndComments(text) {
  const re = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/g;
  return text.replace(re, (m) => "\n".repeat((m.match(/\n/g) || []).length));
}

function resolvePythonRelative(fromRel, dots, mod) {
  const parentParts = path.posix.dirname(fromRel).split("/").filter((s) => s && s !== ".");
  const drop = Math.max(dots.length - 1, 0);
  const kept = drop >= parentParts.length ? [] : parentParts.slice(0, parentParts.length - drop);
  if (mod) kept.push(...mod.split("."));
  return kept.join("/");
}

function resolvePythonAbsolute(repoRoot, mod, aliases = []) {
  if (!mod || !repoRoot) return null;
  const relMod = mod.replaceAll(".", "/");
  const roots = new Set([""]);
  for (const a of aliases) {
    if (a.kind === "python") roots.add(a.target || "");
  }
  for (const r of roots) {
    const base = normalizeRelPath(r ? `${r}/${relMod}` : relMod);
    if (
      fs.existsSync(path.join(repoRoot, `${base}.py`)) ||
      fs.existsSync(path.join(repoRoot, base, "__init__.py"))
    ) {
      return base;
    }
  }
  return null;
}

function analyzePython(repoRoot, absPath, norm, aliases = []) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (isPythonTestFile(norm)) {
    return { relPath: norm, language: "python", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripPythonStringsAndComments(text);
  const cleanedLines = cleaned.split(/\r?\n/);
  const imports = [];

  for (let i = 0; i < cleanedLines.length; i += 1) {
    const line = cleanedLines[i];
    const fromMatch = line.match(/^\s*from\s+(\.*)([A-Za-z0-9_.]*)\s+import\b/);
    if (fromMatch) {
      const dots = fromMatch[1] || "";
      const mod = fromMatch[2] || "";
      const spec = `${dots}${mod}`;
      imports.push({
        specifier: spec,
        line: i + 1,
        resolvedPath: dots ? resolvePythonRelative(norm, dots, mod) : resolvePythonAbsolute(repoRoot, mod, aliases),
        isLocal: false,
      });
      continue;
    }
    const impMatch = line.match(/^\s*import\s+(.+)$/);
    if (impMatch) {
      for (const part of impMatch[1].split(",")) {
        const mod = part.trim().split(/\s+/)[0];
        if (mod && /^[A-Za-z0-9_.]+$/.test(mod)) {
          imports.push({
            specifier: mod,
            line: i + 1,
            resolvedPath: resolvePythonAbsolute(repoRoot, mod, aliases),
            isLocal: false,
          });
        }
      }
    }
  }
  return { relPath: norm, language: "python", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}
