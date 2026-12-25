/**
 * Multi-harness skill installer, submodule linker, and uninstaller.
 * Mirrors the Impeccable install flow: interactive by default on TTY, or
 * non-interactive with `-y --providers=... --scope=project|global`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBoundaries } from "../core/config.mjs";
import { ALL_HARNESSES, enableHooks, getHooksStatus } from "./hooks.mjs";

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAYLOAD_ENTRIES = ["SKILL.md", "reference", "scripts", "viewer"];
const EXCLUDED_PAYLOAD_PATHS = new Set(["scripts/preview-docs.mjs", "scripts/tests"]);

export function readSkillVersion(dir) {
  const skillMd = path.join(dir, "SKILL.md");
  if (fs.existsSync(skillMd)) {
    const raw = fs.readFileSync(skillMd, "utf8");
    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (fm) {
      const ver = fm[1].match(/^version:\s*([^\s#]+)/m);
      if (ver) return ver[1].replace(/^["']|["']$/g, "");
    }
  }
  const pkgJson = path.join(dir, "package.json");
  if (fs.existsSync(pkgJson)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgJson, "utf8"));
      if (parsed?.version) return String(parsed.version);
    } catch {
      // Ignore malformed package.json
    }
  }
  return "unknown";
}

export const PROVIDER_SKILL_PATHS = {
  antigravity: {
    project: ".agents/skills/clarity",
    global: (home) => path.join(home, ".gemini", "config", "skills", "clarity"),
    detectProject: ".agents",
    detectGlobal: (home) => path.join(home, ".gemini", "config"),
  },
  claude: {
    project: ".claude/skills/clarity",
    global: (home) => path.join(home, ".claude", "skills", "clarity"),
    detectProject: ".claude",
    detectGlobal: (home) => path.join(home, ".claude"),
  },
  codex: {
    project: ".agents/skills/clarity",
    global: (home) => path.join(home, ".agents", "skills", "clarity"),
    detectProject: ".codex",
    detectGlobal: (home) => path.join(home, ".codex"),
  },
  cursor: {
    project: ".cursor/skills/clarity",
    global: (home) => path.join(home, ".cursor", "skills", "clarity"),
    detectProject: ".cursor",
    detectGlobal: (home) => path.join(home, ".cursor"),
  },
  gemini: {
    project: ".gemini/skills/clarity",
    global: (home) => path.join(home, ".gemini", "skills", "clarity"),
    detectProject: ".gemini",
    detectGlobal: (home) => path.join(home, ".gemini"),
  },
  copilot: {
    project: ".github/skills/clarity",
    global: null,
    detectProject: ".github",
    detectGlobal: null,
  },
  grok: {
    project: ".grok/skills/clarity",
    global: (home) => path.join(home, ".grok", "skills", "clarity"),
    detectProject: ".grok",
    detectGlobal: (home) => path.join(home, ".grok"),
  },
};

export function resolveProviderSkillDir(provider, scope, { projectRoot, homeDir = os.homedir() }) {
  const spec = PROVIDER_SKILL_PATHS[provider];
  if (!spec) throw new Error(`Unknown provider '${provider}'. Supported: ${ALL_HARNESSES.join(", ")}`);
  if (scope === "global") {
    return spec.global ? spec.global(homeDir) : null;
  }
  return path.join(projectRoot, spec.project);
}

export function detectProviders(scope, { projectRoot, homeDir = os.homedir() }) {
  const found = [];
  for (const name of ALL_HARNESSES) {
    const spec = PROVIDER_SKILL_PATHS[name];
    if (scope === "global") {
      if (spec.detectGlobal && fs.existsSync(spec.detectGlobal(homeDir))) found.push(name);
    } else if (fs.existsSync(path.join(projectRoot, spec.detectProject))) {
      found.push(name);
    }
  }
  return found;
}

function copySkillPayload(sourceRoot, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of PAYLOAD_ENTRIES) {
    const src = path.join(sourceRoot, entry);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(destDir, entry);
    fs.cpSync(src, dst, {
      recursive: true,
      filter: (itemPath) => {
        if (path.basename(itemPath) === ".DS_Store") return false;
        const rel = path.relative(sourceRoot, itemPath).replaceAll("\\", "/");
        return !EXCLUDED_PAYLOAD_PATHS.has(rel);
      },
    });
  }
  const bin = path.join(destDir, "scripts", "clarity");
  if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
}

function symlinkOrCopy(targetAbs, linkPath, sourceRoot) {
  fs.rmSync(linkPath, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    const rel = path.relative(path.dirname(linkPath), targetAbs);
    fs.symlinkSync(rel, linkPath, "dir");
    return "symlink";
  } catch {
    copySkillPayload(sourceRoot, linkPath);
    return "copy";
  }
}

export function installSkill({
  projectRoot = process.cwd(),
  homeDir = os.homedir(),
  sourceRoot = SKILL_ROOT,
  scope = "project",
  providers = [],
  withHooks = false,
  withGitHook = false,
} = {}) {
  const selected = providers.length > 0 ? providers : detectProviders(scope, { projectRoot, homeDir });
  const effective = selected.length > 0 ? selected : ["antigravity", "claude"];

  const installed = [];
  const skipped = [];
  const seenDirs = new Set();
  let canonicalDir = null;

  for (const provider of effective) {
    const dest = resolveProviderSkillDir(provider, scope, { projectRoot, homeDir });
    if (!dest) {
      skipped.push({ provider, reason: `${provider} supports project scope only` });
      continue;
    }
    const normDest = path.resolve(dest);
    if (seenDirs.has(normDest)) {
      installed.push({ provider, path: normDest, mode: "shared" });
      continue;
    }
    seenDirs.add(normDest);

    if (path.resolve(sourceRoot) === normDest) {
      canonicalDir = normDest;
      installed.push({ provider, path: normDest, mode: "in-place" });
      continue;
    }

    if (!canonicalDir) {
      copySkillPayload(sourceRoot, normDest);
      canonicalDir = normDest;
      installed.push({ provider, path: normDest, mode: "copy" });
    } else {
      const mode = symlinkOrCopy(canonicalDir, normDest, sourceRoot);
      installed.push({ provider, path: normDest, mode });
    }
  }

  let hooksResult = null;
  if (withHooks && scope === "project") {
    const cfg = loadBoundaries(projectRoot);
    hooksResult = enableHooks(cfg, { harnesses: effective, git: withGitHook });
  }

  return { scope, canonical_dir: canonicalDir, installed, skipped, hooks: hooksResult };
}

export function linkSkill({
  projectRoot = process.cwd(),
  sourcePath,
  providers = [],
} = {}) {
  if (!sourcePath) throw new Error("link requires --source=<path-to-clarity>");
  const sourceAbs = path.resolve(projectRoot, sourcePath);
  if (!fs.existsSync(path.join(sourceAbs, "SKILL.md"))) {
    throw new Error(`No SKILL.md found in source directory: ${sourceAbs}`);
  }
  const effective = providers.length > 0 ? providers : detectProviders("project", { projectRoot });
  const targets = effective.length > 0 ? effective : ["antigravity", "claude"];

  const linked = [];
  const seenDirs = new Set();
  for (const provider of targets) {
    const dest = path.resolve(resolveProviderSkillDir(provider, "project", { projectRoot }));
    if (seenDirs.has(dest)) {
      linked.push({ provider, path: dest, mode: "shared" });
      continue;
    }
    seenDirs.add(dest);
    const mode = symlinkOrCopy(sourceAbs, dest, sourceAbs);
    linked.push({ provider, path: dest, mode });
  }
  return { source: sourceAbs, linked };
}

export function updateSkill({
  projectRoot = process.cwd(),
  homeDir = os.homedir(),
  sourceRoot = SKILL_ROOT,
  scope = "all",
  providers = [],
} = {}) {
  const sourceAbs = path.resolve(sourceRoot);
  if (!fs.existsSync(path.join(sourceAbs, "SKILL.md"))) {
    throw new Error(`No SKILL.md found in source directory: ${sourceAbs}`);
  }
  const toVersion = readSkillVersion(sourceAbs);
  const scopes = scope === "project" || scope === "global" ? [scope] : ["project", "global"];
  const targetProviders = providers.length > 0 ? providers : ALL_HARNESSES;

  const updated = [];
  const skipped = [];
  let projectUpdated = false;

  for (const sc of scopes) {
    const seen = new Map();
    const realDirs = [];
    const symlinks = [];

    for (const provider of targetProviders) {
      const dest = resolveProviderSkillDir(provider, sc, { projectRoot, homeDir });
      if (!dest) continue;
      const normDest = path.resolve(dest);
      let stat;
      try {
        stat = fs.lstatSync(normDest);
      } catch {
        continue;
      }

      if (seen.has(normDest)) {
        seen.get(normDest).providers.push(provider);
        continue;
      }
      const entry = { scope: sc, path: normDest, providers: [provider], stat };
      seen.set(normDest, entry);
      if (stat.isSymbolicLink()) symlinks.push(entry);
      else if (stat.isDirectory()) realDirs.push(entry);
    }

    const updatedRealTargets = new Set();
    for (const entry of realDirs) {
      if (entry.path === sourceAbs) {
        for (const provider of entry.providers) {
          updated.push({
            scope: sc,
            provider,
            path: entry.path,
            mode: "in-place",
            from_version: toVersion,
            to_version: toVersion,
          });
        }
        updatedRealTargets.add(fs.realpathSync(entry.path));
        continue;
      }

      const fromVersion = readSkillVersion(entry.path);
      copySkillPayload(sourceAbs, entry.path);
      updatedRealTargets.add(fs.realpathSync(entry.path));
      if (sc === "project") projectUpdated = true;

      for (const provider of entry.providers) {
        updated.push({
          scope: sc,
          provider,
          path: entry.path,
          mode: provider === entry.providers[0] ? "updated" : "shared",
          from_version: fromVersion,
          to_version: toVersion,
        });
      }
    }

    for (const entry of symlinks) {
      let realTarget = null;
      try {
        realTarget = fs.realpathSync(entry.path);
      } catch {
        realTarget = null;
      }

      if (realTarget && updatedRealTargets.has(realTarget)) {
        for (const provider of entry.providers) {
          updated.push({
            scope: sc,
            provider,
            path: entry.path,
            mode: "symlink",
            from_version: toVersion,
            to_version: toVersion,
          });
        }
      } else {
        for (const provider of entry.providers) {
          skipped.push({
            scope: sc,
            provider,
            path: entry.path,
            reason: realTarget
              ? `linked to ${realTarget} (update the linked source directly)`
              : "broken symlink",
          });
        }
      }
    }
  }

  let hooksResult = null;
  if (projectUpdated) {
    const cfg = loadBoundaries(projectRoot);
    if (cfg.exists && cfg.hooksEnabled) {
      const st = getHooksStatus(cfg);
      const wiredHarnesses = st.harnesses.filter((h) => h.state === "wired").map((h) => h.harness);
      if (wiredHarnesses.length > 0) {
        hooksResult = enableHooks(cfg, {
          harnesses: wiredHarnesses,
          git: Boolean(st.git_pre_commit?.wired),
        });
      }
    }
  }

  return {
    version: toVersion,
    updated,
    skipped,
    hooks: hooksResult,
  };
}

export function uninstallSkill({
  projectRoot = process.cwd(),
  homeDir = os.homedir(),
  scope = "project",
  providers = ALL_HARNESSES,
} = {}) {
  const removed = [];
  const seen = new Set();
  for (const provider of providers) {
    const dest = resolveProviderSkillDir(provider, scope, { projectRoot, homeDir });
    if (!dest) continue;
    const norm = path.resolve(dest);
    if (seen.has(norm)) continue;
    seen.add(norm);
    try {
      fs.lstatSync(norm);
      fs.rmSync(norm, { recursive: true, force: true });
      removed.push({ provider, path: norm });
    } catch {
      // Not installed
    }
  }
  return { scope, removed };
}
