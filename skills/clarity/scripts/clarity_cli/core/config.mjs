/**
 * Repository discovery, glob matching, and .clarity/boundaries.json loading.
 */

import fs from "node:fs";
import path from "node:path";

export const DEFAULT_IGNORE_PATHS = [
  ".git/**",
  ".clarity/**",
  ".agents/**",
  ".gemini/**",
  "**/target/**",
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.venv/**",
  "**/__pycache__/**",
  "**/generated/**",
];

export function writeJsonAtomic(filePath, data, { compact = false } = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  const serialized = compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, `${serialized}\n`, "utf8");
  fs.renameSync(tmp, filePath);
}

export function updateBoundariesConfig(cfg, mutator) {
  if (!cfg.exists) return null;
  const raw = JSON.parse(fs.readFileSync(cfg.configPath, "utf8"));
  const result = mutator(raw);
  writeJsonAtomic(cfg.configPath, raw);
  return { raw, result };
}

export function normalizeRelPath(p) {
  let norm = String(p).replace(/\\/g, "/").replace(/^\.\//, "");
  while (norm.includes("//")) norm = norm.replace("//", "/");
  return norm;
}

export function findRepoRoot(startDir) {
  const cwd = path.resolve(startDir || process.cwd());
  let cur = cwd;
  while (true) {
    if (fs.existsSync(path.join(cur, ".clarity")) || fs.existsSync(path.join(cur, ".git"))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return cwd;
    cur = parent;
  }
}

function escapeRegex(ch) {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const _globCache = new Map();

function globToRegex(pattern) {
  const norm = normalizeRelPath(pattern);
  const cached = _globCache.get(norm);
  if (cached) return cached;

  let out = "^";
  for (let i = 0; i < norm.length; i += 1) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        if (norm[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escapeRegex(ch);
    }
  }
  out += "$";
  const regex = new RegExp(out);
  _globCache.set(norm, regex);
  return regex;
}

export function globMatch(filePath, pattern) {
  const normPath = normalizeRelPath(filePath);
  let normPat = normalizeRelPath(pattern);
  if (normPat.endsWith("/")) normPat += "**";
  return globToRegex(normPat).test(normPath);
}

function patternSpecificity(pattern) {
  const norm = normalizeRelPath(pattern);
  const concreteParts = norm
    .split("/")
    .filter((seg) => seg && !seg.includes("*") && !seg.includes("?"));
  const stars = (norm.match(/\*/g) || []).length;
  return concreteParts.length * 100 - stars;
}

export function loadBoundaries(repoRootOverride, configPathOverride) {
  const repoRoot = findRepoRoot(repoRootOverride);
  const envCfg = process.env.CLARITY_CONFIG;
  const resolvedOverride = configPathOverride || envCfg;
  const configPath = resolvedOverride
    ? path.resolve(repoRoot, resolvedOverride)
    : path.join(repoRoot, ".clarity", "boundaries.json");
  const exists = fs.existsSync(configPath) && fs.statSync(configPath).isFile();

  let raw = {};
  if (exists) {
    raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  }

  const ignorePaths = Array.isArray(raw.ignore_paths)
    ? raw.ignore_paths.map(String)
    : [...DEFAULT_IGNORE_PATHS];
  for (const builtIn of [".git/**", ".clarity/**"]) {
    if (!ignorePaths.includes(builtIn)) ignorePaths.push(builtIn);
  }

  const components = (Array.isArray(raw.components) ? raw.components : []).map((c) => ({
    name: String(c.name),
    paths: (c.paths || []).map(String),
    owns: String(c.owns || ""),
    must_not_know: String(c.must_not_know || ""),
    forbid_imports: (c.forbid_imports || []).map(String),
    module_prefixes: (c.module_prefixes || []).map(String),
    entrypoints: (c.entrypoints || []).map(String),
  }));

  const slugify = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const rules = (Array.isArray(raw.rules) ? raw.rules : []).map((r) => {
    const name = String(r.name || "").trim();
    const id = String(r.id || slugify(name)).trim();
    const appliesTo = Array.isArray(r.applies_to) ? r.applies_to.map(String) : [];
    return {
      id,
      name,
      statement: String(r.statement || "").trim(),
      applies_to: appliesTo,
    };
  });

  const waivers = (Array.isArray(raw.waivers) ? raw.waivers : []).map((w) => ({
    id: String(w.id || ""),
    rule: String(w.rule),
    target: String(w.target),
    reason: String(w.reason || ""),
    match: String(w.match || ""),
    revisit: String(w.revisit || ""),
  }));

  const rawPrefs = raw.preferences && typeof raw.preferences === "object" ? raw.preferences : {};
  const preferences = {
    no_inline_tests: Boolean(rawPrefs.no_inline_tests ?? raw.no_inline_tests ?? false),
  };

  const cfg = {
    repoRoot,
    configPath,
    exists,
    schema: Number(raw.schema ?? 1),
    baseBranch: String(raw.base_branch || "main"),
    ignorePaths,
    verifyCommands: (raw.verify_commands || []).map(String),
    hooksEnabled: raw.hooks?.enabled !== false,
    preferences,
    rules,
    components,
    waivers,

    componentByName(name) {
      return components.find((c) => c.name === name) || null;
    },

    isIgnored(relPath) {
      const norm = normalizeRelPath(relPath);
      return ignorePaths.some((pat) => globMatch(norm, pat));
    },

    isEntrypoint(relPath) {
      const norm = normalizeRelPath(relPath);
      return components.some((c) => (c.entrypoints || []).some((pat) => globMatch(norm, pat)));
    },

    ownerFor(relPath) {
      const norm = normalizeRelPath(relPath);
      let best = null;
      let bestScore = [-Infinity, -Infinity];
      for (const comp of components) {
        for (const pat of comp.paths) {
          if (globMatch(norm, pat)) {
            const spec = patternSpecificity(pat);
            const len = pat.length;
            if (spec > bestScore[0] || (spec === bestScore[0] && len > bestScore[1])) {
              best = comp;
              bestScore = [spec, len];
            }
          }
        }
      }
      return best;
    },

    applicableRules(componentNames) {
      const touched = new Set(componentNames || []);
      return rules.filter(
        (r) =>
          r.applies_to.length === 0 ||
          r.applies_to.includes("*") ||
          r.applies_to.some((c) => touched.has(c)),
      );
    },

    matchingWaiver(rule, relPath, detail = "") {
      const norm = normalizeRelPath(relPath);
      for (const w of waivers) {
        if (w.rule !== rule && w.rule !== "*") continue;
        if (!globMatch(norm, w.target)) continue;
        if (w.match && !detail.includes(w.match)) continue;
        return w;
      }
      return null;
    },
  };

  return cfg;
}
