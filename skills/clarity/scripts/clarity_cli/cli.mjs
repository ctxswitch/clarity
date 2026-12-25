/**
 * CLI argument parsing and subcommand dispatch for the clarity skill helper.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { runCheck } from "./analysis/checker.mjs";
import { loadBoundaries } from "./core/config.mjs";
import { runDiscover } from "./analysis/discover.mjs";
import { runDoctor } from "./analysis/doctor.mjs";
import { collectGitDiff, gitChangedFiles } from "./analysis/files.mjs";
import { evaluateHook } from "./hooks/hook_run.mjs";
import { ALL_HARNESSES, disableHooks, enableHooks, getHooksStatus, resetHooks } from "./hooks/hooks.mjs";
import { detectProviders, installSkill, linkSkill, uninstallSkill, updateSkill } from "./hooks/install.mjs";
import {
  addFindings,
  appendWaiver,
  initLedger,
  listFindings,
  summarizeOpen,
  updateFinding,
} from "./core/ledger.mjs";
import { computeScore } from "./core/scoring.mjs";
import { runVisualize, tryOpenInBrowser } from "./viz/viz.mjs";
import { createVisualizeServer, listenVisualizeServer } from "./viz/viz_server.mjs";

function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function parseFlags(argv, valueFlags = new Set()) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        if (valueFlags.has(key)) {
          if (i + 1 >= argv.length) throw new Error(`Missing value for --${key}`);
          flags[key] = argv[++i];
        } else {
          flags[key] = true;
        }
      }
    } else if (tok === "-y") {
      flags.y = true;
    } else {
      positionals.push(tok);
    }
  }
  return { flags, positionals };
}

function cmdContext(argv) {
  const { flags } = parseFlags(argv, new Set(["config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const changed = gitChangedFiles(cfg.repoRoot, cfg.baseBranch);
  const openSummary = summarizeOpen(cfg.repoRoot);

  const payload = {
    repo_root: cfg.repoRoot,
    boundaries_file: cfg.configPath,
    has_boundaries: cfg.exists,
    base_branch: cfg.baseBranch,
    components: cfg.components.map((c) => ({ name: c.name, paths: c.paths, owns: c.owns })),
    rules: cfg.rules,
    rules_count: cfg.rules.length,
    waivers_count: cfg.waivers.length,
    verify_commands_count: cfg.verifyCommands.length,
    changed_files_count: changed.length,
    open_findings: openSummary,
  };

  if (flags.json) {
    printJson(payload);
    return 0;
  }

  console.log(`REPO_ROOT: ${cfg.repoRoot}`);
  if (!cfg.exists) {
    console.log("STATUS: NO_BOUNDARIES_JSON (run `clarity init` to establish ownership map)");
  } else {
    const relCfg = path.relative(cfg.repoRoot, cfg.configPath);
    console.log(
      `BOUNDARIES: ${relCfg} (${cfg.components.length} components, ${cfg.rules.length} rules, ` +
        `${cfg.waivers.length} waivers)`,
    );
    if (cfg.rules.length > 0) {
      console.log(`RULES: ${cfg.rules.map((r) => r.name).join(" | ")}`);
    }
  }
  const s = openSummary.by_severity;
  console.log(
    `OPEN_LEDGER: ${openSummary.total} (P0:${s.P0} P1:${s.P1} P2:${s.P2} P3:${s.P3}, stale:${openSummary.stale})`,
  );
  console.log(`DIFF_FILES: ${changed.length} changed vs ${cfg.baseBranch}`);
  return 0;
}

function cmdCheck(argv, { forceGraph = false } = {}) {
  const { flags, positionals } = parseFlags(argv, new Set(["base", "config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const scanAll = Boolean(flags.all || (forceGraph && positionals.length === 0 && !flags.diff));
  const useDiff = Boolean(flags.diff || (!scanAll && positionals.length === 0));
  const includeGraph = Boolean(forceGraph || flags.graph);

  const startedAt = Date.now();
  if (scanAll) process.stderr.write("[clarity] check --all: scanning repository...\n");
  const result = runCheck(cfg, {
    targets: positionals,
    useDiff,
    scanAll,
    baseBranch: flags.base || null,
    includeGraph,
    includeNeighbors: Boolean(flags.neighbors),
  });
  const ms = Date.now() - startedAt;
  process.stderr.write(
    `[clarity] check (${result.scope}): ${result.files_scanned} files, ` +
      `${result.violations.length} violations in ${ms}ms\n`,
  );

  if (flags.json) {
    printJson(result);
  } else if (forceGraph) {
    const g = result.dependency_graph || { edges: [], cycles: [] };
    console.log(`Scope: ${result.scope} | Components: ${result.components_touched.length} | Edges: ${g.edges.length} | Cycles: ${g.cycles.length}`);
    for (const e of g.edges) console.log(`  ${e.from} -> ${e.to} (${e.count})`);
    for (const cyc of g.cycles) console.log(`  CYCLE: ${cyc.join(" -> ")}`);
  } else {
    console.log(
      `Scope: ${result.scope} | Files: ${result.files_scanned} | ` +
        `Components: ${result.components_touched.join(", ") || "none"}`,
    );
    console.log(
      `Violations: ${result.violations.length} (waived: ${result.waived_violations.length}, ` +
        `unowned: ${result.unowned_files.length})`,
    );
    for (const v of result.violations) {
      const loc = v.line ? `${v.file}:${v.line}` : v.file;
      console.log(`  [${v.severity}] (${v.rule}) ${loc} [${v.component}] — ${v.detail}`);
    }
    if (includeGraph && result.dependency_graph?.cycles.length) {
      for (const cyc of result.dependency_graph.cycles) {
        console.log(`  [P1] (cycle) ${cyc.join(" -> ")}`);
      }
    }
    if (result.fragmentation_signals?.length) {
      console.log(`Fragmentation signals (informational): ${result.fragmentation_signals.length} dir(s)`);
      for (const sig of result.fragmentation_signals.slice(0, 10)) {
        console.log(
          `  [info] ${sig.dir} [${sig.component}] (${sig.files} files, ${sig.total_loc} LOC) — ${sig.reasons.join("; ")}`,
        );
      }
    }
  }
  return flags["fail-on-violations"] && result.violations.length > 0 ? 2 : 0;
}

function cmdDiscover(argv) {
  const { flags } = parseFlags(argv, new Set(["config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const startedAt = Date.now();
  process.stderr.write("[clarity] discover: scanning packages and source modules...\n");
  const report = runDiscover(cfg);
  const ms = Date.now() - startedAt;
  process.stderr.write(
    `[clarity] discover: ${report.packages.length} packages, ${report.modules.length} module dirs, ` +
      `${report.files_scanned} files in ${ms}ms\n`,
  );
  if (flags.json) {
    printJson(report);
    return 0;
  }
  console.log(`Packages (${report.packages.length}): ${report.packages.map((p) => `${p.name} (${p.path})`).join(", ")}`);
  console.log(`Modules (${report.modules.length}):`);
  for (const m of report.modules) {
    const doc = m.doc_header ? ` — ${m.doc_header}` : "";
    console.log(`  ${m.path} (${m.files} files, ${m.non_test_loc} LOC)${doc}`);
  }
  return 0;
}

function cmdDoctor(argv) {
  const { flags } = parseFlags(argv, new Set(["config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const startedAt = Date.now();
  process.stderr.write("[clarity] doctor: checking boundaries, waivers, and ledger...\n");
  const report = runDoctor(cfg);
  const ms = Date.now() - startedAt;
  process.stderr.write(
    `[clarity] doctor: ${report.healthy ? "healthy" : `${report.issues.length} issue(s)`} in ${ms}ms\n`,
  );
  if (flags.json) {
    printJson(report);
  } else if (report.healthy) {
    console.log(
      `Healthy: ${report.components_count} components, ${report.waivers_count} waivers, ` +
        `${report.open_findings_count} open findings (${report.files_scanned} files scanned).`,
    );
  } else {
    console.log(`Doctor found ${report.issues.length} issue(s):`);
    for (const iss of report.issues) {
      console.log(`  [${iss.severity}] (${iss.kind}) ${iss.summary} -> ${iss.fix}`);
    }
  }
  return 0;
}

function cmdLedger(argv) {
  const sub = argv[0];
  if (!sub) throw new Error("ledger requires subcommand: init | list | stale | add | update");
  const rest = argv.slice(1);
  const cfg = loadBoundaries();

  if (sub === "init") {
    const res = initLedger(cfg.repoRoot);
    console.log(`${res.created ? "Initialized" : "Already exists"}: ${res.path}`);
    return 0;
  }

  if (sub === "list") {
    const { flags } = parseFlags(rest, new Set(["status", "component", "file"]));
    const items = listFindings(cfg.repoRoot, {
      status: flags.status || "open",
      component: flags.component || null,
      file: flags.file || null,
    });
    if (flags.json) {
      printJson(items);
      return 0;
    }
    if (items.length === 0) {
      console.log(`No findings with status=${flags.status || "open"}.`);
      return 0;
    }
    for (const f of items) {
      const stale = f.stale ? " [STALE]" : "";
      const ruleTag = f.rule ? ` <${f.rule}>` : "";
      console.log(`${f.id} [${f.severity}] (${f.category}, ${f.status}${stale}) [${f.component}]${ruleTag} ${f.title}`);
    }
    return 0;
  }

  if (sub === "stale") {
    const { flags } = parseFlags(rest);
    const items = listFindings(cfg.repoRoot, { status: "open" }).filter((f) => f.stale);
    if (flags.json) printJson(items);
    else if (items.length === 0) console.log("No stale open findings.");
    else for (const f of items) console.log(`${f.id} [STALE] [${f.component}] ${f.title}`);
    return 0;
  }

  if (sub === "add") {
    const { flags } = parseFlags(rest, new Set(["json"]));
    if (!flags.json) throw new Error("ledger add requires --json <file|->");
    const rawText = flags.json === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(flags.json, "utf8");
    const parsed = JSON.parse(rawText);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    printJson(addFindings(cfg.repoRoot, items));
    return 0;
  }

  if (sub === "update") {
    const { flags, positionals } = parseFlags(rest, new Set(["status", "note"]));
    const id = positionals[0];
    if (!id || !flags.status) throw new Error("ledger update requires <ID> --status <open|fixed|waived|wontfix>");
    const updated = updateFinding(cfg.repoRoot, id, { status: flags.status, note: flags.note || "" });
    printJson({ id: updated.id, status: updated.status });
    return 0;
  }

  throw new Error(`Unknown ledger subcommand: ${sub}`);
}

function cmdWaive(argv) {
  const { flags } = parseFlags(argv, new Set(["rule", "target", "reason", "match", "revisit", "finding"]));
  if (!flags.rule || !flags.target || !flags.reason) {
    throw new Error("waive requires --rule, --target, and --reason");
  }
  const cfg = loadBoundaries();
  const res = appendWaiver(cfg, {
    rule: flags.rule,
    target: flags.target,
    reason: flags.reason,
    match: flags.match || "",
    revisit: flags.revisit || "",
    findingId: flags.finding || null,
  });
  printJson(res);
  return 0;
}

function cmdVerify() {
  const cfg = loadBoundaries();
  if (cfg.verifyCommands.length === 0) {
    console.log("No verify_commands configured in .clarity/boundaries.json.");
    return 0;
  }
  for (const cmd of cfg.verifyCommands) {
    console.log(`==> ${cmd}`);
    const proc = spawnSync(cmd, { cwd: cfg.repoRoot, shell: true, stdio: "inherit" });
    if (proc.status !== 0) {
      console.error(`FAILED (exit ${proc.status ?? 1}): ${cmd}`);
      return proc.status ?? 1;
    }
  }
  console.log("All verify_commands passed.");
  return 0;
}

function cmdScore(argv) {
  const { flags } = parseFlags(argv, new Set(["json", "mode", "component"]));
  let items;
  if (flags.json) {
    const rawText = flags.json === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(flags.json, "utf8");
    const parsed = JSON.parse(rawText);
    items = Array.isArray(parsed) ? parsed : parsed.findings || [parsed];
  } else {
    const cfg = loadBoundaries();
    items = listFindings(cfg.repoRoot, { status: "open", component: flags.component || null });
  }
  const scored = computeScore(items, { mode: flags.mode || "review" });
  printJson(scored);
  return 0;
}

async function cmdVisualize(argv) {
  const { flags, positionals } = parseFlags(argv, new Set(["out", "port", "base", "config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const vizOpts = {
    targets: positionals,
    scanAll: Boolean(flags.all || (positionals.length === 0 && !flags.diff)),
    useDiff: Boolean(flags.diff),
    baseBranch: flags.base || null,
    configPath: flags.config || null,
    outPath: flags.out || null,
    port: flags.port !== undefined ? Number(flags.port) : undefined,
    open: Boolean(flags.open),
  };

  if (flags["no-serve"] || flags.export || flags.out) {
    const startedAt = Date.now();
    process.stderr.write("[clarity] visualize: exporting graph snapshot...\n");
    const res = runVisualize(cfg, vizOpts);
    const ms = Date.now() - startedAt;
    const m = res.meta;
    process.stderr.write(
      `[clarity] visualize: ${m.components_count} components, ${m.files_count} files, ` +
        `${m.symbols_count} symbols, ${m.call_edges_count} call edges -> ${Math.round(res.bytes / 1024)} KB in ${ms}ms\n`,
    );
    if (flags.json) {
      printJson(res);
      return 0;
    }
    console.log(`Data: ${res.data_path}`);
    console.log(`Viewer: ${res.viewer_path}`);
    console.log(`Summary: ${m.components_count} components · ${m.files_count} files · ${m.symbols_count} symbols · ${m.call_edges_count} call edges`);
    return 0;
  }

  process.stderr.write("[clarity] visualize: starting local viewer server...\n");
  const { server, getModel } = createVisualizeServer(cfg, vizOpts);
  const preferredPort = vizOpts.port !== undefined ? Number(vizOpts.port) : 4173;
  const port = await listenVisualizeServer(server, preferredPort);
  const url = `http://127.0.0.1:${port}/`;
  const m = getModel().meta;

  process.stderr.write(
    `[clarity] visualize: ${m.components_count} components, ${m.files_count} files, ` +
      `${m.symbols_count} symbols, ${m.call_edges_count} call edges\n`,
  );
  console.log(`Clarity Viewer: ${url}`);
  console.log(
    `Summary: ${m.components_count} components · ${m.files_count} files · ${m.symbols_count} symbols · ` +
      `${m.call_edges_count} call edges · ${m.violations_count} P0 violations · ${m.cycles_count} cycles`,
  );
  console.log("Press Ctrl+C to stop.");

  if (vizOpts.open) {
    tryOpenInBrowser(url);
  }

  return new Promise((resolve) => {
    const shutdown = () => {
      server.close(() => resolve(0));
      server.closeAllConnections?.();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

function cmdDiff(argv) {
  const { flags } = parseFlags(argv, new Set(["base", "out", "config"]));
  const cfg = loadBoundaries(null, flags.config || null);
  const res = collectGitDiff(cfg, flags.base || null);
  let outPath = null;
  if (flags.out) {
    outPath = path.resolve(cfg.repoRoot, flags.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, res.diff, "utf8");
  }
  if (flags.json) {
    printJson({
      base_branch: res.base_branch,
      changed_files: res.changed_files,
      untracked_files: res.untracked_files,
      out_path: outPath,
      bytes: Buffer.byteLength(res.diff, "utf8"),
    });
    return 0;
  }
  if (outPath) {
    console.log(`Wrote diff (${res.changed_files.length} changed, ${res.untracked_files.length} untracked) -> ${outPath}`);
  } else {
    process.stdout.write(res.diff);
  }
  return 0;
}

function cmdHooks(argv) {
  const action = (argv[0] || "status").toLowerCase();
  const rest = argv.slice(1);
  const { flags, positionals } = parseFlags(rest, new Set(["harness", "config"]));
  const cfg = loadBoundaries(null, flags.config || null);

  if (action === "status") {
    const st = getHooksStatus(cfg);
    if (flags.json) {
      printJson(st);
      return 0;
    }
    console.log(
      `Hooks: ${st.env_disabled ? "disabled (CLARITY_HOOK_DISABLED=1)" : st.enabled ? "enabled" : "disabled"}`,
    );
    for (const h of st.harnesses) {
      const det = h.detected ? "" : " (not detected)";
      console.log(`  ${h.harness.padEnd(12)} ${h.state.padEnd(12)} ${h.manifest}${det}`);
    }
    if (st.git_pre_commit.available) {
      console.log(`  ${"git".padEnd(12)} ${(st.git_pre_commit.wired ? "wired" : "not_wired").padEnd(12)} .git/hooks/pre-commit`);
    }
    return 0;
  }

  if (action === "on") {
    const requested = [];
    if (typeof flags.harness === "string") {
      requested.push(...flags.harness.split(",").map((s) => s.trim()).filter(Boolean));
    }
    requested.push(...positionals.filter((p) => ALL_HARNESSES.includes(p)));
    const res = enableHooks(cfg, {
      harnesses: requested,
      all: Boolean(flags.all),
      git: Boolean(flags.git),
    });
    if (flags.json) {
      printJson(res);
      return 0;
    }
    if (res.installed.length === 0) {
      console.log("No harness directories detected. Pass --all or --harness <name> (e.g. antigravity,claude,codex,cursor,gemini,copilot,grok).");
    } else {
      console.log(`Installed Clarity hooks for ${res.installed.length} harness(es):`);
      for (const it of res.installed) console.log(`  ${it.harness}: ${it.manifest}`);
    }
    if (res.git?.installed) console.log(`  git: .git/hooks/pre-commit`);
    for (const sk of res.skipped) console.log(`  skipped ${sk.harness} (${sk.reason})`);
    return 0;
  }

  if (action === "off") {
    const res = disableHooks(cfg);
    if (flags.json) printJson(res);
    else console.log("Clarity hooks disabled in .clarity/boundaries.json. Re-enable with `clarity hooks on`.");
    return 0;
  }

  if (action === "reset") {
    const res = resetHooks(cfg);
    if (flags.json) printJson(res);
    else {
      console.log(`Removed Clarity hook entries from ${res.removed.length} manifest(s)${res.git_removed ? " + git pre-commit" : ""}.`);
      for (const r of res.removed) console.log(`  ${r.harness}: ${r.action} ${r.manifest}`);
    }
    return 0;
  }

  throw new Error(`Unknown hooks action '${action}'. Expected: status | on | off | reset`);
}

function cmdHook(argv) {
  const harness = (argv[0] || "").toLowerCase();
  const event = (argv[1] || "post-edit").toLowerCase();
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  let payload = {};
  if (raw && raw.trim()) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = {};
    }
  }
  try {
    const response = evaluateHook(harness, event, payload);
    process.stdout.write(`${JSON.stringify(response)}\n`);
  } catch {
    // Hooks always fail open so a broken config never blocks editing
    process.stdout.write("{}\n");
  }
  return 0;
}

function parseProviderList(raw) {
  if (!raw) return [];
  if (raw === "all" || raw === "*") return [...ALL_HARNESSES];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function cmdInstallAction(action, argv) {
  const { flags } = parseFlags(argv, new Set(["providers", "scope", "source"]));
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

  if (action === "update") {
    const scope = flags.scope === "project" || flags.scope === "global" ? flags.scope : "all";
    const providers = parseProviderList(flags.providers);
    const sourceRoot = flags.source ? path.resolve(projectRoot, flags.source) : undefined;
    const res = updateSkill({ projectRoot, homeDir, sourceRoot, scope, providers });
    if (res.updated.length === 0 && res.skipped.length === 0) {
      console.log("No existing Clarity installation found. Run `npx skills add ctxswitch/clarity` to install.");
      return 0;
    }
    if (res.updated.length > 0) {
      console.log(`Updated Clarity to v${res.version}:`);
      for (const item of res.updated) {
        const shown = item.scope === "project" ? path.relative(projectRoot, item.path) : item.path;
        const verTag =
          item.mode === "updated" && item.from_version !== item.to_version
            ? ` (${item.from_version} -> ${item.to_version})`
            : ` (${item.mode})`;
        console.log(`  ${item.provider.padEnd(12)} [${item.scope}] ${shown}${verTag}`);
      }
    }
    for (const sk of res.skipped) {
      const shown = sk.scope === "project" ? path.relative(projectRoot, sk.path) : sk.path;
      console.log(`  skipped ${sk.provider} [${sk.scope}] ${shown}: ${sk.reason}`);
    }
    if (res.hooks?.installed?.length) {
      console.log(`Refreshed hooks: ${res.hooks.installed.map((h) => h.harness).join(", ")}`);
    }
    console.log("\nReload your coding agent to pick up updated skill files.");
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

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log("Usage: clarity <install|update|link|uninstall|context|discover|check|diff|graph|doctor|hooks|score|ledger|waive|verify|visualize> [options]");
    return 0;
  }
  try {
    if (cmd === "install" || cmd === "update" || cmd === "link" || cmd === "uninstall") {
      return await cmdInstallAction(cmd, rest);
    }
    if (cmd === "context") return cmdContext(rest);
    if (cmd === "discover") return cmdDiscover(rest);
    if (cmd === "check") return cmdCheck(rest);
    if (cmd === "diff") return cmdDiff(rest);
    if (cmd === "graph") return cmdCheck(rest, { forceGraph: true });
    if (cmd === "doctor") return cmdDoctor(rest);
    if (cmd === "hook") return cmdHook(rest);
    if (cmd === "hooks") return cmdHooks(rest);
    if (cmd === "score") return cmdScore(rest);
    if (cmd === "ledger") return cmdLedger(rest);
    if (cmd === "waive") return cmdWaive(rest);
    if (cmd === "verify") return cmdVerify();
    if (cmd === "visualize") return await cmdVisualize(rest);
    throw new Error(`Unknown command: ${cmd}`);
  } catch (err) {
    console.error(`clarity error: ${err.message}`);
    return 1;
  }
}
