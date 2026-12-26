/**
 * Git-aware (.gitignore-respecting) file discovery and diff target collection.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isSupportedFile, SKIP_DIRS } from "./analyzers.mjs";
import { globMatch, normalizeRelPath } from "../core/config.mjs";

const MAX_ANALYZE_BYTES = 2 * 1024 * 1024;

export function relativeCandidates(resolvedPath) {
  const parts = resolvedPath.split("/");
  const cands = [
    resolvedPath,
    `${resolvedPath}.rs`,
    `${resolvedPath}/mod.rs`,
    `${resolvedPath}.ts`,
    `${resolvedPath}.tsx`,
    `${resolvedPath}.mts`,
    `${resolvedPath}.cts`,
    `${resolvedPath}.js`,
    `${resolvedPath}.jsx`,
    `${resolvedPath}.mjs`,
    `${resolvedPath}.cjs`,
    `${resolvedPath}.py`,
    `${resolvedPath}.java`,
    `${resolvedPath}.kt`,
    `${resolvedPath}.cs`,
    `${resolvedPath}.c`,
    `${resolvedPath}.h`,
    `${resolvedPath}.cpp`,
    `${resolvedPath}.cc`,
    `${resolvedPath}.hpp`,
    `${resolvedPath}.hh`,
    `${resolvedPath}.rb`,
    `${resolvedPath}.php`,
    `${resolvedPath}.swift`,
    `${resolvedPath}.zig`,
    `${resolvedPath}/index.ts`,
    `${resolvedPath}/index.tsx`,
    `${resolvedPath}/index.js`,
    `${resolvedPath}/index.mjs`,
    `${resolvedPath}/__init__.py`,
    // Package-directory probe so Go/Swift/C# package imports match `<dir>/**` component globs
    `${resolvedPath}/_`,
  ];
  if (parts.length > 2) {
    const parent = parts.slice(0, -1).join("/");
    cands.push(`${parent}.rs`, `${parent}/mod.rs`);
  }
  return cands;
}

export function gitChangedFiles(repoRoot, baseBranch) {
  const files = new Set();
  const commands = [
    ["diff", "--name-only", `${baseBranch}...HEAD`],
    ["diff", "--name-only"],
    ["diff", "--cached", "--name-only"],
    ["ls-files", "--others", "--exclude-standard"],
  ];
  for (const args of commands) {
    try {
      const out = execFileSync("git", args, {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
      });
      for (const line of out.split(/\r?\n/)) {
        const norm = normalizeRelPath(line.trim());
        if (norm) files.add(norm);
      }
    } catch {
      // Branch or git metadata may not exist in fresh/non-git dirs
    }
  }
  return [...files]
    .filter((f) => {
      const full = path.join(repoRoot, f);
      return fs.existsSync(full) && fs.statSync(full).isFile();
    })
    .sort();
}

function runGitText(repoRoot, args) {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    return "";
  }
}

export function collectGitDiff(cfg, baseBranch) {
  const base = baseBranch || cfg.baseBranch || "main";
  const changedFiles = gitChangedFiles(cfg.repoRoot, base).filter((f) => !cfg.isIgnored(f));
  const untrackedRaw = runGitText(cfg.repoRoot, ["ls-files", "--others", "--exclude-standard"]);
  const untrackedFiles = untrackedRaw
    .split(/\r?\n/)
    .map((s) => normalizeRelPath(s.trim()))
    .filter((f) => f && !cfg.isIgnored(f))
    .sort();

  const sections = [];
  const branchDiff = runGitText(cfg.repoRoot, ["diff", `${base}...HEAD`]);
  if (branchDiff.trim()) sections.push(`# Branch diff (${base}...HEAD)\n${branchDiff}`);
  const stagedDiff = runGitText(cfg.repoRoot, ["diff", "--cached"]);
  if (stagedDiff.trim()) sections.push(`# Staged changes\n${stagedDiff}`);
  const unstagedDiff = runGitText(cfg.repoRoot, ["diff"]);
  if (unstagedDiff.trim()) sections.push(`# Unstaged working-tree changes\n${unstagedDiff}`);
  if (untrackedFiles.length > 0) {
    sections.push(`# Untracked files (inspect with read_file)\n${untrackedFiles.map((f) => `- ${f}`).join("\n")}\n`);
  }

  return {
    base_branch: base,
    changed_files: changedFiles,
    untracked_files: untrackedFiles,
    diff: sections.join("\n"),
  };
}

export function walkRepoFiles(cfg, rootDir = cfg.repoRoot) {
  const isFullRepo = path.resolve(rootDir) === path.resolve(cfg.repoRoot);
  if (isFullRepo && fs.existsSync(path.join(cfg.repoRoot, ".git"))) {
    try {
      const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
        cwd: cfg.repoRoot,
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      });
      const files = [];
      for (const raw of out.split("\0")) {
        if (!raw) continue;
        const rel = normalizeRelPath(raw);
        if (cfg.isIgnored(rel) || !isSupportedFile(rel)) continue;
        const abs = path.join(cfg.repoRoot, rel);
        try {
          const st = fs.statSync(abs);
          if (st.isFile() && st.size <= MAX_ANALYZE_BYTES) files.push(rel);
        } catch {
          // Deleted or unreadable entry
        }
      }
      return files.sort();
    } catch {
      // Fall back to filesystem walk
    }
  }

  const out = [];
  function walk(absDir) {
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const relDir = normalizeRelPath(path.relative(cfg.repoRoot, absDir));
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || cfg.isIgnored(`${rel}/`)) continue;
        walk(path.join(absDir, entry.name));
      } else if (entry.isFile()) {
        if (!cfg.isIgnored(rel) && isSupportedFile(rel)) {
          try {
            if (fs.statSync(path.join(absDir, entry.name)).size <= MAX_ANALYZE_BYTES) {
              out.push(rel);
            }
          } catch {
            // Skip unreadable entries
          }
        }
      }
    }
  }
  walk(rootDir);
  return out;
}

export function collectTargetFiles(cfg, { targets = [], useDiff = false, scanAll = false, baseBranch = null } = {}) {
  const base = baseBranch || cfg.baseBranch;
  if (useDiff) {
    const selected = gitChangedFiles(cfg.repoRoot, base).filter(
      (rel) => !cfg.isIgnored(rel) && isSupportedFile(rel),
    );
    return { files: selected, scope: `diff:${base}` };
  }
  if (scanAll) {
    return { files: walkRepoFiles(cfg), scope: "all" };
  }

  const selected = new Set();
  let allCache = null;
  const getAll = () => (allCache ??= walkRepoFiles(cfg));

  for (const raw of targets) {
    const comp = cfg.componentByName(raw);
    if (comp) {
      for (const rel of getAll()) {
        if (comp.paths.some((pat) => globMatch(rel, pat))) selected.add(rel);
      }
      continue;
    }

    const abs = path.resolve(cfg.repoRoot, raw);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const rel = normalizeRelPath(path.relative(cfg.repoRoot, abs));
      if (!rel.startsWith("..") && !cfg.isIgnored(rel) && isSupportedFile(rel)) selected.add(rel);
    } else if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      for (const rel of walkRepoFiles(cfg, abs)) selected.add(rel);
    } else {
      for (const rel of getAll()) {
        if (globMatch(rel, raw)) selected.add(rel);
      }
    }
  }
  return { files: [...selected].sort(), scope: targets.join(",") };
}
