/**
 * Rust (.rs and Cargo.toml) import extraction and non-test LOC counting.
 */

import fs from "node:fs";
import path from "node:path";

const RUST_USE_RE = /\b(pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/g;
const RUST_MOD_RE = /\b(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*([;{])/g;
const RUST_EXTERN_RE = /\bextern\s+crate\s+([A-Za-z_][A-Za-z0-9_]*)/g;
const RUST_PUB_IN_RE = /\bpub\s*\(\s*in\s+[^)]+\)/g;
const RUST_INLINE_PATH_RE = /(?<![A-Za-z0-9_:.])([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)+)/g;
const RUST_IMPL_RE = /^\s*(?:unsafe\s+)?impl\b([^{;]+)\{/gm;

function maskMatchesPreserveLines(text, re) {
  return text.replace(re, (match) => match.replace(/[^\n]/g, " "));
}

/**
 * Strip Rust line comments, nested block comments, normal strings, raw strings (r#"..."#),
 * and char literals while preserving exact line breaks so offsets and brace counts stay exact.
 */
export function stripRustCommentsAndStrings(text) {
  const out = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    const ch = text[i];
    const next = text[i + 1];

    // Line comment
    if (ch === "/" && next === "/") {
      while (i < len && text[i] !== "\n") i += 1;
      continue;
    }

    // Nested block comment
    if (ch === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth += 1;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth -= 1;
          i += 2;
        } else {
          if (text[i] === "\n") out.push("\n");
          i += 1;
        }
      }
      continue;
    }

    // Raw string: r"...", r#"..."#, br#"..."#
    if ((ch === "r" || (ch === "b" && next === "r")) && (text[i + (ch === "b" ? 2 : 1)] === "#" || text[i + (ch === "b" ? 2 : 1)] === '"')) {
      const start = i;
      let j = ch === "b" ? i + 2 : i + 1;
      let hashes = 0;
      while (j < len && text[j] === "#") {
        hashes += 1;
        j += 1;
      }
      if (j < len && text[j] === '"') {
        j += 1;
        const closing = `"${"#".repeat(hashes)}`;
        const endIdx = text.indexOf(closing, j);
        const stop = endIdx === -1 ? len : endIdx + closing.length;
        for (let k = start; k < stop; k += 1) {
          if (text[k] === "\n") out.push("\n");
        }
        out.push(" ");
        i = stop;
        continue;
      }
    }

    // Normal or byte string
    if (ch === '"' || (ch === "b" && next === '"')) {
      if (ch === "b") i += 1;
      i += 1;
      while (i < len) {
        if (text[i] === "\\") {
          if (text[i + 1] === "\n") out.push("\n");
          i += 2;
          continue;
        }
        if (text[i] === "\n") out.push("\n");
        if (text[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      out.push(" ");
      continue;
    }

    // Char literal (avoid stripping lifetimes like `'a` or `'static`)
    if (ch === "'") {
      if (next === "\\" && i + 3 < len && text[i + 3] === "'") {
        out.push(" ");
        i += 4;
        continue;
      }
      if (next && next !== "'" && next !== "\n" && text[i + 2] === "'") {
        out.push(" ");
        i += 3;
        continue;
      }
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function isRustCfgTestAttr(cleanedLine) {
  const re = /#\[\s*cfg\s*\(([^)]*)\)\s*\]/g;
  let m;
  while ((m = re.exec(cleanedLine)) !== null) {
    // Remove `not(...)` clauses before checking for positive `test` cfg predicate
    const withoutNot = m[1].replace(/\bnot\s*\([^)]*\)/g, "");
    if (/\btest\b/.test(withoutNot)) return true;
  }
  return false;
}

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
  const base = parts[parts.length - 1] || "";
  return (
    parts.slice(0, -1).includes("tests") ||
    base.endsWith("_test.rs") ||
    base.endsWith("_tests.rs") ||
    base === "tests.rs"
  );
}

function isRustTestFnAttr(cleanedLine) {
  return /#\[\s*(?:[\w:]+::)?(?:test|rstest|test_case)\b/.test(cleanedLine);
}

export function rustTestLineMask(lines) {
  const strippedLines = stripRustCommentsAndStrings(lines.join("\n")).split("\n");
  const mask = new Array(lines.length).fill(false);
  let pendingCfg = false;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = strippedLines[i] || "";
    const opens = (cleaned.match(/\{/g) || []).length;
    const closes = (cleaned.match(/\}/g) || []).length;

    if (braceDepth > 0) {
      mask[i] = true;
      braceDepth = Math.max(0, braceDepth + opens - closes);
      continue;
    }

    if (isRustCfgTestAttr(cleaned)) pendingCfg = true;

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

/**
 * Detect actual inline test blocks (`#[cfg(test)] mod tests { ... }` or standalone `#[test] fn ... { ... }`),
 * explicitly ignoring out-of-line test module declarations (`#[cfg(test)] mod tests;` / `#[path = "..."] mod tests;`).
 */
function detectRustInlineTests(lines, strippedLines) {
  let pendingStart = -1;
  let braceDepth = 0;
  let inlineLines = 0;
  let firstLine = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = strippedLines[i] || "";
    const opens = (cleaned.match(/\{/g) || []).length;
    const closes = (cleaned.match(/\}/g) || []).length;

    if (braceDepth > 0) {
      inlineLines += 1;
      braceDepth = Math.max(0, braceDepth + opens - closes);
      continue;
    }

    if (pendingStart === -1 && (isRustCfgTestAttr(cleaned) || isRustTestFnAttr(cleaned))) {
      pendingStart = i;
    }

    if (pendingStart !== -1) {
      if (opens > 0) {
        if (firstLine === 0) firstLine = pendingStart + 1;
        inlineLines += i - pendingStart + 1;
        braceDepth = Math.max(0, opens - closes);
        pendingStart = -1;
      } else if (cleaned.includes(";") && !cleaned.trimStart().startsWith("#[")) {
        // Out-of-line declaration (`#[cfg(test)] mod tests;` or `#[path = "foo_test.rs"] mod tests;`) — NOT inline
        pendingStart = -1;
      }
    }
  }

  return { inlineTestLines: inlineLines, inlineTestLine: firstLine };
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
  const strippedLines = stripRustCommentsAndStrings(lines.join("\n")).split("\n");
  let nonTestLoc = 0;
  const codeLines = lines.map((_, idx) => {
    if (mask[idx]) return "";
    nonTestLoc += 1;
    return strippedLines[idx] || "";
  });
  const joined = codeLines.join("\n");

  const localMods = new Set();
  const fileDir = path.posix.dirname(norm);
  const imports = [];
  for (const m of joined.matchAll(RUST_MOD_RE)) {
    const modName = m[1];
    localMods.add(modName);
    if (m[2] === ";") {
      const resolvedPath = fileDir === "." ? modName : `${fileDir}/${modName}`;
      imports.push({
        specifier: `mod::${modName}`,
        line: lineNumberAt(joined, m.index),
        resolvedPath,
        isLocal: true,
        isModDecl: true,
      });
    }
  }
  const seenLineSpec = new Set();
  for (const m of joined.matchAll(RUST_USE_RE)) {
    const line = lineNumberAt(joined, m.index);
    const isReexport = Boolean(m[1]);
    const rawSpec = m[2].replace(/\s+/g, " ").trim();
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

      seenLineSpec.add(`${line}:${expanded}`);
      imports.push({
        specifier: expanded,
        line,
        resolvedPath,
        isLocal: local,
        ...(isReexport ? { isReexport: true } : {}),
      });
    }
  }

  // Inline module-qualified references outside `use`/`pub(in ...)` (e.g. `git_credentials::run()`, `crate::db::query()`, `super::foo::bar()`)
  const bodyWithoutUse = maskMatchesPreserveLines(maskMatchesPreserveLines(joined, RUST_USE_RE), RUST_PUB_IN_RE);
  for (const m of bodyWithoutUse.matchAll(RUST_INLINE_PATH_RE)) {
    const fullSpec = m[1];
    const parts = fullSpec.split("::");
    const firstSeg = parts[0];
    const explicitLocal = firstSeg === "crate" || firstSeg === "super";
    const selfLocalMod = firstSeg === "self" && parts.length >= 3 && localMods.has(parts[1]);
    const bareLocalMod = !explicitLocal && !selfLocalMod && localMods.has(firstSeg);
    if (!explicitLocal && !selfLocalMod && !bareLocalMod) continue;

    const line = lineNumberAt(bodyWithoutUse, m.index);
    const dedupKey = `${line}:${fullSpec}`;
    if (seenLineSpec.has(dedupKey)) continue;
    seenLineSpec.add(dedupKey);

    let resolvedPath = null;
    if (explicitLocal || selfLocalMod) {
      resolvedPath = resolveRustLocalPath(norm, fullSpec);
    } else if (bareLocalMod) {
      resolvedPath = fileDir === "." ? parts.join("/") : `${fileDir}/${parts.join("/")}`;
    }

    imports.push({
      specifier: fullSpec,
      line,
      resolvedPath,
      isLocal: true,
    });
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
  const { inlineTestLines, inlineTestLine } = detectRustInlineTests(lines, strippedLines);
  return {
    relPath: norm,
    language: "rust",
    isTestFile: false,
    totalLoc: lines.length,
    nonTestLoc,
    inlineTestLines,
    inlineTestLine,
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
