/**
 * Language analyzers for Java, Kotlin, C#, C, C++, Ruby, PHP, Swift, and Zig.
 * Shared comment-stripping and relative-path helpers are also exported for analyzers.mjs.
 */

import fs from "node:fs";
import path from "node:path";
import { lineNumberAt, splitLines } from "./analyzers_rust.mjs";
import { normalizeRelPath } from "../core/config.mjs";

export function stripCCommentsPreserveLines(text) {
  const re = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  return text.replace(re, (m) => {
    if (m[0] === "'" || m[0] === '"' || m[0] === "`") return m;
    return "\n".repeat((m.match(/\n/g) || []).length);
  });
}

export function resolveRelativePath(fromRel, spec) {
  if (!spec) return null;
  const base = path.posix.dirname(fromRel);
  const combined = base === "." ? spec : `${base}/${spec}`;
  const out = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0) out.pop();
    } else {
      out.push(seg);
    }
  }
  return out.join("/");
}

function resolveAliasedSpecifier(fromRel, spec, aliases, kind) {
  if (!aliases || aliases.length === 0) return null;
  for (const a of aliases) {
    if (kind && a.kind && a.kind !== kind) continue;
    if (a.scopeDir && fromRel !== a.scopeDir && !fromRel.startsWith(`${a.scopeDir}/`)) continue;
    if (a.prefix && spec.startsWith(a.prefix)) {
      const rest = spec.slice(a.prefix.length).replaceAll("\\", "/");
      const base = a.target.endsWith("/") ? a.target : `${a.target}/`;
      return normalizeRelPath(`${base}${rest}`);
    }
  }
  return null;
}

// --- Java & Kotlin ----------------------------------------------------------

function jvmSourceRoot(norm, langDir) {
  const markers = [`src/main/${langDir}/`, "src/commonMain/kotlin/", "src/main/java/", `/${langDir}/`];
  for (const marker of markers) {
    const idx = norm.indexOf(marker);
    if (idx !== -1) {
      return norm.slice(0, idx + marker.length).replace(/\/$/, "");
    }
  }
  return null;
}

function resolveJvmImport(norm, spec, langDir) {
  const root = jvmSourceRoot(norm, langDir);
  if (!root || spec.endsWith(".*")) return null;
  const parts = spec.replace(/`/g, "").split(".");
  if (parts.length < 2) return null;
  // Drop trailing lowercase static member (e.g. com.acme.Foo.bar -> com/acme/Foo)
  const pathParts = /^[a-z]/.test(parts[parts.length - 1]) ? parts.slice(0, -1) : parts;
  if (pathParts.length === 0) return null;
  return normalizeRelPath(`${root}/${pathParts.join("/")}`);
}

export function analyzeJava(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest = /(?:^|\/)test\//.test(norm) || /(?:Tests?|IT)\.java$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "java", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text);
  const imports = [];
  for (const m of cleaned.matchAll(/^\s*import\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.*]*)\s*;/gm)) {
    const spec = m[1];
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: resolveJvmImport(norm, spec, "java"),
      isLocal: false,
    });
  }
  return { relPath: norm, language: "java", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

export function analyzeKotlin(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest =
    /(?:^|\/)(?:test|commonTest|jvmTest|androidTest)\//.test(norm) || /(?:Tests?|Spec)\.kt$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "kotlin", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text);
  const imports = [];
  for (const m of cleaned.matchAll(/^\s*import\s+([A-Za-z_][A-Za-z0-9_.*`]*)/gm)) {
    const spec = m[1].replace(/`/g, "");
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: resolveJvmImport(norm, spec, "kotlin"),
      isLocal: false,
    });
  }
  return { relPath: norm, language: "kotlin", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- C# ---------------------------------------------------------------------

export function analyzeCSharp(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest = /(?:^|\/)(?:tests?|[\w.-]+\.tests?)\//i.test(norm) || /(?:Tests?|Spec)\.cs$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "csharp", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text);
  const imports = [];
  const re = /^\s*(?:global\s+)?using\s+(?:static\s+)?(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?([A-Za-z_][A-Za-z0-9_.]*)\s*;/gm;
  for (const m of cleaned.matchAll(re)) {
    imports.push({
      specifier: m[1],
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: null,
      isLocal: false,
    });
  }
  return { relPath: norm, language: "csharp", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- C & C++ ----------------------------------------------------------------

const CPP_EXTENSIONS = new Set([".cc", ".cpp", ".cxx", ".hh", ".hpp", ".hxx"]);

export function analyzeCFamily(repoRoot, absPath, norm) {
  const ext = path.extname(absPath).toLowerCase();
  const language = CPP_EXTENSIONS.has(ext) ? "cpp" : "c";
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const base = path.posix.basename(norm);
  const isTest =
    /(?:^|\/)tests?\//i.test(norm) ||
    /_tests?\.(?:c|cc|cpp|cxx)$/i.test(base) ||
    /^test_.*\.(?:c|cc|cpp|cxx)$/i.test(base);
  if (isTest) {
    return { relPath: norm, language, isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text);
  const imports = [];
  for (const m of cleaned.matchAll(/^\s*#\s*include\s*(?:"([^"]+)"|<([^>]+)>)/gm)) {
    const localSpec = m[1];
    const sysSpec = m[2];
    const spec = localSpec || sysSpec;
    let resolvedPath = null;
    if (localSpec) {
      const relCand = resolveRelativePath(norm, localSpec);
      if (relCand && fs.existsSync(path.join(repoRoot, relCand))) {
        resolvedPath = relCand;
      } else {
        const normSpec = normalizeRelPath(localSpec);
        resolvedPath = fs.existsSync(path.join(repoRoot, normSpec)) ? normSpec : relCand;
      }
    }
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath,
      isLocal: Boolean(localSpec && resolvedPath),
    });
  }
  return { relPath: norm, language, isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- Ruby -------------------------------------------------------------------

function stripRubyCommentsPreserveLines(text) {
  const withoutBlocks = text.replace(/^=begin\b[\s\S]*?^=end\b[^\n]*/gm, (m) =>
    "\n".repeat((m.match(/\n/g) || []).length),
  );
  const re = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|#[^\n]*/g;
  return withoutBlocks.replace(re, (m) => {
    if (m[0] === "'" || m[0] === '"') return m;
    return "";
  });
}

export function analyzeRuby(repoRoot, absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest = /(?:^|\/)(?:spec|test)\//.test(norm) || /(?:_spec|_test)\.rb$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "ruby", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripRubyCommentsPreserveLines(text);
  const imports = [];
  for (const m of cleaned.matchAll(/\b(require_relative|require)\s*(?:\(\s*)?['"]([^'"]+)['"]/g)) {
    const kind = m[1];
    const spec = m[2];
    let resolvedPath = null;
    if (kind === "require_relative") {
      resolvedPath = resolveRelativePath(norm, spec);
    } else {
      for (const prefix of ["lib/", "app/", ""]) {
        const cand = normalizeRelPath(`${prefix}${spec}`);
        if (fs.existsSync(path.join(repoRoot, `${cand}.rb`)) || fs.existsSync(path.join(repoRoot, cand))) {
          resolvedPath = cand;
          break;
        }
      }
    }
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath,
      isLocal: kind === "require_relative",
    });
  }
  return { relPath: norm, language: "ruby", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- PHP --------------------------------------------------------------------

function stripPhpCommentsPreserveLines(text) {
  const re = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g;
  return text.replace(re, (m) => {
    if (m[0] === "'" || m[0] === '"') return m;
    return "\n".repeat((m.match(/\n/g) || []).length);
  });
}

export function analyzePhp(absPath, norm, aliases = []) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest = /(?:^|\/)tests?\//i.test(norm) || /Test\.php$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "php", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripPhpCommentsPreserveLines(text);
  const imports = [];

  // Group use: use App\Models\{User, Order as Ord};
  for (const m of cleaned.matchAll(/^\s*use\s+(?:(?:function|const)\s+)?\\?([A-Za-z_][A-Za-z0-9_\\]*)\\\{([^}]+)\}\s*;/gm)) {
    const prefix = m[1];
    const line = lineNumberAt(cleaned, m.index);
    for (const part of m[2].split(",")) {
      const sym = part.trim().split(/\s+as\s+/i)[0].trim().replace(/^\\/, "");
      if (!sym) continue;
      const spec = `${prefix}\\${sym}`;
      imports.push({
        specifier: spec,
        line,
        resolvedPath: resolveAliasedSpecifier(norm, spec, aliases, "php"),
        isLocal: false,
      });
    }
  }

  // Standard use: use App\Services\Billing; or use Foo\A, Foo\B;
  for (const m of cleaned.matchAll(/^\s*use\s+(?:(?:function|const)\s+)?([^;{}]+);/gm)) {
    if (m[1].includes("(")) continue;
    const line = lineNumberAt(cleaned, m.index);
    for (const part of m[1].split(",")) {
      const spec = part.trim().split(/\s+as\s+/i)[0].trim().replace(/^\\/, "");
      if (!spec || !/^[A-Za-z_][A-Za-z0-9_\\]*$/.test(spec)) continue;
      imports.push({
        specifier: spec,
        line,
        resolvedPath: resolveAliasedSpecifier(norm, spec, aliases, "php"),
        isLocal: false,
      });
    }
  }

  // require / include statements
  for (const m of cleaned.matchAll(/\b(?:require|include)(?:_once)?\s*(?:\(\s*)?(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/g)) {
    const rawSpec = m[1];
    const spec = rawSpec.startsWith("/") ? `.${rawSpec}` : rawSpec;
    imports.push({
      specifier: rawSpec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: resolveRelativePath(norm, spec),
      isLocal: true,
    });
  }

  return { relPath: norm, language: "php", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- Swift ------------------------------------------------------------------

export function analyzeSwift(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  const isTest = /(?:^|\/)Tests\//.test(norm) || /Tests?\.swift$/.test(norm);
  if (isTest) {
    return { relPath: norm, language: "swift", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const cleaned = stripCCommentsPreserveLines(text);
  const imports = [];
  const re =
    /^\s*(?:@testable\s+)?(?:(?:public|internal|private|fileprivate|package)\s+)?import\s+(?:(?:typealias|struct|class|enum|protocol|let|var|func)\s+)?([A-Za-z_][A-Za-z0-9_.]*)/gm;
  for (const m of cleaned.matchAll(re)) {
    imports.push({
      specifier: m[1],
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: null,
      isLocal: false,
    });
  }
  return { relPath: norm, language: "swift", isTestFile: false, totalLoc: lines.length, nonTestLoc: lines.length, imports };
}

// --- Zig --------------------------------------------------------------------

export function zigTestLineMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let pendingTest = false;
  let inBlock = false;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = lines[i]
      .replace(/\/\/.*/g, "")
      .replace(/"(?:\\.|[^"\\])*"/g, '""');

    if (!inBlock && /^\s*test\b(?:\s+"[^"]*"|\s+[A-Za-z_][A-Za-z0-9_]*)?\s*(?:\{|$)/.test(cleaned)) {
      pendingTest = true;
    }

    if (pendingTest || inBlock) {
      mask[i] = true;
      for (const ch of cleaned) {
        if (ch === "{") {
          braceDepth += 1;
          inBlock = true;
          pendingTest = false;
        } else if (ch === "}" && inBlock) {
          braceDepth -= 1;
          if (braceDepth <= 0) {
            inBlock = false;
            braceDepth = 0;
          }
        }
      }
    }
  }
  return mask;
}

export function analyzeZig(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (/_test\.zig$/.test(norm)) {
    return { relPath: norm, language: "zig", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const mask = zigTestLineMask(lines);
  let nonTestLoc = 0;
  const nonTestLines = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (mask[i]) {
      nonTestLines.push("");
    } else {
      nonTestLoc += 1;
      nonTestLines.push(lines[i]);
    }
  }

  const cleaned = stripCCommentsPreserveLines(nonTestLines.join("\n"));
  const imports = [];
  for (const m of cleaned.matchAll(/@import\s*\(\s*"([^"]+)"\s*\)/g)) {
    const spec = m[1];
    const isFile = spec.endsWith(".zig");
    imports.push({
      specifier: spec,
      line: lineNumberAt(cleaned, m.index),
      resolvedPath: isFile ? resolveRelativePath(norm, spec) : null,
      isLocal: isFile,
    });
  }
  return { relPath: norm, language: "zig", isTestFile: false, totalLoc: lines.length, nonTestLoc, imports };
}
