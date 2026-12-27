/**
 * Lightweight polyglot symbol & call-site extractor for interactive code-path visualization.
 * Supports Rust, TypeScript/JS, Go, Python, Java, Kotlin, C#, C, C++, Ruby, PHP, Swift, and Zig.
 */

import fs from "node:fs";
import path from "node:path";
import { rustTestLineMask, splitLines, stripLeadingGenerics } from "./analyzers_rust.mjs";
import { stripCommentsPreserveLines } from "./lexer.mjs";
import { computeStructuralSketch } from "./similarity.mjs";
import {
  COMMON_NAMES,
  extractCallsFromBody,
  extractCFamilySymbols,
  extractCSharpSymbols,
  extractJavaSymbols,
  extractKotlinSymbols,
  extractPhpSymbols,
  extractRubySymbols,
  extractSwiftSymbols,
  extractZigSymbols,
  findBraceEnd,
  stripStringsAndCommentsC,
} from "./symbols_lang.mjs";

function sliceFnBodyLines(lines, startIdx, endIdx) {
  if (endIdx > startIdx) return lines.slice(startIdx + 1, endIdx + 1);
  const raw = lines[startIdx] || "";
  const brace = raw.indexOf("{");
  if (brace >= 0) return [raw.slice(brace + 1)];
  const arrow = raw.indexOf("=>");
  if (arrow >= 0) return [raw.slice(arrow + 2)];
  return [];
}

function extractRustSymbols(lines) {
  const mask = rustTestLineMask(lines);
  const symbols = [];
  const implStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (mask[i]) continue;
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw, "rust");

    while (implStack.length > 0 && braceDepth <= implStack[implStack.length - 1].depth) {
      implStack.pop();
    }

    const implMatch = raw.match(/^\s*(?:unsafe\s+)?impl\b([^{;]+)/);
    if (implMatch && cleaned.includes("{")) {
      const beforeWhere = implMatch[1].split(/\bwhere\b/)[0];
      const afterGen = stripLeadingGenerics(beforeWhere).trim();
      const forIdx = afterGen.search(/\bfor\b/);
      const targetStr = forIdx !== -1 ? afterGen.slice(forIdx + 3).trim() : afterGen;
      const typeName = targetStr.split("<")[0].trim().split("::").pop() || "";
      if (/^[A-Z][A-Za-z0-9_]*$/.test(typeName)) {
        implStack.push({ name: typeName, depth: braceDepth });
      }
    }

    const curParent = implStack.length > 0 ? implStack[implStack.length - 1].name : "";
    const fnMatch = raw.match(
      /^\s*(pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (fnMatch) {
      const endIdx = findBraceEnd(lines, i, { skipParens: true, language: "rust" });
      const vis = fnMatch[1] ? fnMatch[1].trim() : "priv";
      const sig = raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140);
      symbols.push({
        name: fnMatch[2],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis,
        sig,
        rawCalls: extractCallsFromBody(sliceFnBodyLines(lines, i, endIdx), "rust"),
      });
    } else if (braceDepth === 0) {
      const typeMatch = raw.match(/^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeMatch) {
        const endIdx = findBraceEnd(lines, i, { language: "rust" });
        symbols.push({
          name: typeMatch[3],
          kind: typeMatch[2] === "trait" ? "trait" : "type",
          parent: "",
          line: i + 1,
          endLine: endIdx + 1,
          vis: typeMatch[1] ? typeMatch[1].trim() : "priv",
          sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
          rawCalls: [],
        });
      }
    }

    for (const ch of cleaned) {
      if (ch === "{") braceDepth += 1;
      else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    }
  }
  return symbols;
}

function extractTsSymbols(lines) {
  const symbols = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const fnDecl = raw.match(/^\s*(export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
    if (fnDecl) {
      const endIdx = findBraceEnd(lines, i, { skipParens: true });
      const name = fnDecl[2];
      symbols.push({
        name,
        kind: /^[A-Z]/.test(name) ? "component" : "fn",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: fnDecl[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(sliceFnBodyLines(lines, i, endIdx), "typescript"),
      });
      continue;
    }

    const constFn = raw.match(
      /^\s*(export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=>/,
    );
    if (constFn) {
      const endIdx = findBraceEnd(lines, i, { afterArrow: true });
      const name = constFn[2];
      symbols.push({
        name,
        kind: /^[A-Z]/.test(name) ? "component" : "fn",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: constFn[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(sliceFnBodyLines(lines, i, endIdx), "typescript"),
      });
      continue;
    }

    const clsDecl = raw.match(/^\s*(export\s+(?:default\s+)?)?(class|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
    if (clsDecl) {
      const endIdx = clsDecl[2] === "type" ? i : findBraceEnd(lines, i);
      symbols.push({
        name: clsDecl[3],
        kind: clsDecl[2] === "class" ? "type" : "trait",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: clsDecl[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: clsDecl[2] === "class" ? extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "typescript") : [],
      });
    }
  }
  return symbols;
}

function extractGoSymbols(lines) {
  const symbols = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const fnMatch = raw.match(/^\s*func\s+(?:\([^)]*\*?([A-Za-z_][A-Za-z0-9_]*)\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (fnMatch) {
      const endIdx = findBraceEnd(lines, i, { skipParens: true, language: "rust" });
      const parent = fnMatch[1] || "";
      const name = fnMatch[2];
      symbols.push({
        name,
        kind: parent ? "method" : "fn",
        parent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: /^[A-Z]/.test(name) ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(sliceFnBodyLines(lines, i, endIdx), "go"),
      });
      continue;
    }
    const typeMatch = raw.match(/^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/);
    if (typeMatch) {
      const endIdx = findBraceEnd(lines, i);
      symbols.push({
        name: typeMatch[1],
        kind: typeMatch[2] === "interface" ? "trait" : "type",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: /^[A-Z]/.test(typeMatch[1]) ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
    }
  }
  return symbols;
}

function extractPythonSymbols(lines) {
  const symbols = [];
  let curClass = "";
  let classIndent = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    const indent = raw.match(/^(\s*)/)[1].length;
    if (curClass && indent <= classIndent) {
      curClass = "";
      classIndent = -1;
    }
    const clsMatch = raw.match(/^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (clsMatch) {
      curClass = clsMatch[2];
      classIndent = indent;
      symbols.push({
        name: curClass,
        kind: "type",
        parent: "",
        line: i + 1,
        endLine: i + 1,
        vis: curClass.startsWith("_") ? "priv" : "pub",
        sig: raw.trim().slice(0, 140),
        rawCalls: [],
      });
      continue;
    }
    const defMatch = raw.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (defMatch) {
      let endIdx = i;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (!lines[j].trim()) continue;
        const nextIndent = lines[j].match(/^(\s*)/)[1].length;
        if (nextIndent <= indent) break;
        endIdx = j;
      }
      const name = defMatch[2];
      symbols.push({
        name,
        kind: curClass && indent > classIndent ? "method" : "fn",
        parent: curClass && indent > classIndent ? curClass : "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: name.startsWith("_") ? "priv" : "pub",
        sig: raw.trim().slice(0, 140),
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "python"),
      });
    }
  }
  return symbols;
}

export function extractFileSymbols(repoRoot, relPath, language, { includeSketches = false } = {}) {
  if (language === "cargo") return [];
  const absPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(absPath)) return [];
  const rawText = fs.readFileSync(absPath, "utf8");
  const lines = splitLines(rawText);
  let symbols = [];
  if (language === "rust") symbols = extractRustSymbols(lines);
  else if (language === "typescript") symbols = extractTsSymbols(lines);
  else if (language === "go") symbols = extractGoSymbols(lines);
  else if (language === "python") symbols = extractPythonSymbols(lines);
  else if (language === "java") symbols = extractJavaSymbols(lines);
  else if (language === "kotlin") symbols = extractKotlinSymbols(lines);
  else if (language === "csharp") symbols = extractCSharpSymbols(lines);
  else if (language === "c" || language === "cpp") symbols = extractCFamilySymbols(lines, language);
  else if (language === "ruby") symbols = extractRubySymbols(lines);
  else if (language === "php") symbols = extractPhpSymbols(lines);
  else if (language === "swift") symbols = extractSwiftSymbols(lines);
  else if (language === "zig") symbols = extractZigSymbols(lines);

  if (!includeSketches || symbols.length === 0) return symbols;
  const codeLines = splitLines(stripCommentsPreserveLines(rawText, language, { blankStrings: true }));
  return symbols.map((sym) => {
    const loc = Math.max(1, (sym.endLine || sym.line) - sym.line + 1);
    if (sym.kind === "type" || sym.kind === "trait") return { ...sym, loc };
    const bodyText = codeLines.slice(Math.max(0, sym.line - 1), Math.min(codeLines.length, sym.endLine || sym.line)).join("\n");
    const sketch = computeStructuralSketch(bodyText, language);
    return {
      ...sym,
      loc,
      token_count: sketch.token_count,
      shingles: sketch.shingles,
    };
  });
}

/**
 * Resolve extracted raw calls into deduplicated [fromSymId, toSymId] edges.
 */
export function resolveCallEdges(symbols, fileMetaList, fileOutboundMap) {
  const byFile = new Map();
  const byDir = new Map();
  const byComp = new Map();

  for (const sym of symbols) {
    if (sym.kind === "type" || sym.kind === "trait") continue;
    const fList = byFile.get(sym.fileId) || [];
    fList.push(sym);
    byFile.set(sym.fileId, fList);

    const fm = fileMetaList[sym.fileId];
    const dMap = byDir.get(fm.dir) || new Map();
    const dArr = dMap.get(sym.name) || [];
    dArr.push(sym);
    dMap.set(sym.name, dArr);
    byDir.set(fm.dir, dMap);

    const cMap = byComp.get(fm.component) || new Map();
    const cArr = cMap.get(sym.name) || [];
    cArr.push(sym);
    cMap.set(sym.name, cArr);
    byComp.set(fm.component, cMap);
  }

  const edgeSet = new Set();
  const edges = [];

  for (const sym of symbols) {
    if (!sym.rawCalls || sym.rawCalls.length === 0) continue;
    const fm = fileMetaList[sym.fileId];
    const sameFileSyms = byFile.get(sym.fileId) || [];
    const importedFileIds = fileOutboundMap.get(sym.fileId) || [];
    const dirMap = byDir.get(fm.dir);
    const compMap = byComp.get(fm.component);

    for (const token of sym.rawCalls) {
      const dotIdx = token.indexOf(".");
      const qual = dotIdx !== -1 ? token.slice(0, dotIdx) : "";
      const name = dotIdx !== -1 ? token.slice(dotIdx + 1) : token;
      if (!name) continue;

      let target = null;

      // 1. Same file (prefer same parent for self/this.method())
      if (qual === "self" || qual === "Self" || qual === "this") {
        target = sameFileSyms.find((s) => s.id !== sym.id && s.name === name && s.parent === sym.parent)
          || sameFileSyms.find((s) => s.id !== sym.id && s.name === name);
      } else if (!qual) {
        target = sameFileSyms.find((s) => s.id !== sym.id && s.name === name);
      }

      // 2. Directly imported files
      if (!target && importedFileIds.length > 0) {
        const matches = [];
        for (const impFid of importedFileIds) {
          for (const cand of byFile.get(impFid) || []) {
            if (cand.name !== name) continue;
            if (qual && qual !== "self" && qual !== "this") {
              const candFileStem = path.posix.basename(fileMetaList[impFid].path).replace(/\.[^.]+$/, "");
              if (cand.parent === qual || candFileStem === qual) {
                matches.unshift(cand);
                continue;
              }
            }
            matches.push(cand);
          }
        }
        if (matches.length === 1 || (matches.length > 1 && qual)) {
          target = matches[0];
        }
      }

      // 3. Same-directory sibling (e.g. Rust `impl`, Go package siblings, C headers, Swift module files)
      if (!target && dirMap) {
        const cands = (dirMap.get(name) || []).filter((s) => s.id !== sym.id);
        if (cands.length === 1) {
          target = cands[0];
        } else if (cands.length > 1 && sym.parent && (qual === "self" || qual === "Self" || qual === "this")) {
          target = cands.find((s) => s.parent === sym.parent) || null;
        }
      }

      // 4. Component-unique non-common symbol name
      if (!target && !COMMON_NAMES.has(name) && compMap) {
        const cands = (compMap.get(name) || []).filter((s) => s.id !== sym.id);
        if (cands.length === 1) target = cands[0];
      }

      if (target && target.id !== sym.id) {
        const key = `${sym.id}:${target.id}`;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          edges.push([sym.id, target.id]);
        }
      }
    }
  }

  return edges;
}
