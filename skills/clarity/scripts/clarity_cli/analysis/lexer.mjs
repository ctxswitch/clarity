/**
 * Comment- and string-safe 13-language lexical utilities.
 * Handles Rust lifetimes ('a, 'static), Rust char/byte-char literals (b'"'),
 * Rust raw strings (r#"..."#), nested block comments, Python triple-quoted strings,
 * and JS/TS template literals without corrupting line numbers.
 */

const HASH_COMMENT_LANGS = new Set(["python", "ruby"]);

export function stripCommentsPreserveLines(text, language, { blankStrings = true } = {}) {
  const isHash = HASH_COMMENT_LANGS.has(language);
  const isPhp = language === "php";
  const isRust = language === "rust";
  const out = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    const ch = text[i];
    const next = text[i + 1];

    if ((isHash || isPhp) && ch === "#") {
      if (isPhp && next === "[") {
        out.push(ch);
        i += 1;
        continue;
      }
      while (i < len && text[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    if (!isHash && ch === "/" && next === "/") {
      while (i < len && text[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    if (!isHash && ch === "/" && next === "*") {
      const nested = isRust || language === "swift" || language === "kotlin";
      let depth = 1;
      out.push(" ", " ");
      i += 2;
      while (i < len && depth > 0) {
        if (nested && text[i] === "/" && text[i + 1] === "*") {
          depth += 1;
          out.push(" ", " ");
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth -= 1;
          out.push(" ", " ");
          i += 2;
        } else {
          out.push(text[i] === "\n" ? "\n" : " ");
          i += 1;
        }
      }
      continue;
    }

    if (isRust && (ch === "r" || (ch === "b" && next === "r"))) {
      const rStart = ch === "b" ? i + 1 : i;
      let j = rStart + 1;
      if (j < len && (text[j] === '"' || text[j] === "#")) {
        let hashes = 0;
        while (j < len && text[j] === "#") {
          hashes += 1;
          j += 1;
        }
        if (j < len && text[j] === '"') {
          for (let k = i; k <= j; k += 1) out.push(blankStrings ? " " : text[k]);
          i = j + 1;
          while (i < len) {
            if (text[i] === '"') {
              let match = true;
              for (let h = 0; h < hashes; h += 1) {
                if (text[i + 1 + h] !== "#") {
                  match = false;
                  break;
                }
              }
              if (match) {
                for (let k = 0; k <= hashes; k += 1) out.push(blankStrings ? " " : text[i + k]);
                i += hashes + 1;
                break;
              }
            }
            out.push(text[i] === "\n" ? "\n" : blankStrings ? " " : text[i]);
            i += 1;
          }
          continue;
        }
      }
    }

    // Rust char & byte-char literals ('x', b'x', '\'', '"', b'"', '\x7f', '\u{1F600}')
    // Distinguish from lifetimes ('a, 'static) by requiring a valid closing single-quote.
    if (isRust && (ch === "'" || (ch === "b" && next === "'" && (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1]))))) {
      const qIdx = ch === "b" ? i + 1 : i;
      let endQ = -1;
      if (text[qIdx + 1] === "\\" && qIdx + 2 < len) {
        let k = qIdx + 2;
        if (text[k] === "x") k += 3;
        else if (text[k] === "u" && text[k + 1] === "{") {
          const closeBrace = text.indexOf("}", k + 2);
          k = closeBrace > k && closeBrace - k <= 10 ? closeBrace + 1 : -1;
        } else {
          k += 1;
        }
        if (k > 0 && text[k] === "'") endQ = k;
      } else if (qIdx + 2 < len && text[qIdx + 1] !== "\n" && text[qIdx + 1] !== "'" && text[qIdx + 2] === "'") {
        endQ = qIdx + 2;
      }
      if (endQ > qIdx) {
        for (let k = i; k <= endQ; k += 1) {
          if (blankStrings && k > qIdx && k < endQ) out.push(" ");
          else out.push(text[k]);
        }
        i = endQ + 1;
        continue;
      }
    }

    if (language === "python" && (ch === '"' || ch === "'") && text[i + 1] === ch && text[i + 2] === ch) {
      const q = ch;
      out.push(blankStrings ? " " : q, blankStrings ? " " : q, blankStrings ? " " : q);
      i += 3;
      while (i < len) {
        if (text[i] === "\\" && i + 1 < len) {
          out.push(blankStrings ? " " : text[i], text[i + 1] === "\n" ? "\n" : blankStrings ? " " : text[i + 1]);
          i += 2;
          continue;
        }
        if (text[i] === q && text[i + 1] === q && text[i + 2] === q) {
          out.push(blankStrings ? " " : q, blankStrings ? " " : q, blankStrings ? " " : q);
          i += 3;
          break;
        }
        out.push(text[i] === "\n" ? "\n" : blankStrings ? " " : text[i]);
        i += 1;
      }
      continue;
    }

    if (ch === '"' || ch === "`" || (ch === "'" && !isRust)) {
      const quote = ch;
      out.push(quote);
      i += 1;
      while (i < len) {
        const c = text[i];
        if (c === "\\" && quote !== "`" && i + 1 < len) {
          out.push(blankStrings ? " " : c, text[i + 1] === "\n" ? "\n" : blankStrings ? " " : text[i + 1]);
          i += 2;
          continue;
        }
        if (c === quote) {
          out.push(quote);
          i += 1;
          break;
        }
        out.push(c === "\n" ? "\n" : blankStrings ? " " : c);
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}
