/**
 * Rust (.rs and Cargo.toml) import extraction and non-test LOC counting.
 */

import fs from "node:fs";
import path from "node:path";

const RUST_CFG_TEST_RE = /#\[\s*cfg\s*\([^)]*\btest\b[^)]*\)\s*\]/;
const RUST_STR_OR_COMMENT_RE = /"(?:\\.|[^"\\])*"|\/\/.*/g;
const RUST_USE_RE = /\b(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/g;
const RUST_MOD_RE = /\b(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*[;{]/g;
const RUST_EXTERN_RE = /\bextern\s+crate\s+([A-Za-z_][A-Za-z0-9_]*)/g;
const RUST_IMPL_RE = /^\s*(?:unsafe\s+)?impl\b([^{;]+)\{/gm;

export function stripLeadingGenerics(str) {
  let s = str.trimStart();
  if (!s.startsWith("<")) return s;
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "<") depth += 1;
    else if (s[i] === ">") {
      depth -= 1;
      if (depth === 0) return s.slice(i + 1).trimStart();
    }
  }
  return s;
}

function extractInherentImpls(joinedCode) {
  const names = new Set();
  for (const m of joinedCode.matchAll(RUST_IMPL_RE)) {
    const beforeWhere = m[1].split(/\bwhere\b/)[0];
    const target = stripLeadingGenerics(beforeWhere).trim();
    if (!target || /\bfor\b/.test(target)) continue;
    const baseType = target.split("<")[0].trim().split("::").pop();
    if (baseType && /^[A-Z][A-Za-z0-9_]*$/.test(baseType)) {
      names.add(baseType);
    }
  }
  return [...names].sort();
}

export function splitLines(text) {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isRustTestFile(norm) {
  const parts = norm.split("/");
  return parts.slice(0, -1).includes("tests") || norm.endsWith("_test.rs");
}

export function rustTestLineMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let pendingCfg = false;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = lines[i].replace(RUST_STR_OR_COMMENT_RE, "");
    const opens = (cleaned.match(/\{/g) || []).length;
    const closes = (cleaned.match(/\}/g) || []).length;

    if (braceDepth > 0) {
      mask[i] = true;
      braceDepth = Math.max(0, braceDepth + opens - closes);
      continue;
    }

    if (RUST_CFG_TEST_RE.test(cleaned)) pendingCfg = true;

    if (pendingCfg) {
      mask[i] = true;
      if (opens > 0) {
        braceDepth = Math.max(0, opens - closes);
        pendingCfg = false;
      } else if (cleaned.includes(";") && !cleaned.trimStart().startsWith("#[")) {
        pendingCfg = false;
      }
    }
  }
  return mask;
}

export function expandRustUse(spec) {
  const trimmed = spec.trim();
  const braceIdx = trimmed.indexOf("{");
  if (braceIdx === -1) {
    const base = trimmed.split(/\s+as\s+/)[0].trim();
    return base ? [base] : [];
  }
  const closeIdx = trimmed.lastIndexOf("}");
  if (closeIdx <= braceIdx) return [trimmed];

  const prefix = trimmed.slice(0, braceIdx).trim().replace(/::$/, "");
  const inner = trimmed.slice(braceIdx + 1, closeIdx);
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of inner) {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  const out = [];
  for (const part of parts) {
    if (part === "self" || part.startsWith("self ")) {
      if (prefix) out.push(prefix);
    } else {
      const joined = prefix ? `${prefix}::${part}` : part;
      out.push(...expandRustUse(joined));
    }
  }
  return out;
}

function resolveRustLocalPath(fromRel, spec) {
  const segments = spec.split("::").filter(Boolean);
  if (segments.length === 0) return null;

  const first = segments[0];
  if (first === "crate") {
    const srcIdx = fromRel.indexOf("/src/");
    const crateSrc = srcIdx !== -1 ? fromRel.slice(0, srcIdx + 4) : fromRel.startsWith("src/") ? "src" : null;
    if (!crateSrc) return null;
    const rest = segments.slice(1).filter((s) => s !== "*" && s !== "self");
    return rest.length > 0 ? `${crateSrc}/${rest.join("/")}` : crateSrc;
  }

  if (first === "super" || first === "self") {
    const baseName = path.posix.basename(fromRel);
    let dirParts = path.posix.dirname(fromRel).split("/").filter((s) => s && s !== ".");
    let idx = 0;
    if (first === "super") {
      const isModFile = baseName === "mod.rs" || baseName === "lib.rs" || baseName === "main.rs";
      let supers = 0;
      while (segments[idx] === "super") {
        supers += 1;
        idx += 1;
      }
      const drop = isModFile ? supers : Math.max(supers - 1, 0);
      dirParts = drop >= dirParts.length ? [] : dirParts.slice(0, dirParts.length - drop);
    } else {
      idx = 1;
    }
    const rest = segments.slice(idx).filter((s) => s !== "*" && s !== "self");
    return [...dirParts, ...rest].join("/");
  }

  return null;
}

export function analyzeRust(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (isRustTestFile(norm)) {
    return { relPath: norm, language: "rust", isTestFile: true, totalLoc: lines.length, nonTestLoc: 0, imports: [] };
  }

  const mask = rustTestLineMask(lines);
  let nonTestLoc = 0;
  const codeLines = lines.map((line, idx) => {
    if (mask[idx]) return "";
    nonTestLoc += 1;
    return line.replace(/\/\/.*/, "");
  });
  const joined = codeLines.join("\n");

  const localMods = new Set();
  for (const m of joined.matchAll(RUST_MOD_RE)) {
    localMods.add(m[1]);
  }
  const fileDir = path.posix.dirname(norm);

  const imports = [];
  for (const m of joined.matchAll(RUST_USE_RE)) {
    const line = lineNumberAt(joined, m.index);
    const rawSpec = m[1].replace(/\s+/g, " ").trim();
    for (const expanded of expandRustUse(rawSpec)) {
      const firstSeg = expanded.split("::")[0];
      const explicitLocal =
        expanded.startsWith("crate::") || expanded.startsWith("super::") || expanded.startsWith("self::");
      const bareLocalMod = !explicitLocal && localMods.has(firstSeg);
      const local = explicitLocal || bareLocalMod;

      let resolvedPath = null;
      if (explicitLocal) {
        resolvedPath = resolveRustLocalPath(norm, expanded);
      } else if (bareLocalMod) {
        const rest = expanded.split("::").filter((s) => s && s !== "*" && s !== "self");
        resolvedPath = fileDir === "." ? rest.join("/") : `${fileDir}/${rest.join("/")}`;
      }

      imports.push({
        specifier: expanded,
        line,
        resolvedPath,
        isLocal: local,
      });
    }
  }
  for (const m of joined.matchAll(RUST_EXTERN_RE)) {
    imports.push({
      specifier: `extern:${m[1]}`,
      line: lineNumberAt(joined, m.index),
      resolvedPath: null,
      isLocal: false,
    });
  }
  const inherentImpls = extractInherentImpls(joined);
  return {
    relPath: norm,
    language: "rust",
    isTestFile: false,
    totalLoc: lines.length,
    nonTestLoc,
    imports,
    inherentImpls,
  };
}

export function analyzeCargoToml(absPath, norm) {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(text);
  if (/^\s*\[workspace\]/m.test(text) && !/^\s*\[package\]/m.test(text)) {
    return null;
  }
  const imports = [];
  let section = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/#.*/, "").trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim();
      const subDep = section.match(/^dependencies\.([A-Za-z0-9_-]+)$/);
      if (subDep) {
        imports.push({ specifier: `cargo:${subDep[1]}`, line: i + 1, resolvedPath: null, isLocal: false });
      }
      continue;
    }
    if (section === "dependencies") {
      const keyMatch = line.match(/^([A-Za-z0-9_-]+)\s*=/);
      if (keyMatch) {
        imports.push({ specifier: `cargo:${keyMatch[1]}`, line: i + 1, resolvedPath: null, isLocal: false });
      }
    }
  }
  return { relPath: norm, language: "cargo", isTestFile: false, totalLoc: lines.length, nonTestLoc: 0, imports };
}
