/**
 * Health diagnostics for .clarity/boundaries.json and .clarity/ledger.json.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeFile, loadTsconfigAliases } from "./analyzers.mjs";
import { checkSingleFile } from "./checker.mjs";
import { globMatch } from "../core/config.mjs";
import { detectDocDrift } from "./docs.mjs";
import { walkRepoFiles } from "./files.mjs";
import { listFindings, stripLineRef } from "../core/ledger.mjs";

export function runDoctor(cfg) {
  const issues = [];

  if (!cfg.exists) {
    return {
      healthy: false,
      issues: [
        {
          kind: "missing_boundaries",
          severity: "route",
          summary: ".clarity/boundaries.json does not exist yet.",
          fix: "Run `clarity init` to establish the component ownership map.",
        },
      ],
    };
  }

  const allFiles = walkRepoFiles(cfg);

  // 1. Dead component globs
  for (const comp of cfg.components) {
    for (const pat of comp.paths) {
      const matched = allFiles.some((f) => globMatch(f, pat));
      if (!matched) {
        issues.push({
          kind: "dead_component_glob",
          severity: "warn",
          component: comp.name,
          target: pat,
          summary: `Component '${comp.name}' path glob '${pat}' matches 0 supported files.`,
          fix: "Update or remove the stale glob in .clarity/boundaries.json.",
        });
      }
    }
  }

  // 1b. Named architectural rules validation
  const compNames = new Set(cfg.components.map((c) => c.name));
  for (const r of cfg.rules) {
    if (!r.name || !r.statement) {
      issues.push({
        kind: "invalid_rule",
        severity: "warn",
        target: r.id || r.name || "(unnamed rule)",
        summary: "Named rule is missing a non-empty 'name' or 'statement'.",
        fix: "Fill in both 'name' and 'statement' in .clarity/boundaries.json.",
      });
    }
    for (const targetComp of r.applies_to) {
      if (targetComp !== "*" && !compNames.has(targetComp)) {
        issues.push({
          kind: "unknown_rule_component",
          severity: "warn",
          target: r.id || r.name,
          summary: `Rule '${r.name}' applies_to unknown component '${targetComp}'.`,
          fix: "Fix the component name in rules[].applies_to inside .clarity/boundaries.json.",
        });
      }
    }
  }

  // 2. Unowned directories (grouped to top 2 path segments so output stays concise)
  const tsAliases = loadTsconfigAliases(cfg.repoRoot);
  const unownedByDir = new Map();
  const rawViolations = [];
  for (const rel of allFiles) {
    const analysis = analyzeFile(cfg.repoRoot, rel, tsAliases);
    if (!analysis || analysis.isTestFile) continue;
    if (!cfg.ownerFor(rel)) {
      const parts = rel.split("/");
      const bucket = parts.length <= 2 ? parts[0] : `${parts[0]}/${parts[1]}`;
      unownedByDir.set(bucket, (unownedByDir.get(bucket) || 0) + 1);
    }
    rawViolations.push(...checkSingleFile(cfg, analysis, { applyWaivers: false }));
  }

  for (const [dir, count] of [...unownedByDir.entries()].sort()) {
    issues.push({
      kind: "unowned_files",
      severity: "mention",
      target: dir,
      summary: `${count} non-test file(s) under '${dir}' are not claimed by any component.`,
      fix: "Run `/clarity sync` to add them to a component or ignore_paths in .clarity/boundaries.json.",
    });
  }

  // 3. Unused or obsolete waivers
  const declaredCompNames = cfg.components.map((c) => c.name);
  for (const w of cfg.waivers) {
    if (w.rule === "component_cycle") {
      const matchedComps = declaredCompNames.filter((name) => globMatch(name, w.target));
      if (matchedComps.length === 0 && !w.target.includes("->") && !w.target.includes("<->")) {
        issues.push({
          kind: "dead_waiver",
          severity: "warn",
          target: w.id || w.target,
          summary: `Waiver ${w.id || "(no id)"} (component_cycle) target '${w.target}' matches 0 components.`,
          fix: "Remove the obsolete waiver from .clarity/boundaries.json.",
        });
      }
      continue;
    }

    const matchedFiles = allFiles.filter((f) => globMatch(f, w.target));
    if (matchedFiles.length === 0) {
      issues.push({
        kind: "dead_waiver",
        severity: "warn",
        target: w.id || w.target,
        summary: `Waiver ${w.id || "(no id)"} target '${w.target}' matches 0 files.`,
        fix: "Remove the obsolete waiver from .clarity/boundaries.json.",
      });
      continue;
    }

    if (w.rule === "forbid_imports") {
      const stillFires = rawViolations.some(
        (v) =>
          v.rule === w.rule &&
          globMatch(v.file, w.target) &&
          (!w.match || v.detail.includes(w.match)),
      );
      if (!stillFires) {
        issues.push({
          kind: "unused_waiver",
          severity: "warn",
          target: w.id || w.target,
          summary: `Waiver ${w.id || "(no id)"} (${w.rule} on '${w.target}') no longer suppresses any violation.`,
          fix: "Remove the unused waiver from .clarity/boundaries.json.",
        });
      }
    }
  }

  // 4. Orphaned or stale open ledger findings
  const openFindings = listFindings(cfg.repoRoot, { status: "open" });
  for (const f of openFindings) {
    const baseFiles = (f.files || []).map(stripLineRef);
    const missingFiles = baseFiles.filter((rel) => !fs.existsSync(path.join(cfg.repoRoot, rel)));
    if (baseFiles.length > 0 && missingFiles.length === baseFiles.length) {
      issues.push({
        kind: "orphaned_finding",
        severity: "warn",
        target: f.id,
        summary: `Open finding ${f.id} ('${f.title}') references deleted file(s): ${missingFiles.join(", ")}.`,
        fix: `Review and close with \`clarity ledger update ${f.id} --status fixed\`.`,
      });
    } else if (f.stale) {
      issues.push({
        kind: "stale_finding",
        severity: "mention",
        target: f.id,
        summary: `Open finding ${f.id} ('${f.title}') is stale (referenced files changed since last check).`,
        fix: "Re-verify in your next `clarity audit`.",
      });
    }
  }

  // 5. Broken documentation file/link references
  const docDrift = detectDocDrift(cfg, { maxFindings: 25 });
  for (const ref of docDrift.broken_references) {
    issues.push({
      kind: "broken_doc_ref",
      severity: "mention",
      target: `${ref.doc}:${ref.line}`,
      summary: `Doc ${ref.doc}:${ref.line} references missing path '${ref.ref}'.`,
      fix: "Run `/clarity align` to update or remove stale documentation references.",
    });
  }

  return {
    healthy: issues.length === 0,
    files_scanned: allFiles.length,
    components_count: cfg.components.length,
    waivers_count: cfg.waivers.length,
    open_findings_count: openFindings.length,
    issues,
  };
}
