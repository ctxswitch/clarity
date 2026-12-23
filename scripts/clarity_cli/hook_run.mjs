/**
 * Fast deterministic hook runtime invoked by harness PostToolUse / Stop events.
 * Strictly deterministic, silent on clean edits, and non-blocking on errors.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeFile, isSupportedFile, loadTsconfigAliases } from "./analyzers.mjs";
import { checkSingleFile, runCheck } from "./checker.mjs";
import { loadBoundaries, normalizeRelPath } from "./config.mjs";

function readStdinText() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function parsePayload(raw) {
  if (!raw || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function extractEditedPath(payload) {
  const candidates = [
    payload?.toolCall?.args?.Path,
    payload?.toolCall?.args?.path,
    payload?.toolCall?.args?.file_path,
    payload?.toolCall?.args?.TargetFile,
    payload?.tool_input?.file_path,
    payload?.tool_input?.filePath,
    payload?.tool_input?.path,
    payload?.toolInput?.file_path,
    payload?.toolInput?.path,
    payload?.file_path,
    payload?.filePath,
    payload?.path,
  ];
  if (payload?.toolArgs) {
    try {
      const parsed = typeof payload.toolArgs === "string" ? JSON.parse(payload.toolArgs) : payload.toolArgs;
      candidates.push(parsed?.path, parsed?.file_path, parsed?.filePath, parsed?.Path);
    } catch {
      // Ignore unparseable toolArgs
    }
  }
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return null;
}

function resolveStartDir(payload) {
  const dirs = [
    payload?.cwd,
    Array.isArray(payload?.workspacePaths) ? payload.workspacePaths[0] : null,
    process.cwd(),
  ];
  for (const d of dirs) {
    if (typeof d === "string" && d.trim() && fs.existsSync(d)) return d;
  }
  return process.cwd();
}

function formatViolationMessage(violations, scopeLabel) {
  const lines = violations.slice(0, 6).map((v) => {
    const loc = v.line ? `${v.file}:${v.line}` : v.file;
    return `- [P0] ${loc} [${v.component}] — ${v.detail}`;
  });
  const extra = violations.length > 6 ? `\n- ...and ${violations.length - 6} more` : "";
  return (
    `Clarity boundary violation (${scopeLabel}):\n` +
    `${lines.join("\n")}${extra}\n` +
    `Fix the import seam before building on top of it (or use /clarity waive if intentional).`
  );
}

export function formatHookResponse(harness, event, message) {
  if (!message) return {};

  if (harness === "antigravity") {
    if (event === "stop") return { decision: "continue", reason: message };
    return { overwriteResult: `Edit applied.\n\nWARNING — ${message}` };
  }
  if (harness === "claude" || harness === "codex") {
    if (event === "stop") return { decision: "block", reason: message };
    return {
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: message,
      },
    };
  }
  if (harness === "gemini") {
    const hookEventName = event === "stop" ? "AfterAgent" : "AfterTool";
    return {
      hookSpecificOutput: {
        hookEventName,
        additionalContext: message,
      },
    };
  }
  if (harness === "cursor") {
    return { additional_context: message };
  }
  if (harness === "copilot" || harness === "grok") {
    return { additionalContext: message };
  }
  return { additionalContext: message };
}

export function evaluateHook(harness, event, payload, { configPath = null } = {}) {
  if (process.env.CLARITY_HOOK_DISABLED === "1") return {};

  const startDir = resolveStartDir(payload);
  const cfg = loadBoundaries(startDir, configPath);
  if (!cfg.exists || !cfg.hooksEnabled) return {};

  if (event === "post-edit") {
    const rawPath = extractEditedPath(payload);
    if (!rawPath) return {};
    const absPath = path.isAbsolute(rawPath) ? rawPath : path.resolve(cfg.repoRoot, rawPath);
    const rel = normalizeRelPath(path.relative(cfg.repoRoot, absPath));
    if (!rel || rel.startsWith("..") || cfg.isIgnored(rel) || !isSupportedFile(rel)) return {};

    const tsAliases = loadTsconfigAliases(cfg.repoRoot);
    const analysis = analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis || analysis.isTestFile) return {};

    const violations = checkSingleFile(cfg, analysis).filter((v) => !v.waived_by && v.severity === "P0");
    if (violations.length === 0) return {};
    return formatHookResponse(harness, event, formatViolationMessage(violations, rel));
  }

  if (event === "stop") {
    // Guard against continuation loops and shutdown-only events
    if (payload?.continuationActive === true || payload?.stop_hook_active === true) return {};
    if (payload?.reason === "shutdown") return {};
    if (harness === "antigravity" && payload?.terminationReason && payload.terminationReason !== "NO_TOOL_CALL") {
      return {};
    }

    const res = runCheck(cfg, { useDiff: true, includeGraph: true });
    const p0s = res.violations.filter((v) => v.severity === "P0");
    if (p0s.length === 0) return {};
    return formatHookResponse(harness, event, formatViolationMessage(p0s, "diff"));
  }

  return {};
}

export function runHookCommand(argv) {
  const harness = (argv[0] || "").toLowerCase();
  const event = (argv[1] || "post-edit").toLowerCase();
  const payload = parsePayload(readStdinText());
  try {
    const response = evaluateHook(harness, event, payload);
    process.stdout.write(`${JSON.stringify(response)}\n`);
  } catch {
    // Hooks always fail open so a broken config never blocks editing
    process.stdout.write("{}\n");
  }
  return 0;
}
