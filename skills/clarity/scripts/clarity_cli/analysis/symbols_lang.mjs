/**
 * Shared symbol-extraction utilities and extractors for Java, Kotlin, C#, C, C++,
 * Ruby, PHP, Swift, and Zig.
 */

import { zigTestLineMask } from "./analyzers_lang.mjs";

export const COMMON_NAMES = new Set([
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
  "else", "try", "finally", "throw", "using", "foreach", "lock", "when", "guard", "defer",
  "echo", "isset", "empty", "unset", "array", "count", "require", "include", "puts",
]);

const CONTROL_KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "else", "do", "return", "sizeof", "typeof",
  "using", "foreach", "lock", "fixed", "checked", "unchecked", "synchronized", "when",
  "guard", "try", "finally", "throw", "new", "delete", "case", "default", "elif", "unless",
]);

export function stripStringsAndCommentsC(line) {
  return line
    .replace(/\/\/.*/g, "")
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
}

function stripLineCommentForLang(raw, language) {
  if (language === "python" || language === "ruby") {
    return raw
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""')
      .replace(/#.*/, "");
  }
  if (language === "php") {
    return stripStringsAndCommentsC(raw).replace(/#.*/, "");
  }
  return stripStringsAndCommentsC(raw);
}

export function extractCallsFromBody(bodyLines, language) {
  const calls = new Set();
  for (const raw of bodyLines) {
    const line = stripLineCommentForLang(raw, language);
    for (const m of line.matchAll(/(?:(\$?[A-Za-z_][A-Za-z0-9_]*)\s*(?:::|->|\.)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:::<[^>]*>)?\s*\(/g)) {
      const qual = (m[1] || "").replace(/^\$/, "");
      const name = m[2];
      if (!name || name.length < 2) continue;
      if (CONTROL_KEYWORDS.has(name)) continue;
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

export function findBraceEnd(lines, startIdx, { skipParens = false, afterArrow = false } = {}) {
  let depth = 0;
  let parenDepth = 0;
  let sawOpen = false;
  let sawParams = !skipParens;
  let sawArrow = !afterArrow;

  for (let i = startIdx; i < lines.length; i += 1) {
    const cleaned = stripStringsAndCommentsC(lines[i]);
    for (let j = 0; j < cleaned.length; j += 1) {
      const ch = cleaned[j];
      if (!sawOpen) {
        if (ch === "(") {
          parenDepth += 1;
          sawParams = true;
          continue;
        }
        if (ch === ")" && parenDepth > 0) {
          parenDepth -= 1;
          continue;
        }
        if (parenDepth > 0) continue;
        if (!sawArrow) {
          if (ch === "=" && cleaned[j + 1] === ">") {
            sawArrow = true;
            j += 1;
          }
          continue;
        }
      }
      if (ch === "{") {
        if (!sawOpen && !sawParams && skipParens) continue;
        depth += 1;
        sawOpen = true;
      } else if (ch === "}") {
        if (!sawOpen) continue;
        depth -= 1;
        if (depth <= 0) return i;
      }
    }
    if (!sawOpen && sawArrow && parenDepth === 0 && cleaned.includes(";")) return i;
  }
  return Math.min(startIdx + 1, lines.length - 1);
}

function updateBraceDepth(cleaned, braceDepth) {
  let d = braceDepth;
  for (const ch of cleaned) {
    if (ch === "{") d += 1;
    else if (ch === "}") d = Math.max(0, d - 1);
  }
  return d;
}

function extractVisibility(prefix, defaultVis = "priv") {
  if (!prefix) return defaultVis;
  if (/\b(?:public|open)\b/.test(prefix)) return "pub";
  if (/\b(?:protected|internal)\b/.test(prefix)) return "pub(crate)";
  if (/\b(?:private|fileprivate)\b/.test(prefix)) return "priv";
  return defaultVis;
}

// --- Java & C# (brace-scoped class/method languages) ------------------------

function extractBraceOopSymbols(lines, language, { typeRe, methodRe, defaultVis = "priv" }) {
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);

    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(typeRe);
    if (tMatch) {
      const kindWord = tMatch[2];
      const name = tMatch[3];
      const endIdx = findBraceEnd(lines, i);
      symbols.push({
        name,
        kind: kindWord === "interface" || kindWord === "protocol" ? "trait" : "type",
        parent: typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: extractVisibility(tMatch[1], defaultVis),
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
      if (cleaned.includes("{") && !cleaned.trimEnd().endsWith("}")) {
        typeStack.push({ name, depth: braceDepth });
      }
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
    const parentDepth = typeStack.length > 0 ? typeStack[typeStack.length - 1].depth + 1 : 0;
    if (curParent && braceDepth === parentDepth) {
      const mMatch = cleaned.match(methodRe);
      if (mMatch) {
        const name = mMatch[2];
        if (name && !CONTROL_KEYWORDS.has(name) && name !== curParent) {
          const isAbstract = cleaned.trimEnd().endsWith(";") && !cleaned.includes("{") && !cleaned.includes("=>");
          const endIdx = isAbstract
            ? i
            : cleaned.includes("=>") && !cleaned.includes("{")
              ? i
              : findBraceEnd(lines, i, { skipParens: true });
          const bodySlice = endIdx === i ? [raw] : lines.slice(i + 1, endIdx + 1);
          symbols.push({
            name,
            kind: "method",
            parent: curParent,
            line: i + 1,
            endLine: endIdx + 1,
            vis: extractVisibility(mMatch[1], defaultVis),
            sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
            rawCalls: isAbstract ? [] : extractCallsFromBody(bodySlice, language),
          });
        }
      }
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}

export function extractJavaSymbols(lines) {
  return extractBraceOopSymbols(lines, "java", {
    typeRe: /^\s*((?:(?:public|protected|private|abstract|final|static|sealed|non-sealed)\s+)*)(class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    methodRe: /^\s*((?:(?:public|protected|private|static|final|abstract|synchronized|native|default)\s+)*)(?:<[^>]+>\s+)?(?:[A-Za-z_][A-Za-z0-9_<>,.\[\]?]*\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
    defaultVis: "pub(crate)",
  });
}

export function extractCSharpSymbols(lines) {
  return extractBraceOopSymbols(lines, "csharp", {
    typeRe: /^\s*((?:(?:public|protected|private|internal|abstract|sealed|static|partial|readonly|ref)\s+)*)(class|interface|struct|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    methodRe: /^\s*((?:(?:public|protected|private|internal|static|virtual|override|abstract|async|sealed|extern|partial|new)\s+)+)(?:[A-Za-z_][A-Za-z0-9_<>,.\[\]?]*\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*\(/,
    defaultVis: "priv",
  });
}

// --- Kotlin -----------------------------------------------------------------

export function extractKotlinSymbols(lines) {
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);
    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(
      /^\s*((?:(?:public|private|protected|internal|open|abstract|sealed|data|enum|value|inline|inner|companion)\s+)*)(class|interface|object)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (tMatch) {
      const name = tMatch[3];
      const endIdx = cleaned.includes("{") ? findBraceEnd(lines, i) : i;
      symbols.push({
        name,
        kind: tMatch[2] === "interface" ? "trait" : "type",
        parent: typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: extractVisibility(tMatch[1], "pub"),
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
      if (cleaned.includes("{") && !cleaned.trimEnd().endsWith("}")) {
        typeStack.push({ name, depth: braceDepth });
      }
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const fMatch = cleaned.match(
      /^\s*((?:(?:public|private|protected|internal|override|open|abstract|suspend|inline|tailrec|operator|infix|external)\s+)*)fun\s+(?:<[^>]+>\s+)?(?:[A-Za-z_][A-Za-z0-9_.<>?]*\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
    );
    if (fMatch) {
      const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
      const isExprBody = !cleaned.includes("{") && cleaned.includes("=");
      const endIdx = isExprBody ? i : findBraceEnd(lines, i, { skipParens: true });
      const bodySlice = endIdx === i ? [raw] : lines.slice(i + 1, endIdx + 1);
      symbols.push({
        name: fMatch[2],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: extractVisibility(fMatch[1], "pub"),
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(bodySlice, "kotlin"),
      });
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}

// --- C & C++ ----------------------------------------------------------------

function hasDefinitionBraceSoon(lines, startIdx) {
  let parenDepth = 0;
  let sawParen = false;
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 6); i += 1) {
    const cleaned = stripStringsAndCommentsC(lines[i]);
    for (const ch of cleaned) {
      if (ch === "(") {
        parenDepth += 1;
        sawParen = true;
      } else if (ch === ")" && parenDepth > 0) {
        parenDepth -= 1;
      } else if (sawParen && parenDepth === 0) {
        if (ch === "{") return true;
        if (ch === ";") return false;
      }
    }
  }
  return false;
}

export function extractCFamilySymbols(lines, language) {
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);
    if (cleaned.trimStart().startsWith("#")) continue;

    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(/^\s*(?:typedef\s+)?(struct|class|enum(?:\s+class)?)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (tMatch && cleaned.includes("{") && !cleaned.trimEnd().endsWith(";")) {
      const name = tMatch[2];
      const endIdx = findBraceEnd(lines, i);
      symbols.push({
        name,
        kind: "type",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: "pub",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
      typeStack.push({ name, depth: braceDepth });
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
    const allowedDepth = curParent ? typeStack[typeStack.length - 1].depth + 1 : 0;
    if (braceDepth === allowedDepth) {
      const fnMatch = cleaned.match(
        /^\s*(?:(?:static|inline|extern|virtual|constexpr|consteval|explicit|friend|unsigned|signed|const|volatile)\s+)*[A-Za-z_][A-Za-z0-9_:<>*&\s]*?\b(?:([A-Za-z_][A-Za-z0-9_]*)::)?([A-Za-z_~][A-Za-z0-9_]*)\s*\(/,
      );
      if (fnMatch) {
        const qualParent = fnMatch[1] || curParent;
        const name = fnMatch[2];
        if (name && !CONTROL_KEYWORDS.has(name) && !name.startsWith("~") && hasDefinitionBraceSoon(lines, i)) {
          const endIdx = findBraceEnd(lines, i, { skipParens: true });
          const isStatic = /^\s*static\b/.test(cleaned);
          symbols.push({
            name,
            kind: qualParent ? "method" : "fn",
            parent: qualParent,
            line: i + 1,
            endLine: endIdx + 1,
            vis: isStatic ? "priv" : "pub",
            sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
            rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), language),
          });
        }
      }
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}

// --- Ruby -------------------------------------------------------------------

const RUBY_BLOCK_OPEN_RE = /^\s*(?:class|module|def|if|unless|case|while|until|for|begin)\b|\bdo\s*(?:\|[^|]*\|)?\s*$/;

function findRubyEnd(lines, startIdx) {
  let depth = 1;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const cleaned = stripLineCommentForLang(lines[i], "ruby").trim();
    if (!cleaned) continue;
    if (/^end\b/.test(cleaned)) {
      depth -= 1;
      if (depth <= 0) return i;
    } else if (RUBY_BLOCK_OPEN_RE.test(cleaned) && !/\bend\s*$/.test(cleaned)) {
      depth += 1;
    }
  }
  return Math.min(startIdx + 1, lines.length - 1);
}

export function extractRubySymbols(lines) {
  const symbols = [];
  const scopeStack = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripLineCommentForLang(raw, "ruby");
    const indent = raw.match(/^(\s*)/)[1].length;

    while (scopeStack.length > 0 && i > scopeStack[scopeStack.length - 1].endIdx) {
      scopeStack.pop();
    }

    const clsMatch = cleaned.match(/^\s*(class|module)\s+([A-Za-z_][A-Za-z0-9_:]*)/);
    if (clsMatch) {
      const endIdx = findRubyEnd(lines, i);
      const name = clsMatch[2].split("::").pop();
      symbols.push({
        name,
        kind: "type",
        parent: scopeStack.length > 0 ? scopeStack[scopeStack.length - 1].name : "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: "pub",
        sig: raw.trim().slice(0, 140),
        rawCalls: [],
      });
      scopeStack.push({ name, endIdx, indent });
      continue;
    }

    const defMatch = cleaned.match(/^\s*def\s+(?:self\.)?([A-Za-z_][A-Za-z0-9_?!]*)/);
    if (defMatch) {
      const isSingleLine = /\s=\s/.test(cleaned) || /\bend\s*$/.test(cleaned.trim());
      const endIdx = isSingleLine ? i : findRubyEnd(lines, i);
      const curParent = scopeStack.length > 0 ? scopeStack[scopeStack.length - 1].name : "";
      const bodySlice = endIdx === i ? [raw] : lines.slice(i + 1, endIdx);
      symbols.push({
        name: defMatch[1],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: defMatch[1].startsWith("_") ? "priv" : "pub",
        sig: raw.trim().slice(0, 140),
        rawCalls: extractCallsFromBody(bodySlice, "ruby"),
      });
    }
  }
  return symbols;
}

// --- PHP --------------------------------------------------------------------

export function extractPhpSymbols(lines) {
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripLineCommentForLang(raw, "php");
    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(
      /^\s*((?:(?:abstract|final|readonly)\s+)*)(class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (tMatch) {
      const name = tMatch[3];
      const endIdx = findBraceEnd(lines, i);
      symbols.push({
        name,
        kind: tMatch[2] === "interface" || tMatch[2] === "trait" ? "trait" : "type",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: "pub",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
      if (cleaned.includes("{") && !cleaned.trimEnd().endsWith("}")) {
        typeStack.push({ name, depth: braceDepth });
      }
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const fnMatch = cleaned.match(
      /^\s*((?:(?:public|protected|private|static|final|abstract)\s+)*)function\s+&?([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
    );
    if (fnMatch) {
      const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
      const isAbstract = cleaned.trimEnd().endsWith(";") && !cleaned.includes("{");
      const endIdx = isAbstract ? i : findBraceEnd(lines, i, { skipParens: true });
      symbols.push({
        name: fnMatch[2],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: extractVisibility(fnMatch[1], "pub"),
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: isAbstract ? [] : extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "php"),
      });
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}

// --- Swift ------------------------------------------------------------------

export function extractSwiftSymbols(lines) {
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);
    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(
      /^\s*((?:(?:public|open|internal|private|fileprivate|final|indirect|actor)\s+)*)(class|struct|enum|protocol|actor|extension)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (tMatch) {
      const kindWord = tMatch[2];
      const name = tMatch[3];
      const endIdx = findBraceEnd(lines, i);
      if (kindWord !== "extension") {
        symbols.push({
          name,
          kind: kindWord === "protocol" ? "trait" : "type",
          parent: typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "",
          line: i + 1,
          endLine: endIdx + 1,
          vis: extractVisibility(tMatch[1], "pub(crate)"),
          sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
          rawCalls: [],
        });
      }
      if (cleaned.includes("{") && !cleaned.trimEnd().endsWith("}")) {
        typeStack.push({ name, depth: braceDepth });
      }
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const fMatch = cleaned.match(
      /^\s*((?:(?:public|open|internal|private|fileprivate|static|class|override|mutating|nonmutating|final)\s+)*)func\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*\(/,
    );
    if (fMatch) {
      const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
      const hasBody = cleaned.includes("{") || hasDefinitionBraceSoon(lines, i);
      const endIdx = hasBody ? findBraceEnd(lines, i, { skipParens: true }) : i;
      symbols.push({
        name: fMatch[2],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: extractVisibility(fMatch[1], "pub(crate)"),
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: hasBody ? extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "swift") : [],
      });
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}

// --- Zig --------------------------------------------------------------------

export function extractZigSymbols(lines) {
  const mask = zigTestLineMask(lines);
  const symbols = [];
  const typeStack = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (mask[i]) continue;
    const raw = lines[i];
    const cleaned = stripStringsAndCommentsC(raw);
    while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].depth) {
      typeStack.pop();
    }

    const tMatch = cleaned.match(
      /^\s*(pub\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:packed\s+|extern\s+)?(struct|enum|union)\b/,
    );
    if (tMatch && cleaned.includes("{")) {
      const name = tMatch[2];
      const endIdx = findBraceEnd(lines, i);
      symbols.push({
        name,
        kind: "type",
        parent: "",
        line: i + 1,
        endLine: endIdx + 1,
        vis: tMatch[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: [],
      });
      if (!cleaned.trimEnd().endsWith("};")) {
        typeStack.push({ name, depth: braceDepth });
      }
      braceDepth = updateBraceDepth(cleaned, braceDepth);
      continue;
    }

    const fnMatch = cleaned.match(/^\s*(pub\s+)?(?:(?:export|extern|inline|noinline)\s+)*fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (fnMatch) {
      const curParent = typeStack.length > 0 ? typeStack[typeStack.length - 1].name : "";
      const endIdx = findBraceEnd(lines, i, { skipParens: true });
      symbols.push({
        name: fnMatch[2],
        kind: curParent ? "method" : "fn",
        parent: curParent,
        line: i + 1,
        endLine: endIdx + 1,
        vis: fnMatch[1] ? "pub" : "priv",
        sig: raw.trim().replace(/\s*\{\s*$/, "").slice(0, 140),
        rawCalls: extractCallsFromBody(lines.slice(i + 1, endIdx + 1), "zig"),
      });
    }

    braceDepth = updateBraceDepth(cleaned, braceDepth);
  }
  return symbols;
}
