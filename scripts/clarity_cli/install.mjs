/**
 * Multi-harness skill installer, submodule linker, and uninstaller.
 * Mirrors the Impeccable install flow: interactive by default on TTY, or
 * non-interactive with `-y --providers=... --scope=project|global`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { loadBoundaries } from "./config.mjs";
import { ALL_HARNESSES, enableHooks } from "./hooks.mjs";

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAYLOAD_ENTRIES = ["SKILL.md", "reference", "scripts", "viewer"];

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
    fs.cpSync(src, dst, { recursive: true });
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

function parseProviderList(raw) {
  if (!raw) return [];
  if (raw === "all" || raw === "*") return [...ALL_HARNESSES];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export async function runInstallCli(action, flags) {
  const projectRoot = process.cwd();
  const homeDir = os.homedir();

  if (action === "link") {
    const providers = parseProviderList(flags.providers);
    const res = linkSkill({ projectRoot, sourcePath: flags.source, providers });
    console.log(`Linked Clarity from ${path.relative(projectRoot, res.source) || res.source}:`);
    for (const item of res.linked) {
      console.log(`  ${item.provider.padEnd(12)} ${path.relative(projectRoot, item.path)} (${item.mode})`);
    }
    return 0;
  }

  if (action === "uninstall") {
    const scope = flags.scope === "global" ? "global" : "project";
    const providers = flags.providers ? parseProviderList(flags.providers) : ALL_HARNESSES;
    const res = uninstallSkill({ projectRoot, homeDir, scope, providers });
    if (res.removed.length === 0) {
      console.log(`No Clarity ${scope} installation found.`);
    } else {
      console.log(`Removed Clarity (${scope}):`);
      for (const r of res.removed) console.log(`  ${r.provider}: ${r.path}`);
    }
    return 0;
  }

  // `install`
  const nonInteractive = Boolean(flags.y || flags.yes || !process.stdin.isTTY);
  let scope = flags.scope === "global" ? "global" : "project";
  let providers = parseProviderList(flags.providers);
  let withHooks = Boolean(flags.hooks);
  const withGitHook = Boolean(flags.git);

  if (!nonInteractive && !flags.scope && !flags.providers) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const scopeAns = (await rl.question("Install scope — project or global? [project]: ")).trim().toLowerCase();
      scope = scopeAns === "global" || scopeAns === "g" ? "global" : "project";

      const detected = detectProviders(scope, { projectRoot, homeDir });
      const defaultList = detected.length > 0 ? detected : ["antigravity", "claude"];
      const provAns = (
        await rl.question(
          `Providers (${ALL_HARNESSES.join(", ")}, or all) [${defaultList.join(",")}]: `,
        )
      ).trim();
      providers = provAns ? parseProviderList(provAns) : defaultList;

      if (scope === "project" && !flags["no-hooks"]) {
        const hookAns = (await rl.question("Install deterministic P0 boundary hooks? [Y/n]: ")).trim().toLowerCase();
        withHooks = hookAns === "" || hookAns === "y" || hookAns === "yes";
      }
    } finally {
      rl.close();
    }
  } else if (scope === "project" && flags.hooks === undefined && !flags["no-hooks"]) {
    withHooks = false;
  }

  const res = installSkill({ projectRoot, homeDir, scope, providers, withHooks, withGitHook });
  console.log(`Installed Clarity (${res.scope}):`);
  for (const item of res.installed) {
    const shown = scope === "project" ? path.relative(projectRoot, item.path) : item.path;
    console.log(`  ${item.provider.padEnd(12)} ${shown} (${item.mode})`);
  }
  for (const sk of res.skipped) console.log(`  skipped ${sk.provider}: ${sk.reason}`);
  if (res.hooks?.installed?.length) {
    console.log(`Wired hooks: ${res.hooks.installed.map((h) => h.harness).join(", ")}`);
  }
  console.log("\nNext: reload your coding agent and run `/clarity init` (or `$clarity init` in Codex).");
  return 0;
}
