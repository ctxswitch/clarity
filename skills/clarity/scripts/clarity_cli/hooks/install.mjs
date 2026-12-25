/**
 * Project-local skill symlink helper for Git submodule setups (`clarity link`).
 */

import fs from "node:fs";
import path from "node:path";
import { ALL_HARNESSES } from "./hooks.mjs";

const PAYLOAD_ENTRIES = ["SKILL.md", "reference", "scripts", "viewer"];

export const PROVIDER_PROJECT_PATHS = {
  antigravity: { project: ".agents/skills/clarity", detect: ".agents" },
  claude: { project: ".claude/skills/clarity", detect: ".claude" },
  codex: { project: ".agents/skills/clarity", detect: ".codex" },
  cursor: { project: ".cursor/skills/clarity", detect: ".cursor" },
  gemini: { project: ".gemini/skills/clarity", detect: ".gemini" },
  copilot: { project: ".github/skills/clarity", detect: ".github" },
  grok: { project: ".grok/skills/clarity", detect: ".grok" },
};

function resolveProjectSkillDir(provider, projectRoot) {
  const spec = PROVIDER_PROJECT_PATHS[provider];
  if (!spec) throw new Error(`Unknown provider '${provider}'. Supported: ${ALL_HARNESSES.join(", ")}`);
  return path.join(projectRoot, spec.project);
}

function detectProjectProviders(projectRoot) {
  const found = [];
  for (const name of ALL_HARNESSES) {
    const spec = PROVIDER_PROJECT_PATHS[name];
    if (fs.existsSync(path.join(projectRoot, spec.detect))) found.push(name);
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
      filter: (itemPath) => path.basename(itemPath) !== ".DS_Store",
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
  const effective = providers.length > 0 ? providers : detectProjectProviders(projectRoot);
  const targets = effective.length > 0 ? effective : ["antigravity", "claude"];

  const linked = [];
  const seenDirs = new Set();
  for (const provider of targets) {
    const dest = path.resolve(resolveProjectSkillDir(provider, projectRoot));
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
