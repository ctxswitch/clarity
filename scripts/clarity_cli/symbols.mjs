/**
 * Lightweight polyglot symbol & call-site extractor for interactive code-path visualization.
 * Supports Rust, TypeScript/JS, Go, and Python without external parsers or LSPs.
 */

import fs from "node:fs";
import path from "node:path";

const RUST_CFG_TEST_RE = /#\[\s*cfg\s*\([^)]*\btest\b[^)]*\)\s*\]/;
const RUST_STR_OR_COMMENT_RE = /"(?:\\.|[^"\\])*"|\/\/.*/g;

// Generic/ubiquitous call names excluded from heuristic cross-file name fallback
const COMMON_NAMES = new Set([
  "new", "default", "from", "into", "clone", "fmt", "drop", "eq", "ne", "cmp", "hash",
  "get", "set", "len", "is_empty", "push", "pop", "insert", "remove", "clear", "iter",
  "map", "filter", "collect", "unwrap", "expect", "ok", "err", "some", "none", "run",
  "start", "stop", "init", "close", "open", "read", "write", "flush", "sync", "send",
  "recv", "next", "parse", "build", "create", "update", "delete", "list", "check",
  "validate", "handle", "process", "apply", "call", "render", "toString", "valueOf",
  "useState", "useEffect", "useMemo", "useCallback", "useRef", "useContext", "main",
  "if", "for", "while", "match", "switch", "catch", "return", "sizeof", "typeof",
  "async", "await", "super", "self", "this", "print", "println", "eprintln", "format",
  "vec", "assert", "assert_eq", "assert_ne", "debug", "info", "warn", "error", "trace",
]);

function splitLines(text) {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function rustTestMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let pendingCfg = false;
  let depth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = lines[i].replace(RUST_STR_OR_COMMENT_RE, "");
    const opens = (cleaned.match(/\{/g) || []).length;
    const closes = (cleaned.match(/\}/g) || []).length;
    if (depth > 0) {
      mask[i] = true;
      depth = Math.max(0, depth + opens - closes);
      continue;
    }
    if (RUST_CFG_TEST_RE.test(cleaned)) pendingCfg = true;
    if (pendingCfg) {
      mask[i] = true;
      if (opens > 0) {
        depth = Math.max(0, opens - closes);
        pendingCfg = false;
      } else if (cleaned.includes(";") && !cleaned.trimStart().startsWith("#[")) {
        pendingCfg = false;
      }
    }
  }
  return mask;
}

function stripStringsAndCommentsC(line) {
  return line
    .replace(/\/\/.*/g, "")
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
}

function stripLeadingGenerics(str) {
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

function extractCallsFromBody(bodyLines, language) {
  const calls = new Set();
  for (const raw of bodyLines) {
    const line = language === "python" ? raw.replace(/#.*/, "") : stripStringsAndCommentsC(raw);
    for (const m of line.matchAll(/(?:([A-Za-z_][A-Za-z0-9_]*)\s*(?:::|\.)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:::<[^>]*>)?\s*\(/g)) {
      const qual = m[1] || "";
      const name = m[2];
      if (!name || name.length < 2) continue;
      if (COMMON_NAMES.has(name) && !qual) continue;
      calls.add(qual ? `${qual}.${name}` : name);
    }
    if (language === "typescript") {
      for (const m of line.matchAll(/<([A-Z][A-Za-z0-9_]*)\b/g)) {
        calls.add(m[1]);
      }
    }
  }
  return [...calls];
}

function findBraceEnd(lines, startIdx) {
  let depth = 0;
  let sawOpen = false;
  for (let i = startIdx; i < lines.length; i += 1) {
    const cleaned = stripStringsAndCommentsC(lines[i]);
    for (const ch of cleaned) {
      if (ch === "{") {
        depth += 1;
        sawOpen = true;
      } else if (ch === "}") {
        depth -= 1;
        if (sawOpen && depth <= 0) return i;
      }
    }
    if (!sawOpen && cleaned.includes(";")) return i;
  }
  return Math.min(startIdx + 1, lines.length - 1);
}

function extractRustSymbols(lines) {
  const mask = rustTestMask(lines);
  const symbols = [];
  const implStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (mask[i]) continue;
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);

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
      const endIdx = findBraceEnd(lines, i);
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
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "rust"),
      });
    } else if (braceDepth === 0) {
      const typeMatch = raw.match(/^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeMatch) {
        const endIdx = findBraceEnd(lines, i);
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
      const endIdx = findBraceEnd(lines, i);
      const name = fnDecl[2];
      symbols.push({
        name,
        kind: /^[A-Z]/.test(name) ? "component" : "fn",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: fnDecl[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "typescript"),
      });
      continue;
    }

    const constFn = raw.match(
      /^\s*(export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=>/,
    );
    if (constFn) {
      const endIdx = findBraceEnd(lines, i);
      const name = constFn[2];
      symbols.push({
        name,
        kind: /^[A-Z]/.test(name) ? "component" : "fn",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: constFn[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "typescript"),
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
      const endIdx = findBraceEnd(lines, i);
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
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "go"),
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

export function extractFileSymbols(repoRoot, relPath, language) {
  if (language === "cargo") return [];
  const absPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(absPath)) return [];
  const lines = splitLines(fs.readFileSync(absPath, "utf8"));
  if (language === "rust") return extractRustSymbols(lines);
  if (language === "typescript") return extractTsSymbols(lines);
  if (language === "go") return extractGoSymbols(lines);
  if (language === "python") return extractPythonSymbols(lines);
  return [];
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

      // 1. Same file (prefer same parent for self.method())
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

      // 3. Same-directory sibling (e.g. Rust `impl ZplFs` split across files or Go package siblings)
      if (!target && dirMap) {
        const cands = (dirMap.get(name) || []).filter((s) => s.id !== sym.id);
        if (cands.length === 1) {
          target = cands[0];
        } else if (cands.length > 1 && sym.parent && (qual === "self" || qual === "Self")) {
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
