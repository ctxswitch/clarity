/**
 * Multi-harness hook installer, status reporter, toggle, and clean uninstaller.
 * Supports Antigravity, Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot,
 * Grok Build, and optional Git pre-commit.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLARITY_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "clarity");
const CLARITY_MARKER = "clarity hook ";
const GIT_START = "# clarity-hook-start";
const GIT_END = "# clarity-hook-end";

export const ALL_HARNESSES = [
  "antigravity",
  "claude",
  "codex",
  "cursor",
  "gemini",
  "copilot",
  "grok",
];

function commandFor(repoRoot, manifestAbs, harness, event, relativeToManifest = false) {
  const baseDir = relativeToManifest ? path.dirname(manifestAbs) : repoRoot;
  const repoAbs = path.resolve(repoRoot);
  const insideRepo = CLARITY_BIN.startsWith(`${repoAbs}${path.sep}`);
  let binRef = CLARITY_BIN;
  if (insideRepo) {
    const rel = path.relative(baseDir, CLARITY_BIN).replaceAll("\\", "/");
    binRef = rel.startsWith(".") ? rel : `./${rel}`;
  }
  return `${binRef} hook ${harness} ${event}`;
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, valid: true, data: {} };
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return { exists: true, valid: true, data: raw ? JSON.parse(raw) : {} };
  } catch (err) {
    return { exists: true, valid: false, error: err.message, data: null };
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, filePath);
}

function isClarityCmd(cmd) {
  return typeof cmd === "string" && cmd.includes(CLARITY_MARKER);
}

function stripClarityFromGroups(groups) {
  if (!Array.isArray(groups)) return [];
  const out = [];
  for (const g of groups) {
    if (!g || typeof g !== "object") continue;
    if (Array.isArray(g.hooks)) {
      const kept = g.hooks.filter((h) => !isClarityCmd(h?.command) && !isClarityCmd(h?.bash));
      if (kept.length > 0) out.push({ ...g, hooks: kept });
    } else if (!isClarityCmd(g.command) && !isClarityCmd(g.bash)) {
      out.push(g);
    }
  }
  return out;
}

function hasClarityInGroups(groups, expectedCmd) {
  if (!Array.isArray(groups)) return false;
  for (const g of groups) {
    if (Array.isArray(g?.hooks)) {
      if (g.hooks.some((h) => h?.command === expectedCmd || h?.bash === expectedCmd)) return true;
    } else if (g?.command === expectedCmd || g?.bash === expectedCmd) {
      return true;
    }
  }
  return false;
}

function harnessSpec(repoRoot, name) {
  const p = (...segs) => path.join(repoRoot, ...segs);
  if (name === "antigravity") {
    const file = p(".agents", "hooks.json");
    const postCmd = commandFor(repoRoot, file, "antigravity", "post-edit", true);
    const stopCmd = commandFor(repoRoot, file, "antigravity", "stop", true);
    return {
      name,
      detectDir: p(".agents"),
      file,
      check: (data) => {
        const entry = data?.clarity;
        return Boolean(
          entry &&
            hasClarityInGroups(entry.PostToolUse, postCmd) &&
            hasClarityInGroups(entry.Stop, stopCmd),
        );
      },
      install: (data) => ({
        ...data,
        clarity: {
          enabled: true,
          PostToolUse: [{ matcher: "edit_file|write_file", hooks: [{ type: "command", command: postCmd, timeout: 10 }] }],
          Stop: [{ type: "command", command: stopCmd, timeout: 15 }],
        },
      }),
      remove: (data) => {
        const next = { ...data };
        delete next.clarity;
        return next;
      },
    };
  }

  if (name === "claude" || name === "codex" || name === "grok") {
    const file =
      name === "claude"
        ? p(".claude", "settings.local.json")
        : name === "codex"
          ? p(".codex", "hooks.json")
          : p(".grok", "hooks", "clarity.json");
    const detectDir = name === "claude" ? p(".claude") : name === "codex" ? p(".codex") : p(".grok");
    const postCmd = commandFor(repoRoot, file, name, "post-edit", false);
    const stopCmd = commandFor(repoRoot, file, name, "stop", false);
    const matcher = name === "codex" ? "Edit|Write|apply_patch" : "Edit|Write|MultiEdit";
    return {
      name,
      detectDir,
      file,
      check: (data) =>
        hasClarityInGroups(data?.hooks?.PostToolUse, postCmd) &&
        hasClarityInGroups(data?.hooks?.Stop, stopCmd),
      install: (data) => {
        const hooks = { ...(data.hooks || {}) };
        hooks.PostToolUse = [
          ...stripClarityFromGroups(hooks.PostToolUse),
          { matcher, hooks: [{ type: "command", command: postCmd, timeout: 10 }] },
        ];
        hooks.Stop = [
          ...stripClarityFromGroups(hooks.Stop),
          { hooks: [{ type: "command", command: stopCmd, timeout: 15 }] },
        ];
        return { ...data, hooks };
      },
      remove: (data) => {
        if (!data.hooks) return data;
        const hooks = { ...data.hooks };
        for (const ev of ["PostToolUse", "Stop"]) {
          const kept = stripClarityFromGroups(hooks[ev]);
          if (kept.length > 0) hooks[ev] = kept;
          else delete hooks[ev];
        }
        const next = { ...data };
        if (Object.keys(hooks).length > 0) next.hooks = hooks;
        else delete next.hooks;
        return next;
      },
    };
  }

  if (name === "gemini") {
    const file = p(".gemini", "settings.json");
    const postCmd = commandFor(repoRoot, file, "gemini", "post-edit", false);
    const stopCmd = commandFor(repoRoot, file, "gemini", "stop", false);
    return {
      name,
      detectDir: p(".gemini"),
      file,
      check: (data) =>
        hasClarityInGroups(data?.hooks?.AfterTool, postCmd) &&
        hasClarityInGroups(data?.hooks?.AfterAgent, stopCmd),
      install: (data) => {
        const hooks = { ...(data.hooks || {}) };
        hooks.AfterTool = [
          ...stripClarityFromGroups(hooks.AfterTool),
          { matcher: "write_file|replace", hooks: [{ name: "clarity-post-edit", type: "command", command: postCmd, timeout: 10000 }] },
        ];
        hooks.AfterAgent = [
          ...stripClarityFromGroups(hooks.AfterAgent),
          { hooks: [{ name: "clarity-stop", type: "command", command: stopCmd, timeout: 15000 }] },
        ];
        return { ...data, hooks };
      },
      remove: (data) => {
        if (!data.hooks) return data;
        const hooks = { ...data.hooks };
        for (const ev of ["AfterTool", "AfterAgent"]) {
          const kept = stripClarityFromGroups(hooks[ev]);
          if (kept.length > 0) hooks[ev] = kept;
          else delete hooks[ev];
        }
        const next = { ...data };
        if (Object.keys(hooks).length > 0) next.hooks = hooks;
        else delete next.hooks;
        return next;
      },
    };
  }

  if (name === "cursor") {
    const file = p(".cursor", "hooks.json");
    const postCmd = commandFor(repoRoot, file, "cursor", "post-edit", false);
    return {
      name,
      detectDir: p(".cursor"),
      file,
      check: (data) => hasClarityInGroups(data?.hooks?.postToolUse, postCmd),
      install: (data) => {
        const hooks = { ...(data.hooks || {}) };
        hooks.postToolUse = [
          ...stripClarityFromGroups(hooks.postToolUse),
          { matcher: "Write|Edit", command: postCmd, timeout: 10 },
        ];
        return { version: data.version ?? 1, ...data, hooks };
      },
      remove: (data) => {
        if (!data.hooks) return data;
        const hooks = { ...data.hooks };
        const kept = stripClarityFromGroups(hooks.postToolUse);
        if (kept.length > 0) hooks.postToolUse = kept;
        else delete hooks.postToolUse;
        const next = { ...data };
        if (Object.keys(hooks).length > 0) next.hooks = hooks;
        else delete next.hooks;
        return next;
      },
    };
  }

  if (name === "copilot") {
    const file = p(".github", "hooks", "clarity.json");
    const postCmd = commandFor(repoRoot, file, "copilot", "post-edit", false);
    return {
      name,
      detectDir: p(".github"),
      file,
      check: (data) => hasClarityInGroups(data?.hooks?.postToolUse, postCmd),
      install: (data) => ({
        version: data.version ?? 1,
        ...data,
        hooks: {
          ...(data.hooks || {}),
          postToolUse: [
            ...stripClarityFromGroups(data?.hooks?.postToolUse),
            { type: "command", bash: postCmd, timeoutSec: 10 },
          ],
        },
      }),
      remove: (data) => {
        if (!data.hooks) return data;
        const hooks = { ...data.hooks };
        const kept = stripClarityFromGroups(hooks.postToolUse);
        if (kept.length > 0) hooks.postToolUse = kept;
        else delete hooks.postToolUse;
        const next = { ...data };
        if (Object.keys(hooks).length > 0) next.hooks = hooks;
        else delete next.hooks;
        return next;
      },
    };
  }

  throw new Error(`Unknown harness '${name}'. Supported: ${ALL_HARNESSES.join(", ")}`);
}

function setConfigHooksEnabled(cfg, enabled) {
  if (!cfg.exists) return false;
  const raw = JSON.parse(fs.readFileSync(cfg.configPath, "utf8"));
  if (enabled === null) {
    delete raw.hooks;
  } else {
    raw.hooks = { ...(raw.hooks || {}), enabled: Boolean(enabled) };
  }
  writeJsonAtomic(cfg.configPath, raw);
  return true;
}

function gitHookStatus(repoRoot) {
  const hookPath = path.join(repoRoot, ".git", "hooks", "pre-commit");
  if (!fs.existsSync(path.join(repoRoot, ".git"))) return { present: false, wired: false, file: hookPath };
  if (!fs.existsSync(hookPath)) return { present: true, wired: false, file: hookPath };
  const txt = fs.readFileSync(hookPath, "utf8");
  return { present: true, wired: txt.includes(GIT_START), file: hookPath };
}

function installGitHook(repoRoot) {
  const status = gitHookStatus(repoRoot);
  if (!status.present) return { installed: false, reason: "no .git directory" };
  const binCmd = commandFor(repoRoot, status.file, "", "", false).replace(/\s+hook\s+$/, "");
  const block = `${GIT_START}\n${binCmd} check --diff --fail-on-violations || exit 1\n${GIT_END}\n`;
  let existing = fs.existsSync(status.file) ? fs.readFileSync(status.file, "utf8") : "#!/bin/sh\n";
  if (existing.includes(GIT_START)) {
    existing = existing.replace(new RegExp(`${GIT_START}[\\s\\S]*?${GIT_END}\\n?`), "");
  }
  if (!existing.endsWith("\n")) existing += "\n";
  fs.mkdirSync(path.dirname(status.file), { recursive: true });
  fs.writeFileSync(status.file, `${existing}${block}`, { mode: 0o755 });
  fs.chmodSync(status.file, 0o755);
  return { installed: true, file: status.file };
}

function removeGitHook(repoRoot) {
  const status = gitHookStatus(repoRoot);
  if (!status.wired) return false;
  const existing = fs.readFileSync(status.file, "utf8");
  const stripped = existing.replace(new RegExp(`${GIT_START}[\\s\\S]*?${GIT_END}\\n?`), "");
  if (stripped.trim() === "#!/bin/sh" || stripped.trim() === "") {
    fs.unlinkSync(status.file);
  } else {
    fs.writeFileSync(status.file, stripped, "utf8");
  }
  return true;
}

export function getHooksStatus(cfg) {
  const harnesses = ALL_HARNESSES.map((name) => {
    const spec = harnessSpec(cfg.repoRoot, name);
    const detected = fs.existsSync(spec.detectDir);
    const parsed = readJsonSafe(spec.file);
    let state = "not_wired";
    if (!parsed.valid) state = "invalid_json";
    else if (parsed.exists && spec.check(parsed.data)) state = "wired";
    return {
      harness: name,
      detected,
      state,
      manifest: path.relative(cfg.repoRoot, spec.file).replaceAll("\\", "/"),
      ...(parsed.valid ? {} : { error: parsed.error }),
    };
  });
  const git = gitHookStatus(cfg.repoRoot);
  return {
    enabled: cfg.hooksEnabled,
    env_disabled: process.env.CLARITY_HOOK_DISABLED === "1",
    boundaries_loaded: cfg.exists,
    harnesses,
    git_pre_commit: { available: git.present, wired: git.wired },
  };
}

export function enableHooks(cfg, { harnesses = [], all = false, git = false } = {}) {
  const targets =
    harnesses.length > 0
      ? harnesses
      : all
        ? ALL_HARNESSES
        : ALL_HARNESSES.filter((n) => fs.existsSync(harnessSpec(cfg.repoRoot, n).detectDir));

  const installed = [];
  const skipped = [];
  for (const name of targets) {
    const spec = harnessSpec(cfg.repoRoot, name);
    const parsed = readJsonSafe(spec.file);
    if (!parsed.valid) {
      skipped.push({ harness: name, manifest: spec.file, reason: `invalid JSON: ${parsed.error}` });
      continue;
    }
    const next = spec.install(parsed.data);
    writeJsonAtomic(spec.file, next);
    installed.push({ harness: name, manifest: path.relative(cfg.repoRoot, spec.file).replaceAll("\\", "/") });
  }

  let gitResult = null;
  if (git) gitResult = installGitHook(cfg.repoRoot);
  setConfigHooksEnabled(cfg, true);
  return { enabled: true, installed, skipped, git: gitResult };
}

export function disableHooks(cfg) {
  const updated = setConfigHooksEnabled(cfg, false);
  return { enabled: false, config_updated: updated };
}

export function resetHooks(cfg) {
  const removed = [];
  const skipped = [];
  for (const name of ALL_HARNESSES) {
    const spec = harnessSpec(cfg.repoRoot, name);
    const parsed = readJsonSafe(spec.file);
    if (!parsed.exists) continue;
    if (!parsed.valid) {
      skipped.push({ harness: name, manifest: spec.file, reason: `invalid JSON: ${parsed.error}` });
      continue;
    }
    const next = spec.remove(parsed.data);
    const rel = path.relative(cfg.repoRoot, spec.file).replaceAll("\\", "/");
    if (JSON.stringify(next) === JSON.stringify(parsed.data)) continue;
    if (Object.keys(next).length === 0 || (Object.keys(next).length === 1 && "version" in next)) {
      fs.unlinkSync(spec.file);
      removed.push({ harness: name, manifest: rel, action: "deleted" });
    } else {
      writeJsonAtomic(spec.file, next);
      removed.push({ harness: name, manifest: rel, action: "cleaned" });
    }
  }
  const gitRemoved = removeGitHook(cfg.repoRoot);
  setConfigHooksEnabled(cfg, null);
  return { removed, skipped, git_removed: gitRemoved };
}
