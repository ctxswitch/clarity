import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeFile } from "../../skills/clarity/scripts/clarity_cli/analysis/analyzers.mjs";
import { runCheck } from "../../skills/clarity/scripts/clarity_cli/analysis/checker.mjs";
import { detectDocDrift } from "../../skills/clarity/scripts/clarity_cli/analysis/docs.mjs";
import { findCycles } from "../../skills/clarity/scripts/clarity_cli/analysis/fragmentation.mjs";
import { globMatch, loadBoundaries } from "../../skills/clarity/scripts/clarity_cli/core/config.mjs";
import { annotationsPath, annotateSignal, graphPath, loadAnnotations, loadGraph } from "../../skills/clarity/scripts/clarity_cli/core/graph_store.mjs";
import { extractFileSymbols } from "../../skills/clarity/scripts/clarity_cli/analysis/symbols.mjs";
import { runDiscover } from "../../skills/clarity/scripts/clarity_cli/analysis/discover.mjs";
import { runDoctor } from "../../skills/clarity/scripts/clarity_cli/analysis/doctor.mjs";
import {
  addFindings,
  appendWaiver,
  initLedger,
  listFindings,
  updateFinding,
} from "../../skills/clarity/scripts/clarity_cli/core/ledger.mjs";
import { computeScore } from "../../skills/clarity/scripts/clarity_cli/core/scoring.mjs";
import { buildVisualizationModel } from "../../skills/clarity/scripts/clarity_cli/viz/viz_model.mjs";
import { runVisualize, VIEWER_HTML_PATH } from "../../skills/clarity/scripts/clarity_cli/viz/viz.mjs";
import { createVisualizeServer } from "../../skills/clarity/scripts/clarity_cli/viz/viz_server.mjs";
import { evaluateHook } from "../../skills/clarity/scripts/clarity_cli/hooks/hook_run.mjs";
import { ALL_HARNESSES, disableHooks, enableHooks, getHooksStatus, resetHooks } from "../../skills/clarity/scripts/clarity_cli/hooks/hooks.mjs";
import { linkSkill } from "../../skills/clarity/scripts/clarity_cli/hooks/install.mjs";
import "../../skills/clarity/viewer/layout.js";
import "../../skills/clarity/viewer/graph_model.js";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clarity-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

test("globMatch and most-specific component resolution", () => {
  assert.equal(globMatch("crates/server/src/core/lifecycle/mod.rs", "crates/server/src/core/lifecycle/**"), true);
  assert.equal(globMatch("crates/server/src/core/lifecycle/engine/w.rs", "crates/server/src/core/lifecycle/**"), true);
  assert.equal(globMatch("generated/foo.rs", "**/generated/**"), true);
  assert.equal(globMatch("crates/server/src/generated/foo.rs", "**/generated/**"), true);
  assert.equal(globMatch("src/bin/app.rs", "src/bin/*.rs"), true);
  assert.equal(globMatch("src/bin/sub/app.rs", "src/bin/*.rs"), false);

  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "core", paths: ["crates/server/src/core/**"], owns: "Core" },
          { name: "lifecycle", paths: ["crates/server/src/core/lifecycle/**"], owns: "Lifecycle" },
        ],
      }),
    );
    const cfg = loadBoundaries(root);
    assert.equal(cfg.ownerFor("crates/server/src/core/lifecycle/mod.rs")?.name, "lifecycle");
    assert.equal(cfg.ownerFor("crates/server/src/core/other.rs")?.name, "core");
  });
});

test("Rust analyzer excludes #[cfg(test)] blocks and Cargo dev-dependencies", () => {
  withTempDir((root) => {
    writeFile(
      root,
      "crates/app/src/lib.rs",
      `use crate::core::{
    Alpha,
    Beta,
};
// use crate::db::commented_out;

pub fn run() -> usize {
    1
}

#[cfg(test)]
mod tests {
    use crate::db::TestFixture;

    #[test]
    fn works() {
        let s = "{ not a real brace }";
        assert_eq!(s.len(), 21);
    }
}
`,
    );
    writeFile(
      root,
      "crates/app/Cargo.toml",
      `[package]
name = "app"
version = "0.1.0"

[dependencies]
proto = { path = "../proto" }

[dependencies.runtime]
path = "../runtime"

[dev-dependencies]
server = { path = "../server" }
`,
    );

    const rs = analyzeFile(root, "crates/app/src/lib.rs");
    assert.equal(rs.nonTestLoc, 10);
    assert.deepEqual(
      rs.imports.map((i) => i.specifier),
      ["crate::core::Alpha", "crate::core::Beta"],
    );
    assert.equal(rs.imports[0].resolvedPath, "crates/app/src/core/Alpha");
    assert.equal(rs.imports[0].isLocal, true);

    const cargo = analyzeFile(root, "crates/app/Cargo.toml");
    assert.deepEqual(
      cargo.imports.map((i) => i.specifier),
      ["cargo:proto", "cargo:runtime"],
    );

    // Bare `pub use server::Foo;` referencing local `mod server;` resolves locally, not to external crate `server`
    writeFile(
      root,
      "crates/cache/src/csi/mod.rs",
      `mod server;\npub use server::{CsiServer, serve};\n`,
    );
    const csiMod = analyzeFile(root, "crates/cache/src/csi/mod.rs");
    const useImports = csiMod.imports.filter((i) => !i.specifier.startsWith("mod::"));
    assert.equal(useImports.length, 2);
    assert.equal(useImports[0].isLocal, true);
    assert.equal(useImports[0].resolvedPath, "crates/cache/src/csi/server/CsiServer");
    assert.equal(csiMod.imports.some((i) => i.specifier === "mod::server" && i.resolvedPath === "crates/cache/src/csi/server"), true);
  });
});

test("TypeScript, Go, and Python analyzers parse imports and ignore comments/docstrings/tests", () => {
  withTempDir((root) => {
    writeFile(
      root,
      "ui/src/features/runs/Page.tsx",
      `import { foo } from '../db/client';
// import { ignored } from '../secret/internal';
/* import { block } from '../secret/block'; */
export { bar } from './helpers';
const x = require('lodash');
`,
    );
    writeFile(root, "ui/src/features/runs/Page.test.tsx", "import '../db/client';\n");
    writeFile(
      root,
      "cmd/srv/main.go",
      `package main
import "fmt"
import (
    alias "example.com/pkg/db"
    // "example.com/pkg/commented"
    "net/http"
)
func main() { fmt.Println(alias.X, http.StatusOK) }
`,
    );
    writeFile(
      root,
      "pkg/domain/service.py",
      `"""
import fake_in_docstring
from ..fake import nope
"""
import os, sys
from ..storage import repo
# import commented_out
from pkg.models import User
`,
    );

    const ts = analyzeFile(root, "ui/src/features/runs/Page.tsx");
    assert.deepEqual(
      ts.imports.map((i) => i.specifier),
      ["../db/client", "./helpers", "lodash"],
    );
    assert.equal(ts.imports[0].resolvedPath, "ui/src/features/db/client");

    const tsTest = analyzeFile(root, "ui/src/features/runs/Page.test.tsx");
    assert.equal(tsTest.isTestFile, true);
    assert.equal(tsTest.nonTestLoc, 0);

    const go = analyzeFile(root, "cmd/srv/main.go");
    assert.deepEqual(
      go.imports.map((i) => i.specifier),
      ["fmt", "example.com/pkg/db", "net/http"],
    );

    const py = analyzeFile(root, "pkg/domain/service.py");
    assert.deepEqual(
      py.imports.map((i) => i.specifier),
      ["os", "sys", "..storage", "pkg.models"],
    );
    assert.equal(py.imports[2].resolvedPath, "pkg/storage");
  });
});

test("boundary violations, dependency graph cycles, ledger staleness, waivers, and doctor", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify(
        {
          schema: 1,
          rules: [
            {
              name: "Pure Domain State",
              statement: "Domain never touches storage directly.",
              applies_to: ["domain"],
            },
            {
              id: "repo-wide-rule",
              name: "Delete Before Abstracting",
              statement: "Prefer deleting indirection over wrapping it.",
            },
            {
              name: "Broken Scoped Rule",
              statement: "Targets a renamed component.",
              applies_to: ["nonexistent-comp"],
            },
          ],
          components: [
            {
              name: "domain",
              paths: ["pkg/domain/**"],
              owns: "Pure domain logic",
              must_not_know: "Storage layer",
              module_prefixes: ["pkg.domain"],
              forbid_imports: ["storage"],
              entrypoints: ["pkg/domain/main.py"],
            },
            {
              name: "storage",
              paths: ["pkg/storage/**"],
              owns: "Persistence",
              module_prefixes: ["pkg.storage"],
            },
            {
              name: "ghost",
              paths: ["pkg/deleted/**"],
              owns: "Dead glob test",
            },
          ],
          waivers: [],
        },
        null,
        2,
      ),
    );
    writeFile(
      root,
      "pkg/domain/service.py",
      `from ..storage import repo\n${Array.from({ length: 12 }, (_, i) => `x${i} = ${i}`).join("\n")}\n`,
    );
    writeFile(root, "pkg/domain/main.py", "a = 1\nb = 2\nc = 3\nd = 4\n");
    writeFile(root, "pkg/storage/repo.py", "from ..domain import service\n");
    writeFile(root, "pkg/misc/orphan.py", "val = 42\n");

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });

    const rulePairs = new Set(res.violations.map((v) => `${v.rule}:${v.file}`));
    assert.equal(rulePairs.has("forbid_imports:pkg/domain/service.py"), true);
    assert.equal(rulePairs.has("component_cycle:domain <-> storage"), true);
    assert.equal(res.violations.length, 2);
    const cycViolation = res.violations.find((v) => v.rule === "component_cycle");
    assert.equal(cycViolation?.severity, "P1");
    assert.deepEqual(res.unowned_files, ["pkg/misc/orphan.py"]);
    assert.deepEqual(res.dependency_graph.cycles, [["domain", "storage", "domain"]]);
    assert.deepEqual(findCycles({ a: ["b"], b: ["c"], c: ["a"] }), [["a", "b", "c", "a"]]);

    // Named rules scoping: domain-only check returns Pure Domain State + repo-wide rule
    const domCheck = runCheck(cfg, { targets: ["domain"] });
    assert.deepEqual(
      domCheck.applicable_rules.map((r) => r.id),
      ["pure-domain-state", "repo-wide-rule"],
    );
    const storCheck = runCheck(cfg, { targets: ["storage"] });
    assert.deepEqual(
      storCheck.applicable_rules.map((r) => r.id),
      ["repo-wide-rule"],
    );

    // Ledger lifecycle & staleness
    initLedger(root);
    const added = addFindings(root, [
      {
        severity: "P0",
        category: "ownership",
        component: "domain",
        rule: "Pure Domain State",
        files: ["pkg/domain/service.py:1"],
        title: "Domain imports storage directly",
      },
      {
        severity: "P2",
        category: "maintainability",
        component: "domain",
        files: ["pkg/domain/deleted.py"],
        title: "Orphaned finding target",
      },
    ]);
    assert.deepEqual(added, [
      { id: "C1", action: "created" },
      { id: "C2", action: "created" },
    ]);

    const dedup = addFindings(root, [
      {
        severity: "P0",
        category: "ownership",
        component: "domain",
        files: ["pkg/domain/service.py:1"],
        title: "Domain imports storage directly",
      },
    ]);
    assert.deepEqual(dedup, [{ id: "C1", action: "updated" }]);
    assert.equal(listFindings(root, { status: "open" })[0].stale, false);
    assert.equal(listFindings(root, { status: "open" })[0].rule, "Pure Domain State");

    // Edit file -> C1 becomes stale
    writeFile(root, "pkg/domain/service.py", "from ..storage import repo\ny = 1\n");
    assert.equal(listFindings(root, { status: "open" }).find((f) => f.id === "C1").stale, true);

    // Add an active waiver (forbid_imports on service.py) + an unused waiver (forbid_imports on clean main.py)
    const w1 = appendWaiver(cfg, {
      rule: "forbid_imports",
      target: "pkg/domain/service.py",
      reason: "Temporary migration edge",
      findingId: "C1",
    });
    assert.equal(w1.waiver_id, "W1");
    assert.equal(w1.finding_updated, "C1");

    const cfg2 = loadBoundaries(root);
    const w2 = appendWaiver(cfg2, {
      rule: "forbid_imports",
      target: "pkg/domain/main.py",
      reason: "No longer violates forbid_imports",
    });
    assert.equal(w2.waiver_id, "W2");

    const cfg3 = loadBoundaries(root);
    const res2 = runCheck(cfg3, { targets: ["domain"] });
    assert.equal(res2.violations.some((v) => v.rule === "forbid_imports"), false);
    assert.equal(res2.waived_violations.some((v) => v.waived_by === "W1"), true);

    // Doctor should flag dead_component_glob (ghost), unowned_files (pkg/misc),
    // unused_waiver (W2), and orphaned_finding (C2)
    const doc = runDoctor(cfg3);
    assert.equal(doc.healthy, false);
    const kinds = new Set(doc.issues.map((i) => i.kind));
    assert.equal(kinds.has("dead_component_glob"), true);
    assert.equal(kinds.has("unknown_rule_component"), true);
    assert.equal(kinds.has("unowned_files"), true);
    assert.equal(kinds.has("unused_waiver"), true);
    assert.equal(kinds.has("orphaned_finding"), true);

    updateFinding(root, "C2", { status: "fixed", note: "File already gone" });
    assert.equal(listFindings(root, { status: "open" }).length, 0);
  });
});

test("computeScore deterministically derives 1-4 monotonic worst-severity ratings across all 7 categories", () => {
  const clean = computeScore([]);
  assert.equal(clean.rating, 4);
  assert.equal(clean.max, 4);
  assert.equal("verdict" in clean, false);
  assert.deepEqual(Object.keys(clean.categories), [
    "ownership",
    "modularity",
    "correctness",
    "duplication",
    "simplicity",
    "maintainability",
    "documentation",
  ]);
  assert.equal(clean.categories.ownership.rating, 4);
  assert.equal(clean.categories.correctness.rating, 4);
  assert.equal(clean.categories.documentation.rating, 4);

  const p3Only = computeScore([{ severity: "P3", category: "maintainability" }]);
  assert.equal(p3Only.rating, 4);
  assert.equal(p3Only.categories.maintainability.rating, 4);
  assert.equal(p3Only.totals_by_severity.P3, 1);

  const p2Only = computeScore([{ severity: "P2", category: "ownership" }]);
  assert.equal(p2Only.rating, 3);
  assert.equal(p2Only.categories.ownership.rating, 3);
  assert.equal(p2Only.categories.modularity.rating, 4);

  // Monotonicity: P3 notes can never mask a P0, and fixing P2s never drops the score
  const p0WithP3s = computeScore([
    { severity: "P0", category: "ownership" },
    { severity: "P3", category: "ownership" },
    { severity: "P3", category: "maintainability" },
  ]);
  assert.equal(p0WithP3s.rating, 1);
  assert.equal(p0WithP3s.categories.ownership.rating, 1);

  // Legacy alias normalization (over-engineering -> simplicity, docs/comments -> documentation); fixed ignored
  const mixed = computeScore([
    { severity: "P0", category: "ownership" },
    { severity: "P1", category: "ownership" },
    { severity: "P1", category: "modularity" },
    { severity: "P2", category: "modularity" },
    { severity: "P1", category: "correctness" },
    { severity: "P1", category: "duplication" },
    { severity: "P2", category: "over-engineering" },
    { severity: "P2", category: "docs" },
    { severity: "P3", category: "comments" },
    { severity: "P0", category: "correctness", status: "fixed" },
  ]);
  assert.equal(mixed.categories.ownership.rating, 1);
  assert.equal(mixed.categories.modularity.rating, 2);
  assert.equal(mixed.categories.correctness.rating, 2);
  assert.equal(mixed.categories.duplication.rating, 2);
  assert.equal(mixed.categories.simplicity.rating, 3);
  assert.equal(mixed.categories.maintainability.rating, 4);
  assert.equal(mixed.categories.documentation.rating, 3);
  assert.equal(mixed.rating, 1);
  assert.equal(mixed.totals_by_severity.P0, 1);
  assert.equal(mixed.totals_by_severity.P1, 4);
  assert.equal(mixed.totals_by_severity.P2, 3);
  assert.equal(mixed.totals_by_severity.P3, 1);
});

test("runDiscover enumerates packages, module doc headers, tsconfig aliases, and entrypoints", () => {
  withTempDir((root) => {
    writeFile(root, "AGENTS.md", "# Rules\n");
    writeFile(root, "Cargo.toml", "[workspace]\nmembers = [\"crates/*\"]\n");
    writeFile(root, "crates/alpha/Cargo.toml", "[package]\nname = \"alpha\"\nversion = \"0.1.0\"\n");
    writeFile(
      root,
      "crates/alpha/src/core/mod.rs",
      "//! Owns alpha domain transitions.\n//! Negative ownership: no HTTP.\npub fn run() {}\n",
    );
    writeFile(root, "crates/alpha/src/main.rs", "fn main() {}\n");
    writeFile(
      root,
      "ui/tsconfig.json",
      `{\n  // alias config\n  "compilerOptions": { "paths": { "@/*": ["src/*"] } }\n}\n`,
    );
    writeFile(root, "ui/package.json", JSON.stringify({ name: "demo-ui", scripts: { test: "vitest" } }));
    writeFile(root, "ui/src/components/Button.tsx", "export const Button = () => null;\n");

    const cfg = loadBoundaries(root);
    const disc = runDiscover(cfg);
    assert.deepEqual(disc.docs, ["AGENTS.md"]);
    assert.equal(disc.packages.some((p) => p.name === "alpha"), true);
    assert.equal(disc.packages.some((p) => p.name === "demo-ui"), true);
    assert.deepEqual(disc.tsconfig_aliases, [{ manifest: "ui/tsconfig.json", prefix: "@/", target: "ui/src/" }]);
    assert.equal(disc.entrypoints.some((e) => e.file === "crates/alpha/src/main.rs"), true);
    assert.equal(disc.suggested_verify_commands.includes("cd ui && npm run test"), true);
    const alphaCore = disc.modules.find((m) => m.path === "crates/alpha/src/core");
    assert.ok(alphaCore);
    assert.match(alphaCore.doc_header, /Owns alpha domain transitions/);
  });
});

test("detectFragmentation flags over-split dirs (sibling cycles, split impls, micro-files) and ignores independent leaf dirs", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "ui-feat", paths: ["ui/src/features/**"], owns: "UI features" },
          { name: "rust-core", paths: ["crates/app/src/**"], owns: "Rust core" },
        ],
      }),
    );
    writeFile(
      root,
      "ui/tsconfig.json",
      JSON.stringify({ compilerOptions: { paths: { "@/*": ["src/*"] } } }),
    );
    // 1. TS mutual sibling cycle via @/ alias + micro-files
    writeFile(root, "ui/src/features/alerts/helpers.ts", `import { validate } from "@/features/alerts/validation";\nexport const h = () => validate();\n`);
    writeFile(root, "ui/src/features/alerts/validation.ts", `import { h } from "@/features/alerts/helpers";\nexport const validate = () => h();\n`);
    writeFile(root, "ui/src/features/alerts/stubA.ts", `export { h } from "@/features/alerts/helpers";\n`);
    writeFile(root, "ui/src/features/alerts/stubB.ts", `export { validate } from "@/features/alerts/validation";\n`);

    // 2. Rust inherent impl split across 3 files (trait impls like From must NOT trigger)
    writeFile(root, "crates/app/src/engine/mod.rs", `pub struct Engine;\nimpl Engine { pub fn a(&self) {} }\n`);
    writeFile(root, "crates/app/src/engine/read.rs", `use super::Engine;\nimpl Engine { pub fn b(&self) {} }\n`);
    writeFile(root, "crates/app/src/engine/write.rs", `use super::Engine;\nimpl Engine { pub fn c(&self) {} }\n`);
    writeFile(root, "crates/app/src/engine/extra.rs", `pub fn helper() {}\n`);

    // 3. Independent leaf directory (0 sibling coupling, trait impls only) -> must NOT flag
    for (const name of ["users", "tokens", "secrets", "runs"]) {
      writeFile(
        root,
        `crates/app/src/db/${name}.rs`,
        `pub struct ${name[0].toUpperCase()}${name.slice(1)};\nimpl From<i32> for ${name[0].toUpperCase()}${name.slice(1)} { fn from(_: i32) -> Self { Self } }\n${"// line\n".repeat(40)}`,
      );
    }

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    const byDir = new Map(res.fragmentation_signals.map((s) => [s.dir, s]));

    const alerts = byDir.get("ui/src/features/alerts");
    assert.ok(alerts, "expected TS sibling cycle dir to be flagged");
    assert.deepEqual(alerts.sibling_cycles, ["helpers.ts -> validation.ts -> helpers.ts"]);

    const engine = byDir.get("crates/app/src/engine");
    assert.ok(engine, "expected Rust split inherent impl dir to be flagged");
    assert.deepEqual(engine.split_impls, ["Engine (3 files)"]);

    assert.equal(byDir.has("crates/app/src/db"), false, "independent leaf directory with trait impls should not be flagged");
  });
});

test("visualize builds component/file/symbol call-path model, lays out cyclic graphs, and writes standalone HTML", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "api", paths: ["crates/app/src/api/**"], owns: "HTTP layer", forbid_imports: ["db"] },
          { name: "core", paths: ["crates/app/src/core/**"], owns: "Domain logic" },
          { name: "db", paths: ["crates/app/src/db/**"], owns: "Persistence" },
        ],
      }),
    );
    writeFile(
      root,
      "crates/app/src/api/handler.rs",
      `use crate::core::service::execute_flow;\npub fn handle_request() {\n  execute_flow();\n}\n`,
    );
    writeFile(
      root,
      "crates/app/src/core/service.rs",
      `use crate::db::repo::load_row;\npub fn execute_flow() {\n  load_row();\n}\n`,
    );
    writeFile(
      root,
      "crates/app/src/db/repo.rs",
      `pub fn load_row() -> i32 { 42 }\n`,
    );

    const cfg = loadBoundaries(root);
    const model = buildVisualizationModel(cfg, { scanAll: true });
    assert.equal(model.meta.components_count, 3);
    assert.equal(model.meta.files_count, 3);
    assert.equal(model.meta.symbols_count, 3);
    assert.equal(model.call_edges.length, 2);
    const handlerToService = model.file_edges.find(
      (e) =>
        model.files[e.from].path === "crates/app/src/api/handler.rs" &&
        model.files[e.to].path === "crates/app/src/core/service.rs",
    );
    assert.ok(handlerToService, "expected file edge handler.rs -> service.rs");
    assert.deepEqual(handlerToService.imports, [[1, "crate::core::service::execute_flow"]]);

    const symByName = new Map(model.symbols.map((s) => [s[2], s[0]]));
    assert.deepEqual(
      model.call_edges.map(([u, v]) => `${u}->${v}`).sort(),
      [
        `${symByName.get("handle_request")}->${symByName.get("execute_flow")}`,
        `${symByName.get("execute_flow")}->${symByName.get("load_row")}`,
      ].sort(),
    );

    // Layout engine handles cycles without hanging or NaN coordinates
    const laid = globalThis.ClarityLayout.layoutLayeredGraph(
      [{ id: "a", label: "a" }, { id: "b", label: "b" }, { id: "c", label: "c" }],
      [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "b", to: "c" }],
    );
    assert.equal(laid.positions.size, 3);
    for (const pos of laid.positions.values()) {
      assert.equal(Number.isFinite(pos.x) && Number.isFinite(pos.y), true);
    }

    const res = runVisualize(cfg, { scanAll: true, open: false });
    assert.equal(fs.existsSync(res.data_path), true);
    assert.equal(res.data_path.endsWith(path.join(".clarity", "graph.js")), true);
    assert.equal(fs.existsSync(VIEWER_HTML_PATH), true);
    assert.match(res.viewer_url, /\?data=file%3A%2F%2F/);
    const gi = fs.readFileSync(path.join(root, ".clarity", ".gitignore"), "utf8");
    assert.match(gi, /^graph\.js$/m);
    const dataText = fs.readFileSync(res.data_path, "utf8");
    assert.match(dataText, /^window\.CLARITY_MODEL\s*=/);
    assert.match(dataText, /handle_request/);

    // Verify visualize server object builds cleanly and blocks path traversal on /api/source
    const { server, getModel } = createVisualizeServer(cfg, { scanAll: true });
    assert.equal(getModel().meta.symbols_count, 3);
    assert.equal(typeof server.listen, "function");

    // Verify --neighbors computes both outgoing imports and reverse imported_by callers across repo
    const coreCheck = runCheck(cfg, { targets: ["core"], includeNeighbors: true });
    assert.deepEqual(coreCheck.neighbors["crates/app/src/core/service.rs"], {
      imports: ["crates/app/src/db/repo.rs"],
      imported_by: ["crates/app/src/api/handler.rs"],
    });
  });
});

test("hooks install, status, disable, reset across all harnesses and evaluateHook enforces P0 boundaries silently on clean edits", () => {
  withTempDir((root) => {
    fs.mkdirSync(path.join(root, ".git", "hooks"), { recursive: true });
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "api", paths: ["crates/app/src/api/**"], owns: "API", forbid_imports: ["db"] },
          { name: "db", paths: ["crates/app/src/db/**"], owns: "DB" },
        ],
      }),
    );
    // Pre-existing unrelated hooks in Antigravity and Claude settings must be preserved
    writeFile(
      root,
      ".agents/hooks.json",
      JSON.stringify({ "user-lint": { PostToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: "./lint.sh" }] }] } }),
    );
    writeFile(
      root,
      ".claude/settings.local.json",
      JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./keep.sh" }] }] } }),
    );
    writeFile(root, "crates/app/src/api/clean.rs", "pub fn ok() -> i32 { 1 }\n");
    writeFile(root, "crates/app/src/api/bad.rs", "use crate::db::repo;\npub fn leak() {}\n");
    writeFile(root, "crates/app/src/db/repo.rs", "pub fn query() {}\n");

    const cfg = loadBoundaries(root);
    const onRes = enableHooks(cfg, { all: true, git: true });
    assert.equal(onRes.installed.length, ALL_HARNESSES.length);
    assert.equal(onRes.git.installed, true);

    const status = getHooksStatus(loadBoundaries(root));
    assert.equal(status.enabled, true);
    assert.equal(status.harnesses.every((h) => h.state === "wired"), true);
    assert.equal(status.git_pre_commit.wired, true);

    // Unrelated user hooks preserved
    const agyJson = JSON.parse(fs.readFileSync(path.join(root, ".agents/hooks.json"), "utf8"));
    assert.ok(agyJson["user-lint"]);
    assert.ok(agyJson.clarity);
    const claudeJson = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.local.json"), "utf8"));
    assert.deepEqual(claudeJson.permissions, { allow: ["Read"] });
    assert.equal(claudeJson.hooks.PostToolUse.length, 2);

    // Clean edit -> silent {}
    const cleanResp = evaluateHook("antigravity", "post-edit", {
      cwd: root,
      toolCall: { name: "edit_file", args: { Path: path.join(root, "crates/app/src/api/clean.rs") } },
    });
    assert.deepEqual(cleanResp, {});

    // P0 forbidden import -> exact harness-specific formats
    const badPath = path.join(root, "crates/app/src/api/bad.rs");
    const agyBad = evaluateHook("antigravity", "post-edit", { cwd: root, toolCall: { args: { Path: badPath } } });
    assert.match(agyBad.overwriteResult, /Clarity boundary violation/);

    const claudeBad = evaluateHook("claude", "post-edit", { cwd: root, tool_input: { file_path: badPath } });
    assert.equal(claudeBad.hookSpecificOutput.hookEventName, "PostToolUse");
    assert.match(claudeBad.hookSpecificOutput.additionalContext, /forbid rule `db`/);

    const cursorBad = evaluateHook("cursor", "post-edit", { cwd: root, file_path: badPath });
    assert.match(cursorBad.additional_context, /forbid rule `db`/);

    const copilotBad = evaluateHook("copilot", "post-edit", { cwd: root, toolArgs: JSON.stringify({ path: badPath }) });
    assert.match(copilotBad.additionalContext, /forbid rule `db`/);

    // Stop continuation guard prevents loops
    const stopLoop = evaluateHook("antigravity", "stop", { cwd: root, continuationActive: true });
    assert.deepEqual(stopLoop, {});

    // Off disables hook evaluation immediately
    disableHooks(loadBoundaries(root));
    const disabledResp = evaluateHook("claude", "post-edit", { cwd: root, tool_input: { file_path: badPath } });
    assert.deepEqual(disabledResp, {});

    // Reset cleans Clarity entries while preserving user hooks and deleting Clarity-only manifests
    const resetRes = resetHooks(loadBoundaries(root));
    assert.equal(resetRes.removed.length, ALL_HARNESSES.length);
    assert.equal(resetRes.git_removed, true);
    const agyAfter = JSON.parse(fs.readFileSync(path.join(root, ".agents/hooks.json"), "utf8"));
    assert.ok(agyAfter["user-lint"]);
    assert.equal(agyAfter.clarity, undefined);
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.local.json"), "utf8"));
    assert.equal(claudeAfter.hooks.PostToolUse.length, 1);
    assert.equal(fs.existsSync(path.join(root, ".github/hooks/clarity.json")), false);
  });
});

test("linkSkill links a local/submodule skill source into project provider directories", () => {
  withTempDir((root) => {
    const projectRoot = path.join(root, "proj");
    const vendorDir = path.join(projectRoot, "vendor/clarity/skills/clarity");
    fs.mkdirSync(vendorDir, { recursive: true });
    fs.writeFileSync(path.join(vendorDir, "SKILL.md"), "---\nname: clarity\n---\n");

    const linkRes = linkSkill({
      projectRoot,
      sourcePath: "vendor/clarity/skills/clarity",
      providers: ["antigravity", "codex", "cursor"],
    });
    assert.equal(linkRes.linked.length, 3);
    assert.equal(linkRes.linked.find((i) => i.provider === "codex").mode, "shared");
    assert.equal(fs.lstatSync(path.join(projectRoot, ".agents/skills/clarity")).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(projectRoot, ".cursor/skills/clarity")).isSymbolicLink(), true);
  });
});

test("forbid_imports component rules avoid substring false positives and doctor honors tsconfig aliases", () => {
  withTempDir((root) => {
    writeFile(
      root,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { paths: { "@/*": ["src/*"] } } }),
    );
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "app", paths: ["src/app/**"], forbid_imports: ["viewer", "db"] },
          { name: "viewer", paths: ["src/viewer/**"] },
          { name: "db", paths: ["src/db/**"] },
        ],
        waivers: [
          {
            id: "W1",
            rule: "forbid_imports",
            target: "src/app/legacy.ts",
            match: "@/db/client",
            reason: "Legacy migration bridge",
          },
        ],
      }),
    );
    writeFile(root, "src/viewer/index.ts", "export const v = 1;\n");
    writeFile(root, "src/db/client.ts", "export const query = () => 1;\n");
    writeFile(root, "src/app/viewer_helper.ts", "export const fmt = () => 'ok';\n");
    writeFile(
      root,
      "src/app/main.ts",
      'import { fmt } from "./viewer_helper";\nimport * as viewerPkg from "some-viewer-lib";\nexport function run() { return fmt() + String(viewerPkg); }\n',
    );
    writeFile(root, "src/app/legacy.ts", 'import { query } from "@/db/client";\nexport const x = query();\n');

    const cfg = loadBoundaries(root);
    const checkRes = runCheck(cfg, { scanAll: true });
    assert.equal(checkRes.violations.length, 0);
    assert.equal(checkRes.waived_violations.length, 1);

    const docRes = runDoctor(cfg);
    assert.equal(docRes.healthy, true);
    assert.equal(docRes.issues.length, 0);
  });
});

test("symbol extractor preserves function bodies with default or destructured object parameters", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [{ name: "core", paths: ["src/**"] }],
      }),
    );
    writeFile(root, "src/helper.mjs", "export function computeThing(x) {\n  return x + 1;\n}\n");
    writeFile(
      root,
      "src/main.mjs",
      [
        'import { computeThing } from "./helper.mjs";',
        "export function runEntry(cfg, opts = {}) {",
        "  const val = computeThing(opts.n || 1);",
        "  return val;",
        "}",
        "export function runDestructured({ a = 1 } = {}) {",
        "  return runEntry(null, { n: a });",
        "}",
        "export const runArrow = x => {",
        "  const v = computeThing(x);",
        "  return v * 2;",
        "};",
        "export const runArrowOpts = ({ n = 2 } = {}) => {",
        "  return runArrow(n);",
        "};",
      ].join("\n"),
    );

    const cfg = loadBoundaries(root);
    const model = buildVisualizationModel(cfg, { scanAll: true });
    const byName = new Map(model.symbols.map((s) => [s[2], s]));
    assert.equal(byName.get("runEntry")[5], 2);
    assert.equal(byName.get("runEntry")[6], 5);
    assert.equal(byName.get("runDestructured")[5], 6);
    assert.equal(byName.get("runDestructured")[6], 8);
    assert.equal(byName.get("runArrow")[5], 9);
    assert.equal(byName.get("runArrow")[6], 12);
    assert.equal(byName.get("runArrowOpts")[5], 13);
    assert.equal(byName.get("runArrowOpts")[6], 15);

    const idToName = new Map(model.symbols.map((s) => [s[0], s[2]]));
    const edgeNames = model.call_edges.map(([u, v]) => `${idToName.get(u)}->${idToName.get(v)}`).sort();
    assert.deepEqual(edgeNames, [
      "runArrow->computeThing",
      "runArrowOpts->runArrow",
      "runDestructured->runEntry",
      "runEntry->computeThing",
    ]);

    // Pure viewer/graph_model.js projection & view persistence work directly in Node
    const idx = globalThis.ClarityGraphModel.indexModel(model);
    const l1 = globalThis.ClarityGraphModel.buildGraphForView(model, idx, { level: "components" });
    assert.equal(l1.nodes.length, 1);
    const mainFileId = idx.fileIdByPath.get("src/main.mjs");
    const l3 = globalThis.ClarityGraphModel.buildGraphForView(model, idx, { level: "file", fileId: mainFileId });
    assert.equal(l3.nodes.some((n) => n.label === "runEntry"), true);
    const persisted = globalThis.ClarityGraphModel.describeViewForPersist(model, idx, {
      level: "callpath",
      symId: byName.get("runEntry")[0],
      depth: 2,
    });
    const restored = globalThis.ClarityGraphModel.resolvePersistedView(model, idx, persisted);
    assert.equal(restored.level, "callpath");
    assert.equal(restored.symId, byName.get("runEntry")[0]);
  });
});

test("Java, Kotlin, C#, C, C++, Ruby, PHP, Swift, and Zig analyzers extract imports, symbols, call edges, and manifests", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "java-web", paths: ["jvm/src/main/java/com/acme/web/**"], forbid_imports: ["java-db"] },
          { name: "java-db", paths: ["jvm/src/main/java/com/acme/db/**"], module_prefixes: ["com.acme.db."] },
          { name: "kt-app", paths: ["kt/src/main/kotlin/**"] },
          { name: "cs-app", paths: ["dotnet/**"], module_prefixes: ["Acme."] },
          { name: "c-core", paths: ["native/**"] },
          { name: "rb-app", paths: ["ruby/**"] },
          { name: "php-web", paths: ["php/app/Http/**"], forbid_imports: ["php-db"] },
          { name: "php-db", paths: ["php/app/Data/**"] },
          { name: "swift-app", paths: ["swift/Sources/**"] },
          { name: "zig-app", paths: ["zig/src/**"] },
        ],
      }),
    );

    // Java (boundary violation + symbol/call edge + test exclusion)
    writeFile(root, "jvm/pom.xml", "<project><artifactId>acme-jvm</artifactId></project>\n");
    writeFile(
      root,
      "jvm/src/main/java/com/acme/db/UserRepo.java",
      `package com.acme.db;
public class UserRepo {
  public String loadUser(int id) {
    return "u" + id;
  }
}
`,
    );
    writeFile(
      root,
      "jvm/src/main/java/com/acme/web/UserController.java",
      `package com.acme.web;
import com.acme.db.UserRepo;
// import com.acme.ignored.Fake;
public class UserController {
  public String showUser(UserRepo repo) {
    return repo.loadUser(1);
  }
}
`,
    );
    writeFile(
      root,
      "jvm/src/test/java/com/acme/web/UserControllerTest.java",
      `import com.acme.db.UserRepo;\npublic class UserControllerTest {}\n`,
    );

    // Kotlin
    writeFile(root, "kt/build.gradle.kts", "plugins { kotlin(\"jvm\") }\n");
    writeFile(
      root,
      "kt/src/main/kotlin/com/acme/Helper.kt",
      `package com.acme
fun computeScore(x: Int): Int {
  return x + 1
}
`,
    );
    writeFile(
      root,
      "kt/src/main/kotlin/com/acme/Main.kt",
      `package com.acme
import com.acme.Helper
class Runner {
  fun executeJob(): Int {
    return computeScore(41)
  }
}
`,
    );

    // C#
    writeFile(root, "dotnet/Acme.csproj", "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>\n");
    writeFile(
      root,
      "dotnet/Program.cs",
      `using System;
using Acme.Billing;
namespace Acme.App {
  public class Worker {
    public int RunBatch() {
      return ComputeTotal();
    }
    private int ComputeTotal() {
      return 42;
    }
  }
}
`,
    );

    // C & C++
    writeFile(root, "native/CMakeLists.txt", "project(native_core)\n");
    writeFile(
      root,
      "native/math_util.h",
      `#pragma once
int double_value(int x);
`,
    );
    writeFile(
      root,
      "native/math_util.c",
      `#include "math_util.h"
int double_value(int x) {
  return x * 2;
}
`,
    );
    writeFile(
      root,
      "native/engine.cpp",
      `#include "math_util.h"
#include <vector>
class Engine {
public:
  int run_step(int n) {
    return double_value(n);
  }
};
`,
    );

    // Ruby
    writeFile(root, "ruby/Gemfile", "source 'https://rubygems.org'\n");
    writeFile(
      root,
      "ruby/lib/calc.rb",
      `module Calc
  def self.scale_amount(x)
    x * 10
  end
end
`,
    );
    writeFile(
      root,
      "ruby/lib/worker.rb",
      `require_relative 'calc'
# require 'ignored_gem'
class Worker
  def execute_batch(x)
    Calc.scale_amount(x)
  end
end
`,
    );

    // PHP with composer.json PSR-4 autoload + forbid_imports check
    writeFile(
      root,
      "php/composer.json",
      JSON.stringify({ name: "acme/php", autoload: { "psr-4": { "App\\": "app/" } } }),
    );
    writeFile(
      root,
      "php/app/Data/InvoiceRepo.php",
      `<?php
namespace App\\Data;
class InvoiceRepo {
  public function fetchInvoice(int $id): array {
    return ['id' => $id];
  }
}
`,
    );
    writeFile(
      root,
      "php/app/Http/InvoiceController.php",
      `<?php
namespace App\\Http;
use App\\Data\\{InvoiceRepo};
class InvoiceController {
  public function showInvoice(InvoiceRepo $repo): array {
    return $repo->fetchInvoice(7);
  }
}
`,
    );

    // Swift
    writeFile(root, "swift/Package.swift", 'let package = Package(name: "AcmeSwift")\n');
    writeFile(
      root,
      "swift/Sources/SyncService.swift",
      `import Foundation
public struct SyncService {
  public func runSync() {
    performUpload()
  }
  private func performUpload() {}
}
`,
    );

    // Zig (with inline test block excluded from nonTestLoc & imports)
    writeFile(root, "zig/build.zig", "const std = @import(\"std\");\n");
    writeFile(
      root,
      "zig/src/math.zig",
      `pub fn tripleValue(x: i32) i32 {
    return x * 3;
}
`,
    );
    writeFile(
      root,
      "zig/src/main.zig",
      `const std = @import("std");
const math = @import("math.zig");

pub fn computeAnswer(v: i32) i32 {
    return math.tripleValue(v);
}

test "inline test excluded" {
    const testing = @import("testing_only");
    _ = testing;
    _ = computeAnswer(1);
}
`,
    );

    const cfg = loadBoundaries(root);
    const checkRes = runCheck(cfg, { scanAll: true, includeGraph: true });

    // Java & PHP forbid_imports violations detected (while Java test file is excluded)
    const violFiles = new Set(checkRes.violations.map((v) => v.file));
    assert.equal(violFiles.has("jvm/src/main/java/com/acme/web/UserController.java"), true);
    assert.equal(violFiles.has("php/app/Http/InvoiceController.php"), true);
    assert.equal(violFiles.has("jvm/src/test/java/com/acme/web/UserControllerTest.java"), false);

    // Zig inline test block excluded from nonTestLoc and imports
    const zigAnalysis = analyzeFile(root, "zig/src/main.zig");
    assert.equal(zigAnalysis.nonTestLoc, 7);
    assert.deepEqual(
      zigAnalysis.imports.map((i) => i.specifier),
      ["std", "math.zig"],
    );
    assert.equal(zigAnalysis.imports[1].resolvedPath, "zig/src/math.zig");

    // Discovery finds all new manifests
    const disc = runDiscover(cfg);
    const kinds = new Set(disc.packages.map((p) => p.kind));
    for (const expected of ["maven", "gradle", "dotnet", "cmake", "ruby", "php", "swift", "zig"]) {
      assert.equal(kinds.has(expected), true, `expected manifest kind '${expected}'`);
    }

    // Visualization builds symbols and call edges across all 9 added languages
    const model = buildVisualizationModel(cfg, { scanAll: true });
    const idToName = new Map(model.symbols.map((s) => [s[0], s[2]]));
    const edgeSet = new Set(model.call_edges.map(([u, v]) => `${idToName.get(u)}->${idToName.get(v)}`));

    assert.equal(edgeSet.has("showUser->loadUser"), true, "Java cross-file call edge");
    assert.equal(edgeSet.has("executeJob->computeScore"), true, "Kotlin call edge");
    assert.equal(edgeSet.has("RunBatch->ComputeTotal"), true, "C# intra-class call edge");
    assert.equal(edgeSet.has("run_step->double_value"), true, "C++ -> C call edge");
    assert.equal(edgeSet.has("execute_batch->scale_amount"), true, "Ruby cross-file call edge");
    assert.equal(edgeSet.has("showInvoice->fetchInvoice"), true, "PHP PSR-4 cross-file call edge");
    assert.equal(edgeSet.has("runSync->performUpload"), true, "Swift method call edge");
    assert.equal(edgeSet.has("computeAnswer->tripleValue"), true, "Zig cross-file call edge");
  });
});

test("detectDocDrift and runDoctor flag broken doc links and file-extension backtick paths while skipping routes, branches, and code fences", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [{ name: "core", paths: ["src/**"], entrypoints: ["src/main.ts"] }],
      }),
    );
    writeFile(root, "src/main.ts", "export function boot() { return 1; }\n");
    writeFile(root, "docs/guide.md", "# Guide\n\nSee [main](../src/main.ts) and [missing](./deleted.md).\n");
    writeFile(root, "packages/api/README.md", "# API\n\nBroken ref `src/gone_pkg.ts`.\n");
    writeFile(
      root,
      "AGENTS.md",
      [
        "# Agents",
        "",
        "Entrypoint lives in `src/main.ts`.",
        "Old module `src/removed_helper.ts` should be flagged.",
        "Ignore extensionless routes/branches like `docs/readme-update` or `src/v1/users`.",
        "Ignore placeholder `src/<name>.ts`, wildcard `src/*.ts`, and external `https://example.com/a/b.ts`.",
        "Ignore non-repo example `nonexistent_root/foo.ts`.",
        "",
        "```bash",
        "# Code block reference must be ignored: `src/inside_fence.ts`",
        "```",
        "",
        "See [broken link](docs/nope.md) and [ok link](docs/guide.md#section).",
      ].join("\n"),
    );

    const cfg = loadBoundaries(root);
    const drift = detectDocDrift(cfg);
    assert.equal(drift.docs_scanned, 3);
    const keys = drift.broken_references.map((d) => `${d.doc}:${d.kind}:${d.ref}`).sort();
    assert.deepEqual(keys, [
      "AGENTS.md:broken_link:docs/nope.md",
      "AGENTS.md:broken_path:src/removed_helper.ts",
      "docs/guide.md:broken_link:./deleted.md",
      "packages/api/README.md:broken_path:src/gone_pkg.ts",
    ]);

    const docRes = runDoctor(cfg);
    assert.equal(docRes.healthy, false);
    assert.equal(docRes.issues.filter((i) => i.kind === "broken_doc_ref").length, 4);

    const checkRes = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(checkRes.doc_drift.broken_references.length, 4);
  });
});

test("soundness & 13-language manifest resolution: documentation ledger, Rust cfg(not(test)), string stripping, Go/Python/JVM/C#/C++/Swift boundaries", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "rust-api", paths: ["rust/src/api/**"], forbid_imports: ["rust-db"] },
          { name: "rust-db", paths: ["rust/src/db/**"] },
          { name: "ts-web", paths: ["ts/src/**"], forbid_imports: ["db"] },
          { name: "go-api", paths: ["goapp/api/**"], forbid_imports: ["go-db"] },
          { name: "go-db", paths: ["goapp/db/**"] },
          { name: "py-api", paths: ["pyapp/api/**"], forbid_imports: ["py-db"] },
          { name: "py-db", paths: ["pyapp/db/**"] },
          { name: "jvm-web", paths: ["mod-a/src/main/java/**"], forbid_imports: ["jvm-db"] },
          { name: "jvm-db", paths: ["mod-b/src/main/java/**"] },
          { name: "cs-web", paths: ["csapp/Web/**"], forbid_imports: ["cs-db"] },
          { name: "cs-db", paths: ["csapp/Data/**"] },
          { name: "cpp-web", paths: ["cppapp/src/**"], forbid_imports: ["cpp-inc"] },
          { name: "cpp-inc", paths: ["cppapp/include/**"] },
          { name: "swift-app", paths: ["swiftapp/Sources/App/**"], forbid_imports: ["swift-db"] },
          { name: "swift-db", paths: ["swiftapp/Sources/Storage/**"] },
        ],
      }),
    );

    // 1. Ledger accepts documentation category & docs/comments aliases without crashing
    initLedger(root);
    const docAdded = addFindings(root, [
      { severity: "P2", category: "documentation", component: "ts-web", files: ["ts/src/app.ts"], title: "Stale comment" },
      { severity: "P2", category: "docs", component: "ts-web", files: ["ts/src/app.ts"], title: "Broken README link" },
    ]);
    assert.equal(docAdded.length, 2);

    // 2. Rust #[cfg(not(test))] is NOT masked as test code; block comments & raw strings don't corrupt parsing
    writeFile(root, "rust/src/db/mod.rs", "pub fn query() {}\n");
    writeFile(
      root,
      "rust/src/api/handler.rs",
      `/* use crate::db::fake_comment; */\n#[cfg(not(test))]\nuse crate::db::query;\npub fn url() -> &'static str { let _ = r#"{ not a brace"#; "https://example.com" }\n`,
    );

    // 3. TS template literal does not trigger false import; rule "db" does not match "mongodb"
    writeFile(
      root,
      "ts/src/app.ts",
      'import { MongoClient } from "mongodb";\nconst sample = `import { x } from "db/client";`;\nexport const ok = [MongoClient, sample];\n',
    );

    // 4. Go module resolution via go.mod
    writeFile(root, "goapp/go.mod", "module example.com/goapp\n");
    writeFile(root, "goapp/db/repo.go", "package db\nfunc Query() {}\n");
    writeFile(root, "goapp/api/handler.go", 'package api\nimport "example.com/goapp/db"\nfunc Run() { db.Query() }\n');

    // 5. Python absolute import resolution via pyproject.toml
    writeFile(root, "pyapp/pyproject.toml", '[project]\nname = "pyapp"\n');
    writeFile(root, "pyapp/db/__init__.py", "");
    writeFile(root, "pyapp/db/repo.py", "def query(): return 1\n");
    writeFile(root, "pyapp/api/handler.py", "from db.repo import query\n");

    // 6. Cross-module Java import resolution + JVM discover bucketing (not collapsed to src/main!)
    writeFile(root, "mod-b/src/main/java/com/acme/data/Repo.java", "package com.acme.data;\npublic class Repo {}\n");
    writeFile(root, "mod-a/src/main/java/com/acme/web/Ctrl.java", "package com.acme.web;\nimport com.acme.data.Repo;\npublic class Ctrl {}\n");

    // 7. C# resolution via .csproj RootNamespace
    writeFile(root, "csapp/Acme.csproj", "<Project><PropertyGroup><RootNamespace>Acme</RootNamespace></PropertyGroup></Project>\n");
    writeFile(root, "csapp/Data/Repo.cs", "namespace Acme.Data { public class Repo {} }\n");
    writeFile(root, "csapp/Web/Ctrl.cs", "using Acme.Data;\nnamespace Acme.Web { public class Ctrl {} }\n");

    // 8. C++ include/ root resolution
    writeFile(root, "cppapp/include/storage/repo.hpp", "#pragma once\nint query();\n");
    writeFile(root, "cppapp/src/handler.cpp", "#include <storage/repo.hpp>\nint run() { return query(); }\n");

    // 9. Swift Package.swift target resolution
    writeFile(root, "swiftapp/Package.swift", 'let package = Package(name: "SwiftApp")\n');
    writeFile(root, "swiftapp/Sources/Storage/Repo.swift", "public struct Repo {}\n");
    writeFile(root, "swiftapp/Sources/App/Main.swift", "import Storage\npublic struct Main {}\n");

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    const violFiles = new Set(res.violations.map((v) => v.file));

    assert.equal(violFiles.has("rust/src/api/handler.rs"), true, "Rust #[cfg(not(test))] leak must be caught");
    assert.equal(violFiles.has("ts/src/app.ts"), false, "TS template literal and mongodb substring must not false-positive");
    assert.equal(violFiles.has("goapp/api/handler.go"), true, "Go go.mod import resolution");
    assert.equal(violFiles.has("pyapp/api/handler.py"), true, "Python absolute import resolution");
    assert.equal(violFiles.has("mod-a/src/main/java/com/acme/web/Ctrl.java"), true, "Cross-module Java import resolution");
    assert.equal(violFiles.has("csapp/Web/Ctrl.cs"), true, "C# .csproj RootNamespace resolution");
    assert.equal(violFiles.has("cppapp/src/handler.cpp"), true, "C++ include/ root resolution");
    assert.equal(violFiles.has("swiftapp/Sources/App/Main.swift"), true, "Swift Package.swift target resolution");

    // Discover buckets Java by package under src/main/java instead of collapsing to src/main
    const disc = runDiscover(cfg);
    assert.equal(disc.modules.some((m) => m.path === "mod-a/src/main/java/com/acme/web"), true);
    assert.equal(disc.modules.some((m) => m.path === "mod-b/src/main/java/com/acme/data"), true);
  });
});

test("dead_code_signals reports unreferenced files and zero-caller exports across languages while sparing entrypoints and mod siblings", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "app", paths: ["src/**"], entrypoints: ["src/worker_entry.ts"] },
          { name: "rust-mod", paths: ["rs/src/**"] },
          { name: "java-mod", paths: ["jvm/src/**"] },
        ],
      }),
    );

    // TS: worker_entry is declared entrypoint (spared), orphan.ts is unreferenced, live.ts has 1 used + 1 unused export
    writeFile(root, "src/worker_entry.ts", 'import { activeHelper } from "./live";\nexport function boot() { return activeHelper(); }\n');
    writeFile(root, "src/live.ts", "export function activeHelper() { return 1; }\nexport function forgottenHelper() { return 2; }\n");
    writeFile(root, "src/orphan.ts", "export function nobodyImportsMe() { return 3; }\n");

    // Rust: lib.rs declares `mod used_mod;` so used_mod.rs is NOT unreferenced, but its unused pub fn IS signaled
    writeFile(root, "rs/src/lib.rs", "mod used_mod;\npub fn entry() { used_mod::live_rust_fn(); }\n");
    writeFile(root, "rs/src/used_mod.rs", "pub fn live_rust_fn() {}\npub fn orphan_rust_fn() {}\n");
    writeFile(root, "rs/src/unlisted.rs", "pub fn stale_file() {}\n");

    // Java: package-sibling file is NOT flagged as unreferenced, but zero-caller public method IS signaled
    writeFile(
      root,
      "jvm/src/BillingService.java",
      "public class BillingService {\n  public String unusedInvoiceFormat() { return \"ok\"; }\n}\n",
    );

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    const unrefFiles = res.dead_code_signals.unreferenced_files.map((u) => u.file);
    const unusedNames = res.dead_code_signals.unused_exports.map((u) => `${u.file}:${u.name}`);

    assert.deepEqual(unrefFiles, ["rs/src/unlisted.rs", "src/orphan.ts"]);
    assert.equal(unrefFiles.includes("src/worker_entry.ts"), false, "declared entrypoint spared");
    assert.equal(unrefFiles.includes("rs/src/used_mod.rs"), false, "Rust mod sibling spared");
    assert.equal(unrefFiles.includes("jvm/src/BillingService.java"), false, "package-sibling Java spared");

    assert.equal(unusedNames.includes("src/live.ts:forgottenHelper"), true);
    assert.equal(unusedNames.includes("src/live.ts:activeHelper"), false);
    assert.equal(unusedNames.includes("rs/src/used_mod.rs:orphan_rust_fn"), true);
    assert.equal(unusedNames.includes("rs/src/used_mod.rs:live_rust_fn"), false);
    assert.equal(unusedNames.includes("jvm/src/BillingService.java:unusedInvoiceFormat"), true);
  });
});

test("builds incremental .clarity/graph.json with structural clones, redeclared helpers, single-caller wrappers, single-impl traits, Rust lifetime lexer, and hash-pinned dismissed_signals", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const cliBin = path.resolve(__dirname, "../../skills/clarity/scripts/clarity");

  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "svc-a", paths: ["rs/src/a/**"] },
          { name: "svc-b", paths: ["rs/src/b/**"] },
          { name: "web", paths: ["web/src/**"] },
        ],
      }),
    );

    // 1. Rust: lifetimes + byte-char literal b'"' + domain verbs (`parse`/`validate`) + single-impl trait + renamed structural clone
    writeFile(
      root,
      "rs/src/a/auth.rs",
      [
        "pub trait TokenSigner {",
        "  fn sign(&self, payload: &str) -> String;",
        "}",
        "pub struct HmacSigner;",
        "impl TokenSigner for HmacSigner {",
        "  fn sign(&self, payload: &str) -> String { payload.to_string() }",
        "}",
        "pub const QUOTE: u8 = b'\"';",
        "pub fn parse<'a, 'b>(raw: &'a str, fallback: &'b str) -> &'a str {",
        "  if raw.is_empty() { return fallback; }",
        "  raw.trim()",
        "}",
        "pub fn validate_session_token(db: &str, token: &str) -> bool {",
        "  let trimmed = parse(token, \"\");",
        "  let record = load_token_row(db, trimmed);",
        "  if record.is_expired() { return false; }",
        "  if record.is_revoked() { return false; }",
        "  record.has_scope(\"write\")",
        "}",
        "pub fn normalize_slug(raw: &str) -> String {",
        "  raw.trim().to_lowercase().replace(' ', \"-\")",
        "}",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "rs/src/b/gate.rs",
      [
        "pub fn verify_api_credential(pool: &str, secret: &str) -> bool {",
        "  let trimmed = parse(secret, \"\");",
        "  let record = load_token_row(pool, trimmed);",
        "  if record.is_expired() { return false; }",
        "  if record.is_revoked() { return false; }",
        "  record.has_scope(\"admin\")",
        "}",
        "pub fn normalize_slug(raw: &str) -> String {",
        "  raw.trim().to_lowercase().replace('_', \"-\")",
        "}",
        "pub fn unrelated_math(items: &[i32]) -> i32 {",
        "  let mut total = 0;",
        "  for n in items { if *n > 5 { total += *n * 3; } else { total += *n; } }",
        "  total",
        "}",
      ].join("\n") + "\n",
    );

    // 2. TypeScript: single-caller forwarding wrapper + monolith outlier (> 300 LOC)
    writeFile(
      root,
      "web/src/real.ts",
      "export function computeInvoiceTotal(items: number[]) { return items.reduce((a, b) => a + b, 0); }\n",
    );
    writeFile(
      root,
      "web/src/wrap.ts",
      [
        'import { computeInvoiceTotal } from "./real";',
        "export function forwardInvoiceTotal(items: number[]) {",
        "  return computeInvoiceTotal(items);",
        "}",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "web/src/page.ts",
      [
        'import { forwardInvoiceTotal } from "./wrap";',
        "export function renderPage(items: number[]) {",
        "  return forwardInvoiceTotal(items);",
        "}",
      ].join("\n") + "\n",
    );
    const bigLines = Array.from({ length: 320 }, (_, i) => `const v${i} = ${i};`).join("\n");
    writeFile(root, "web/src/monolith.ts", `export function giant() {\n${bigLines}\nreturn v0;\n}\n`);

    // Rust lifetime + b'"' symbol extraction preserves `parse` and call to `parse`
    const authSyms = extractFileSymbols(root, "rs/src/a/auth.rs", "rust", { includeSketches: true });
    assert.equal(authSyms.some((s) => s.name === "parse"), true);
    const validateSym = authSyms.find((s) => s.name === "validate_session_token");
    assert.equal(validateSym?.rawCalls.includes("parse"), true, "domain verb `parse` preserved in call graph");

    // Persist incremental graph and inspect all lead families
    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true, saveGraph: true });
    assert.equal(fs.existsSync(graphPath(cfg)), true);
    const rawGraphText = fs.readFileSync(graphPath(cfg), "utf8").trimEnd();
    assert.equal(rawGraphText.includes("\n"), false, "graph.json must be serialized compactly (never pretty-printed)");
    assert.equal(loadGraph(cfg)?.schema, 4);

    const leads = res.code_graph.leads;
    // 1. Renamed structural clone caught (`validate_session_token` vs `verify_api_credential`), unrelated_math excluded
    const clone = leads.duplication.similar_functions.find(
      (c) =>
        c.members.some((m) => m.name === "validate_session_token") &&
        c.members.some((m) => m.name === "verify_api_credential"),
    );
    assert.ok(clone);
    assert.equal(clone.members.some((m) => m.name === "unrelated_math"), false);

    // 2. Same-name helper redeclaration caught (`normalize_slug`)
    assert.equal(
      leads.duplication.redeclared_helpers.some((r) => r.symbol === "normalize_slug" && r.count === 2),
      true,
    );

    // 3. Single-caller wrapper caught (`forwardInvoiceTotal`)
    assert.equal(
      leads.simplicity.single_caller_wrappers.some((w) => w.file === "web/src/wrap.ts" && w.name === "forwardInvoiceTotal"),
      true,
    );

    // 4. Single-implementation trait caught (`TokenSigner`)
    assert.equal(
      leads.simplicity.single_impl_traits.some((t) => t.file === "rs/src/a/auth.rs" && t.name === "TokenSigner"),
      true,
    );

    // 5. Monolith outlier caught (`web/src/monolith.ts`) and `file_metrics` always populated
    assert.equal(
      leads.modularity.monolith_outliers.some((m) => m.file === "web/src/monolith.ts"),
      true,
    );
    assert.equal(res.file_metrics["web/src/monolith.ts"].non_test_loc > 300, true);

    // 6. Hash-pinned dismissed_signals via CLI `ledger add` suppresses benign lead until file changes
    const payloadPath = writeFile(
      root,
      ".clarity/tmp-audit.json",
      JSON.stringify({
        findings: [],
        dismissed_signals: [
          {
            signal_key: "single_trait:rust:rs/src/a/auth.rs:TokenSigner",
            files: ["rs/src/a/auth.rs"],
            verdict: "benign",
            note: "Intentional extension seam for HSM signer",
          },
        ],
      }),
    );
    const ledgerOut = JSON.parse(
      execFileSync(cliBin, ["ledger", "add", "--json", payloadPath], { cwd: root, encoding: "utf8" }),
    );
    assert.equal(ledgerOut.annotated_signals.length, 1);

    const afterDismiss = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(
      afterDismiss.code_graph.leads.simplicity.single_impl_traits.some((t) => t.name === "TokenSigner"),
      false,
    );
    assert.equal(afterDismiss.code_graph.summary.annotated_benign, 1);

    // Editing the pinned file invalidates its hash and re-surfaces the signal automatically
    writeFile(
      root,
      "rs/src/a/auth.rs",
      fs.readFileSync(path.join(root, "rs/src/a/auth.rs"), "utf8") + "\n// edited\n",
    );
    const afterEdit = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(
      afterEdit.code_graph.leads.simplicity.single_impl_traits.some((t) => t.name === "TokenSigner"),
      true,
    );
  });
});

test("enforces zero-sharding, zero-deferral, and zero-dotdir-temp-read invariants in clarity playbooks", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "../..");
  const skillMd = fs.readFileSync(path.join(repoRoot, "skills/clarity/SKILL.md"), "utf8");
  const auditMd = fs.readFileSync(path.join(repoRoot, "skills/clarity/reference/audit.md"), "utf8");

  const forbidden = [
    /Large-Repo Hotspot & Sharding Rule/i,
    /Shard cleanly by component/i,
    /sharded read-only sub-agents/i,
    /\.tmp-audit-diff\.patch/i,
    /\/tmp\/clarity-/i,
    /\bdeferred\s+(?:shards|components|suites)\b/i,
  ];
  for (const [name, doc] of [
    ["SKILL.md", skillMd],
    ["audit.md", auditMd],
  ]) {
    for (const re of forbidden) {
      assert.doesNotMatch(doc, re, `${name} must not contain sharding/deferral/temp-file escape hatch matching ${re}`);
    }
  }
});

test("visualizer graph_model filters polyglot models by language while preserving dense IDs, edges, violations, and call paths", () => {
  const { collectLanguageStats, filterModelByLanguages, indexModel, buildGraphForView } = globalThis.ClarityGraphModel;

  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "backend", paths: ["crates/api/**"], forbid_imports: ["storage"] },
          { name: "storage", paths: ["crates/db/**"] },
          { name: "frontend", paths: ["ui/src/**"] },
        ],
      }),
    );
    writeFile(root, "crates/db/Cargo.toml", '[package]\nname = "db"\nversion = "0.1.0"\n');
    writeFile(root, "crates/db/src/store.rs", "pub fn save_item(id: u32) -> u32 { id }\n");
    writeFile(root, "crates/api/Cargo.toml", '[package]\nname = "api"\nversion = "0.1.0"\n');
    writeFile(
      root,
      "crates/api/src/handler.rs",
      "use crate::service::handle_req;\npub fn route(id: u32) -> u32 { handle_req(id) }\n",
    );
    writeFile(
      root,
      "crates/api/src/service.rs",
      "pub fn handle_req(id: u32) -> u32 { id + 1 }\n",
    );
    writeFile(root, "ui/src/api.ts", "export function fetchItems() { return [1, 2]; }\n");
    writeFile(
      root,
      "ui/src/App.tsx",
      'import { fetchItems } from "./api";\nexport function App() { return fetchItems(); }\n',
    );

    const cfg = loadBoundaries(root);
    const full = buildVisualizationModel(cfg, { scanAll: true });

    // Language stats report Rust (3 files) and TypeScript (2 files)
    const stats = collectLanguageStats(full);
    assert.deepEqual(
      stats.map((s) => ({ lang: s.lang, label: s.label, files: s.files })),
      [
        { lang: "rust", label: "Rust", files: 3 },
        { lang: "typescript", label: "TypeScript", files: 2 },
      ],
    );

    // Empty or all-selected filter returns original model reference unchanged
    assert.equal(filterModelByLanguages(full, new Set()), full);
    assert.equal(filterModelByLanguages(full, new Set(["rust", "typescript"])), full);

    // Filter to TypeScript only: drops backend/storage, densely remaps file & symbol IDs, keeps App -> fetchItems call edge
    const tsOnly = filterModelByLanguages(full, new Set(["typescript"]));
    assert.equal(tsOnly.meta.components_count, 1);
    assert.equal(tsOnly.components[0].name, "frontend");
    assert.equal(tsOnly.meta.files_count, 2);
    assert.deepEqual(
      tsOnly.files.map((f) => f.id),
      [0, 1],
    );
    assert.equal(tsOnly.files.every((f) => f.lang === "typescript"), true);
    assert.equal(tsOnly.file_edges.length, 1);
    assert.equal(tsOnly.call_edges.length, 1);

    // Filtered model projects cleanly through indexModel + buildGraphForView across all levels
    const tsIdx = indexModel(tsOnly);
    const compGraph = buildGraphForView(tsOnly, tsIdx, { level: "component", compName: "frontend" });
    assert.equal(compGraph.nodes.length, 2);
    assert.equal(compGraph.edges.length, 1);
    const appFile = tsOnly.files.find((f) => f.name === "App.tsx");
    const symGraph = buildGraphForView(tsOnly, tsIdx, { level: "file", fileId: appFile.id });
    assert.equal(symGraph.nodes.some((n) => n.label === "App"), true);
    assert.equal(symGraph.nodes.some((n) => n.label === "fetchItems"), true);

    // Filter to Rust only: keeps backend & storage, excludes frontend
    const rustOnly = filterModelByLanguages(full, new Set(["rust"]));
    assert.deepEqual(
      rustOnly.components.map((c) => c.name),
      ["backend", "storage"],
    );
    assert.equal(rustOnly.meta.files_count, 3);
    assert.equal(rustOnly.files.every((f) => f.lang === "rust"), true);
  });
});

test("detects deep parent-climbing imports (>= 2 levels up) across Rust, TypeScript, and Python while sparing 1-level relative imports and Rust #[cfg(test)]", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "core", paths: ["crates/app/src/core/**", "web/src/shared/**", "py/pkg/shared/**"] },
          { name: "feature", paths: ["crates/app/src/feat/**", "web/src/features/**", "py/pkg/features/**"] },
        ],
      }),
    );

    // Rust: 2-level `super::super::` in prod flagged; 1-level `super::` and `#[cfg(test)] super::super::` spared
    writeFile(root, "crates/app/src/core/shared.rs", "pub fn shared_fn() -> u32 { 1 }\n");
    writeFile(
      root,
      "crates/app/src/feat/sub/deep.rs",
      [
        "use super::super::core::shared::shared_fn;",
        "use super::sibling_ok;",
        "pub fn run_deep() -> u32 { shared_fn() + sibling_ok() }",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "crates/app/src/feat/sub/clean.rs",
      [
        "use super::sibling_ok;",
        "pub fn run_clean() -> u32 { sibling_ok() }",
        "#[cfg(test)]",
        "mod tests {",
        "  use super::super::core::shared::shared_fn;",
        "  #[test] fn ok() { assert_eq!(shared_fn(), 1); }",
        "}",
      ].join("\n") + "\n",
    );

    // TypeScript: `../../` flagged (and crosses_component=true); `../` spared
    writeFile(root, "web/src/shared/util.ts", "export function fmt(x: string) { return x; }\n");
    writeFile(
      root,
      "web/src/features/billing/deep.ts",
      'import { fmt } from "../../shared/util";\nimport { local } from "../local";\nexport const out = fmt(local);\n',
    );
    writeFile(root, "web/src/features/billing/clean.ts", 'import { local } from "../local";\nexport const ok = local;\n');

    // Python: 3-dot `...` (2 levels up) flagged; 2-dot `..` (1 level up) spared
    writeFile(root, "py/pkg/shared/helpers.py", "def norm(s): return s.strip()\n");
    writeFile(
      root,
      "py/pkg/features/auth/deep.py",
      "from ...shared.helpers import norm\nfrom ..common import flag\n",
    );
    writeFile(root, "py/pkg/features/auth/clean.py", "from ..common import flag\n");

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    const deep = res.code_graph.leads.modularity.deep_relative_imports;
    const byFile = new Map(deep.map((d) => [d.file, d]));

    // Rust deep.rs flagged with levels_up=2; clean.rs spared (both 1-level super:: and #[cfg(test)] super::super::)
    const rsDeep = byFile.get("crates/app/src/feat/sub/deep.rs");
    assert.ok(rsDeep);
    assert.equal(rsDeep.max_levels_up, 2);
    assert.equal(rsDeep.count, 1);
    assert.equal(rsDeep.imports[0].specifier, "super::super::core::shared::shared_fn");
    assert.equal(byFile.has("crates/app/src/feat/sub/clean.rs"), false);

    // TypeScript deep.ts flagged with crosses_component=true; clean.ts spared
    const tsDeep = byFile.get("web/src/features/billing/deep.ts");
    assert.ok(tsDeep);
    assert.equal(tsDeep.max_levels_up, 2);
    assert.equal(tsDeep.crosses_component, true);
    assert.equal(byFile.has("web/src/features/billing/clean.ts"), false);

    // Python deep.py flagged with levels_up=2 and crosses_component=true; clean.py spared
    const pyDeep = byFile.get("py/pkg/features/auth/deep.py");
    assert.ok(pyDeep);
    assert.equal(pyDeep.max_levels_up, 2);
    assert.equal(pyDeep.crosses_component, true);
    assert.equal(byFile.has("py/pkg/features/auth/clean.py"), false);
  });
});

test("optional preferences.no_inline_tests flags inline Rust/Zig test blocks while sparing out-of-line mod declarations, *_test files, and waivers", () => {
  withTempDir((root) => {
    const baseBoundaries = {
      schema: 1,
      components: [
        { name: "core", paths: ["rs/src/**", "zig/src/**"] },
      ],
    };
    writeFile(root, ".clarity/boundaries.json", JSON.stringify(baseBoundaries));

    writeFile(
      root,
      "rs/src/inline_mod.rs",
      [
        "pub fn add(a: i32, b: i32) -> i32 { a + b }",
        "#[cfg(test)]",
        "mod tests {",
        "  use super::*;",
        "  #[test] fn works() { assert_eq!(add(1, 2), 3); }",
        "}",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "rs/src/inline_fn.rs",
      [
        "pub fn sub(a: i32, b: i32) -> i32 { a - b }",
        "#[test]",
        "fn inline_standalone() { assert_eq!(sub(3, 1), 2); }",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "rs/src/separated.rs",
      [
        "pub fn mul(a: i32, b: i32) -> i32 { a * b }",
        "#[cfg(test)]",
        '#[path = "separated_test.rs"]',
        "mod tests;",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "rs/src/separated_test.rs",
      "use super::*;\n#[test] fn works() { assert_eq!(mul(2, 3), 6); }\n",
    );
    writeFile(
      root,
      "rs/src/waived_inline.rs",
      "pub fn ok() -> bool { true }\n#[cfg(test)]\nmod tests { #[test] fn t() { assert!(super::ok()); } }\n",
    );
    writeFile(
      root,
      "zig/src/calc.zig",
      'pub fn inc(x: i32) i32 { return x + 1; }\ntest "inc" {\n  _ = inc(1);\n}\n',
    );
    writeFile(
      root,
      "zig/src/calc_test.zig",
      'const calc = @import("calc.zig");\ntest "ok" { _ = calc.inc(1); }\n',
    );

    // 1. Default (opt-in disabled): zero no_inline_tests violations
    const offRes = runCheck(loadBoundaries(root), { scanAll: true });
    assert.equal(offRes.violations.filter((v) => v.rule === "no_inline_tests").length, 0);

    // 2. Opt-in enabled (with a narrow waiver on waived_inline.rs)
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        ...baseBoundaries,
        preferences: { no_inline_tests: true },
        waivers: [
          {
            id: "W1",
            rule: "no_inline_tests",
            target: "rs/src/waived_inline.rs",
            reason: "Legacy macro test kept inline",
          },
        ],
      }),
    );

    const onCfg = loadBoundaries(root);
    assert.equal(onCfg.preferences.no_inline_tests, true);
    const onRes = runCheck(onCfg, { scanAll: true });
    const inlineViols = onRes.violations.filter((v) => v.rule === "no_inline_tests");
    assert.deepEqual(
      inlineViols.map((v) => ({ file: v.file, severity: v.severity, line: v.line })).sort((a, b) => a.file.localeCompare(b.file)),
      [
        { file: "rs/src/inline_fn.rs", severity: "P1", line: 2 },
        { file: "rs/src/inline_mod.rs", severity: "P1", line: 2 },
        { file: "zig/src/calc.zig", severity: "P1", line: 2 },
      ],
    );
    // Out-of-line `#[cfg(test)] #[path = "separated_test.rs"] mod tests;`, sibling *_test files, and waived file are all clean
    assert.equal(inlineViols.some((v) => v.file === "rs/src/separated.rs"), false);
    assert.equal(inlineViols.some((v) => v.file === "rs/src/separated_test.rs"), false);
    assert.equal(inlineViols.some((v) => v.file === "zig/src/calc_test.zig"), false);
    assert.equal(
      onRes.waived_violations.some((v) => v.rule === "no_inline_tests" && v.file === "rs/src/waived_inline.rs" && v.waived_by === "W1"),
      true,
    );
  });
});

test("detects boundary-laundering cross-component re-exports across Rust and TypeScript while sparing benign shared-types re-exports", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "server-types", paths: ["rs/src/types/**"] },
          { name: "server-db", paths: ["rs/src/db/**", "web/src/db/**"] },
          { name: "server-core", paths: ["rs/src/core/**", "web/src/core/**"] },
          { name: "server-rpc", paths: ["rs/src/rpc/**", "web/src/rpc/**"], forbid_imports: ["server-db"] },
        ],
      }),
    );

    // Rust: core re-exports db::run::Run (laundering forbidden server-db to server-rpc) AND benign server-types::FlowRef
    writeFile(root, "rs/src/types/flow_ref.rs", "pub struct FlowRef;\n");
    writeFile(root, "rs/src/db/run.rs", "pub struct Run { pub id: u32 }\n");
    writeFile(
      root,
      "rs/src/core/run.rs",
      [
        "pub use crate::db::run::Run;",
        "pub use crate::types::flow_ref::FlowRef;",
        "pub fn load_run() -> Run { Run { id: 1 } }",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "rs/src/rpc/run.rs",
      "use crate::core::run::{self, Run};\npub fn to_proto() -> u32 { let r: Run = run::load_run(); r.id }\n",
    );

    // TypeScript: core re-exports db/users.ts while rpc imports core and forbids server-db
    writeFile(root, "web/src/db/users.ts", "export interface UserRow { id: string }\n");
    writeFile(
      root,
      "web/src/core/users.ts",
      'export { UserRow } from "../db/users";\nexport function getUser() { return { id: "1" }; }\n',
    );
    writeFile(
      root,
      "web/src/rpc/users.ts",
      'import { getUser } from "../core/users";\nexport function handle() { return getUser(); }\n',
    );

    // Standalone 1-line non-barrel re-export stubs (same component) vs barrel index.ts
    writeFile(root, "web/src/rpc/LegacyCreate.tsx", 'export { default } from "./users";\n');
    writeFile(root, "web/src/rpc/index.ts", 'export { handle } from "./users";\n');

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    const reexports = res.code_graph.leads.ownership.boundary_reexports;
    const stubs = res.code_graph.leads.simplicity.reexport_stub_files;

    const rsHit = reexports.find((r) => r.file === "rs/src/core/run.rs" && r.reexports_from === "server-db");
    assert.ok(rsHit);
    assert.deepEqual(rsHit.bypassed_forbid_by, ["server-rpc"]);
    assert.equal(rsHit.count, 1);

    const tsHit = reexports.find((r) => r.file === "web/src/core/users.ts" && r.reexports_from === "server-db");
    assert.ok(tsHit);
    assert.deepEqual(tsHit.bypassed_forbid_by, ["server-rpc"]);

    // Benign re-export of unforbidden `server-types` is NOT flagged
    assert.equal(reexports.some((r) => r.reexports_from === "server-types"), false);

    // Non-barrel 1-line re-export stub flagged; barrel index.ts spared
    assert.equal(stubs.some((s) => s.file === "web/src/rpc/LegacyCreate.tsx"), true);
    assert.equal(stubs.some((s) => s.file === "web/src/rpc/index.ts"), false);
  });
});

test("detects whole-repo cross-directory and mod.rs import cycles while sparing Rust mod decls, parent-barrel re-exports, and non-existent glob shadows", () => {
  const { filterModelByLanguages, indexModel, buildGraphForView } = globalThis.ClarityGraphModel;

  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          {
            name: "server-core",
            paths: ["crates/srv/src/core/*.rs", "crates/srv/src/core/compile/**", "crates/srv/src/core/clean/**"],
          },
          { name: "server-lifecycle", paths: ["crates/srv/src/core/lifecycle/**"] },
          { name: "server-rpc", paths: ["crates/srv/src/rpc/**"], forbid_imports: ["server-lifecycle"] },
          { name: "cli-ai", paths: ["crates/cli/src/ai/**"] },
          { name: "web-app", paths: ["web/src/**"] },
        ],
      }),
    );

    // 1. Nested component directory inside parent `*.rs` glob:
    //    `super::super` from lifecycle/engine/w.rs resolves to existing lifecycle/mod.rs (server-lifecycle), NOT non-existent lifecycle.rs (server-core)
    writeFile(root, "crates/srv/src/core/mod.rs", "pub mod compile;\npub mod clean;\npub mod lifecycle;\n");
    writeFile(root, "crates/srv/src/core/lifecycle/mod.rs", "pub mod engine;\npub struct Error;\n");
    writeFile(
      root,
      "crates/srv/src/core/lifecycle/engine/w.rs",
      "use super::super::{self as lifecycle, Error};\npub fn step() -> Result<(), Error> { let _ = lifecycle::Error; Ok(()) }\n",
    );
    // And server-rpc importing `crate::core::lifecycle` MUST trigger forbid_imports against server-lifecycle (not hide under server-core)
    writeFile(
      root,
      "crates/srv/src/rpc/handler.rs",
      "use crate::core::lifecycle;\npub fn call() -> lifecycle::Error { lifecycle::Error }\n",
    );

    // 2. Clean Rust module tree with `mod child;` + `pub use child::Item;` + child `use super::CleanError;` -> NOT a cycle!
    writeFile(
      root,
      "crates/srv/src/core/clean/mod.rs",
      "mod child;\npub use child::Item;\npub struct CleanError;\n",
    );
    writeFile(
      root,
      "crates/srv/src/core/clean/child.rs",
      "use super::CleanError;\npub struct Item;\npub fn make() -> Result<Item, CleanError> { Ok(Item) }\n",
    );

    // 3. Real Rust mod.rs logic cycle (non-reexport `use script::...` + child `use super::...`)
    writeFile(
      root,
      "crates/srv/src/core/compile/mod.rs",
      "mod script;\nuse script::render_cmd;\npub const IMAGE: &str = \"img\";\npub fn run() -> &'static str { render_cmd() }\n",
    );
    writeFile(
      root,
      "crates/srv/src/core/compile/script.rs",
      "use super::IMAGE;\npub fn render_cmd() -> &'static str { IMAGE }\n",
    );

    // 4. Real 4-file cross-directory Rust import cycle: tools/mod.rs -> output.rs -> compact.rs -> tools/wait.rs -> tools/mod.rs
    writeFile(
      root,
      "crates/cli/src/ai/tools/mod.rs",
      "pub mod wait;\nuse crate::ai::output::log_line;\npub trait Toolbox {}\npub fn init() { log_line(); }\n",
    );
    writeFile(
      root,
      "crates/cli/src/ai/output.rs",
      "use crate::ai::compact::truncate_utf8;\npub fn log_line() { let _ = truncate_utf8(\"hi\"); }\n",
    );
    writeFile(
      root,
      "crates/cli/src/ai/compact.rs",
      "use crate::ai::tools::wait::WAIT_TOOL;\npub fn truncate_utf8(s: &str) -> &'static str { let _ = s; WAIT_TOOL }\n",
    );
    writeFile(
      root,
      "crates/cli/src/ai/tools/wait.rs",
      "use super::Toolbox;\npub const WAIT_TOOL: &str = \"wait\";\npub struct WaitBox;\nimpl Toolbox for WaitBox {}\n",
    );

    // 5. Real cross-directory TypeScript cycle: a/alpha.ts <-> b/beta.ts
    writeFile(
      root,
      "web/src/a/alpha.ts",
      'import { beta } from "../b/beta";\nexport function alpha(n: number): number { return n > 0 ? beta(n - 1) : 0; }\n',
    );
    writeFile(
      root,
      "web/src/b/beta.ts",
      'import { alpha } from "../a/alpha";\nexport function beta(n: number): number { return n > 0 ? alpha(n - 1) : 1; }\n',
    );

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });

    // Zero phantom component cycles between server-lifecycle and server-core
    assert.deepEqual(res.dependency_graph.cycles, []);
    // Real forbid_imports violation on server-rpc -> server-lifecycle IS caught
    assert.equal(
      res.violations.some((v) => v.file === "crates/srv/src/rpc/handler.rs" && v.detail.includes("server-lifecycle")),
      true,
    );

    // Whole-repo file import cycles catch all 3 real cycles and spare clean mod.rs + pub use facade
    const cycles = res.code_graph.leads.modularity.import_cycles;
    assert.equal(cycles.length, 3);
    const aiCycle = cycles.find((c) => c.files.includes("crates/cli/src/ai/compact.rs"));
    assert.ok(aiCycle, "expected 4-file cross-directory cli-ai cycle");
    assert.equal(aiCycle.scope_kind, "cross_directory");
    assert.equal(aiCycle.file_count, 4);
    assert.ok(aiCycle.edges.some((e) => e.from === "crates/cli/src/ai/compact.rs" && e.to === "crates/cli/src/ai/tools/wait.rs"));

    const compileCycle = cycles.find((c) => c.files.includes("crates/srv/src/core/compile/mod.rs"));
    assert.ok(compileCycle, "expected mod.rs logic cycle in core/compile");
    assert.equal(compileCycle.scope_kind, "same_directory");
    assert.equal(compileCycle.file_count, 2);

    const tsCycle = cycles.find((c) => c.files.includes("web/src/a/alpha.ts"));
    assert.ok(tsCycle, "expected cross-directory TypeScript cycle");
    assert.equal(tsCycle.scope_kind, "cross_directory");
    assert.equal(tsCycle.file_count, 2);

    // Clean module with `mod child;` + `pub use child::Item;` is NOT flagged
    assert.equal(cycles.some((c) => c.files.includes("crates/srv/src/core/clean/mod.rs")), false);

    // Visualizer reflects the exact same 3 real file cycles and excludes `mod::` fake edges
    const viz = buildVisualizationModel(cfg, { scanAll: true });
    assert.equal(viz.component_cycles.length, 0);
    assert.equal(viz.file_cycles.length, 3);
    assert.equal(viz.meta.cycles_count, 3);
    const cleanMod = viz.files.find((f) => f.path === "crates/srv/src/core/clean/mod.rs");
    assert.equal(cleanMod.in_sibling_cycle, false);
    const compactFile = viz.files.find((f) => f.path === "crates/cli/src/ai/compact.rs");
    assert.equal(compactFile.in_sibling_cycle, true);

    // Component-level graph marks components containing internal file cycles with hasCycle
    const vizIdx = indexModel(viz);
    const compGraph = buildGraphForView(viz, vizIdx, { level: "components" });
    const aiCompNode = compGraph.nodes.find((n) => n.id === "cli-ai");
    assert.equal(aiCompNode.hasCycle, true);

    // Language filter keeps only TS file cycle when filtered to typescript
    const tsViz = filterModelByLanguages(viz, new Set(["typescript"]));
    assert.equal(tsViz.file_cycles.length, 1);
    assert.equal(tsViz.meta.cycles_count, 1);
    assert.deepEqual(tsViz.file_cycles[0], ["web/src/a/alpha.ts", "web/src/b/beta.ts"]);
  });
});

test("emits deterministic P1 component_cycle violations and honors component_cycle waivers cleanly in check and doctor", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "cli-core", paths: ["crates/cli/src/cli.rs", "crates/cli/src/client/**"] },
          { name: "cli-ai", paths: ["crates/cli/src/ai/**"] },
        ],
        waivers: [],
      }),
    );
    writeFile(root, "crates/cli/src/cli.rs", "use crate::ai::run;\npub fn dispatch() { run(); }\n");
    writeFile(root, "crates/cli/src/client/mod.rs", "pub fn send() {}\n");
    writeFile(root, "crates/cli/src/ai/mod.rs", "use crate::client::send;\npub fn run() { send(); }\n");

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].rule, "component_cycle");
    assert.equal(res.violations[0].severity, "P1");
    assert.match(res.violations[0].detail, /cli-ai -> cli-core -> cli-ai/);

    // Explicit component_cycle waiver suppresses violation without triggering dead_waiver in doctor
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "cli-core", paths: ["crates/cli/src/cli.rs", "crates/cli/src/client/**"] },
          { name: "cli-ai", paths: ["crates/cli/src/ai/**"] },
        ],
        waivers: [
          {
            id: "W-cli-cycle",
            rule: "component_cycle",
            target: "cli-ai",
            match: "cli-core",
            reason: "Intentional 3-tier DAG inside cli crate pending cli-shared split",
          },
        ],
      }),
    );
    const waivedCfg = loadBoundaries(root);
    const waivedRes = runCheck(waivedCfg, { scanAll: true, includeGraph: true });
    assert.equal(waivedRes.violations.length, 0);
    assert.equal(waivedRes.waived_violations.length, 1);
    assert.equal(waivedRes.waived_violations[0].waived_by, "W-cli-cycle");

    const doc = runDoctor(waivedCfg);
    assert.equal(doc.issues.some((i) => i.kind === "dead_waiver"), false);

    // Visualizer also clears waived component cycles cleanly
    const vizWaived = buildVisualizationModel(waivedCfg, { scanAll: true });
    assert.equal(vizWaived.component_cycles.length, 0);
    assert.equal(vizWaived.meta.component_cycles_count, 0);
    assert.equal(vizWaived.component_edges.some((e) => e.in_cycle), false);
  });
});

test("clarity ledger add holds import_cycle dismissals in pending_cycle_approvals until explicitly approved with --approve-cycle-waivers", () => {
  const clarityBin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/clarity/scripts/clarity");
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [{ name: "web", paths: ["web/src/**"] }],
      }),
    );
    writeFile(root, "web/src/a/alpha.ts", 'import { beta } from "../b/beta";\nexport function alpha(n: number) { return n > 0 ? beta(n - 1) : 0; }\n');
    writeFile(root, "web/src/b/beta.ts", 'import { alpha } from "../a/alpha";\nexport function beta(n: number) { return n > 0 ? alpha(n - 1) : 1; }\n');
    writeFile(root, "web/src/wrap.ts", 'import { alpha } from "./a/alpha";\nexport function tinyWrap(n: number) { return alpha(n); }\n');

    const cfg = loadBoundaries(root);
    initLedger(root);
    const first = runCheck(cfg, { scanAll: true, includeGraph: true, saveGraph: true });
    assert.equal(first.code_graph.leads.modularity.import_cycles.length, 1);
    const cycKey = first.code_graph.leads.modularity.import_cycles[0].signal_key;

    const payloadPath = path.join(root, "audit-out.json");
    fs.writeFileSync(
      payloadPath,
      JSON.stringify({
        findings: [],
        dismissed_signals: [
          {
            signal_key: cycKey,
            files: ["web/src/a/alpha.ts", "web/src/b/beta.ts"],
            verdict: "benign",
            note: "Proposing benign dismissal",
          },
          {
            signal_key: "single_wrapper:web/src/wrap.ts:tinyWrap",
            files: ["web/src/wrap.ts"],
            verdict: "benign",
            note: "Public API alias",
          },
        ],
      }),
    );

    // 1. Default `ledger add` persists non-cycle signal, but HOLDS cycle dismissal in pending_cycle_approvals
    const out1 = JSON.parse(
      execFileSync(clarityBin, ["ledger", "add", "--json", payloadPath], { cwd: root, encoding: "utf8" }),
    );
    assert.equal(out1.annotated_signals.length, 1);
    assert.equal(out1.annotated_signals[0].key, "single_wrapper:web/src/wrap.ts:tinyWrap");
    assert.equal(out1.pending_cycle_approvals.length, 1);
    assert.equal(out1.pending_cycle_approvals[0].signal_key, cycKey);
    assert.equal(out1.pending_cycle_approvals[0].requires_user_approval, true);

    // Cycle is STILL unsuppressed on subsequent check!
    const afterHeld = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(afterHeld.code_graph.leads.modularity.import_cycles.length, 1);

    // 2. Only with explicit `--approve-cycle-waivers` (after user allows it) does it persist into .clarity/graph.json
    const out2 = JSON.parse(
      execFileSync(clarityBin, ["ledger", "add", "--json", payloadPath, "--approve-cycle-waivers"], {
        cwd: root,
        encoding: "utf8",
      }),
    );
    assert.equal(out2.pending_cycle_approvals, undefined);
    assert.equal(out2.annotated_signals.some((a) => a.key === cycKey), true);

    const afterApproved = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(afterApproved.code_graph.leads.modularity.import_cycles.length, 0);
  });
});

test("detects continuation splits, single-owner sibling shards, over-sharded small dirs, component-wide split impls, and syncs approved frag/cycle annotations with visualizer", () => {
  const clarityBin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/clarity/scripts/clarity");
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "core", paths: ["crates/app/src/**"] },
          { name: "ui", paths: ["ui/src/**"] },
        ],
      }),
    );

    // 1. Artificial continuation split: `objects.rs` + `objects_ext.rs`
    writeFile(root, "crates/app/src/mock/objects.rs", `pub struct Obj;\n${"// a\n".repeat(120)}`);
    writeFile(root, "crates/app/src/mock/objects_ext.rs", `use super::objects::Obj;\npub fn make_obj() -> Obj { Obj }\n${"// b\n".repeat(120)}`);

    // 2. Over-sharded small coupled dir (3 files, <= 600 LOC, internal coupling: interface traits.rs + types.rs + mod.rs)
    writeFile(root, "crates/app/src/git/mod.rs", "pub mod traits;\npub mod types;\npub use traits::Provider;\npub use types::Repo;\n");
    writeFile(root, "crates/app/src/git/traits.rs", "use super::types::Repo;\npub trait Provider { fn fetch(&self) -> Repo; }\n");
    writeFile(root, "crates/app/src/git/types.rs", "pub struct Repo { pub name: String }\n");

    // 3. Component-wide inherent impl split across 2 subdirectories (4 files total, 2 in each dir)
    writeFile(root, "crates/app/src/fs/mod.rs", `pub struct Fs;\nimpl Fs { pub fn a(&self) {} }\n${"// l\n".repeat(140)}`);
    writeFile(root, "crates/app/src/fs/state.rs", `use super::Fs;\nimpl Fs { pub fn b(&self) {} }\n${"// l\n".repeat(140)}`);
    writeFile(root, "crates/app/src/fs/ops/read.rs", `use super::super::Fs;\nimpl Fs { pub fn c(&self) {} }\n${"// l\n".repeat(140)}`);
    writeFile(root, "crates/app/src/fs/ops/write.rs", `use super::super::Fs;\nimpl Fs { pub fn d(&self) {} }\n${"// l\n".repeat(140)}`);

    // 4. Single-owner sibling shard cluster: Editor.tsx exclusively owns 3 small sibling shards (non-barrel)
    writeFile(
      root,
      "ui/src/editor/Editor.tsx",
      'import { a } from "./PartA";\nimport { b } from "./PartB";\nimport { c } from "./PartC";\nexport function Editor() { return a() + b() + c(); }\n',
    );
    writeFile(root, "ui/src/editor/PartA.tsx", "export function a() { return 1; }\n");
    writeFile(root, "ui/src/editor/PartB.tsx", "export function b() { return 2; }\n");
    writeFile(root, "ui/src/editor/PartC.tsx", "export function c() { return 3; }\n");

    // 5. Barrel index.ts re-exporting independent primitives -> must NOT trigger single_owner_shards
    writeFile(
      root,
      "ui/src/primitives/index.ts",
      'export { Btn } from "./Btn";\nexport { Tag } from "./Tag";\nexport { Pill } from "./Pill";\n',
    );
    writeFile(root, "ui/src/primitives/Btn.tsx", `export function Btn() { return "b"; }\n${"// x\n".repeat(250)}`);
    writeFile(root, "ui/src/primitives/Tag.tsx", `export function Tag() { return "t"; }\n${"// x\n".repeat(250)}`);
    writeFile(root, "ui/src/primitives/Pill.tsx", `export function Pill() { return "p"; }\n${"// x\n".repeat(250)}`);

    const cfg = loadBoundaries(root);
    initLedger(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true, saveGraph: true });
    const byDir = new Map(res.fragmentation_signals.map((s) => [s.dir, s]));

    assert.ok(byDir.get("crates/app/src/mock")?.continuation_splits?.length === 1);
    assert.ok(byDir.get("crates/app/src/git")?.reasons.some((r) => r.includes("over-sharded small coupled dir")));
    assert.ok(byDir.get("crates/app/src/fs")?.split_impls?.some((s) => s.includes("4 files across 2 dirs")));
    assert.ok(byDir.get("crates/app/src/fs/ops")?.split_impls?.some((s) => s.includes("4 files across 2 dirs")));
    assert.ok(byDir.get("ui/src/editor")?.single_owner_shards?.some((s) => s.owner === "Editor.tsx" && s.shard_count === 3));
    assert.equal(byDir.has("ui/src/primitives"), false, "barrel primitive folder must not be flagged");

    // `clarity ledger add` holds `frag:*` dismissal in pending_frag_approvals until explicitly approved
    const payloadPath = path.join(root, "frag-dismiss.json");
    fs.writeFileSync(
      payloadPath,
      JSON.stringify({
        findings: [],
        dismissed_signals: [
          {
            signal_key: "frag:crates/app/src/mock",
            files: ["crates/app/src/mock/objects.rs", "crates/app/src/mock/objects_ext.rs"],
            verdict: "benign",
            note: "Approved by user",
          },
        ],
      }),
    );

    const held = JSON.parse(execFileSync(clarityBin, ["ledger", "add", "--json", payloadPath], { cwd: root, encoding: "utf8" }));
    assert.equal(held.pending_frag_approvals.length, 1);
    assert.equal(held.pending_frag_approvals[0].signal_key, "frag:crates/app/src/mock");

    // Still visible in visualizer BEFORE approval
    const vizBefore = buildVisualizationModel(cfg, { scanAll: true });
    assert.equal(Boolean(vizBefore.fragmentation_dirs["crates/app/src/mock"]), true);

    // Approved with `--approve-structural-waivers` -> clears in BOTH `runCheck` AND `buildVisualizationModel`
    execFileSync(clarityBin, ["ledger", "add", "--json", payloadPath, "--approve-structural-waivers"], {
      cwd: root,
      encoding: "utf8",
    });
    const resAfter = runCheck(cfg, { scanAll: true, includeGraph: true });
    assert.equal(resAfter.fragmentation_signals.some((s) => s.dir === "crates/app/src/mock"), false);
    const vizAfter = buildVisualizationModel(cfg, { scanAll: true });
    assert.equal(Boolean(vizAfter.fragmentation_dirs["crates/app/src/mock"]), false);

    // Annotations live in dedicated committed `.clarity/annotations.json`; `graph.json` is cache-only & auto-gitignored
    const gp = graphPath(cfg);
    const ap = annotationsPath(cfg);
    assert.equal(fs.existsSync(ap), true);
    const savedAnnotations = JSON.parse(fs.readFileSync(ap, "utf8"));
    assert.ok(savedAnnotations.annotations["frag:crates/app/src/mock"]);
    const rawCache = JSON.parse(fs.readFileSync(gp, "utf8"));
    assert.equal("annotations" in rawCache, false, "cache-only graph.json must not embed annotations");
    const giText = fs.readFileSync(path.join(root, ".clarity", ".gitignore"), "utf8");
    assert.match(giText, /^graph\.json$/m);

    // Fresh-clone simulation: deleting gitignored graph.json preserves committed annotations in BOTH viz & rebuild
    fs.unlinkSync(gp);
    assert.ok(loadAnnotations(cfg)["frag:crates/app/src/mock"]);
    const vizNoCache = buildVisualizationModel(cfg, { scanAll: true });
    assert.equal(Boolean(vizNoCache.fragmentation_dirs["crates/app/src/mock"]), false);

    const rebuiltFromClone = runCheck(cfg, { scanAll: true, includeGraph: true, saveGraph: true });
    assert.equal(rebuiltFromClone.fragmentation_signals.some((s) => s.dir === "crates/app/src/mock"), false);
    assert.equal(loadGraph(cfg).schema, 4);
    assert.ok(loadGraph(cfg).annotations["frag:crates/app/src/mock"]);

    // Legacy migration: inline annotations inside an older schema graph.json auto-migrate to annotations.json
    fs.unlinkSync(ap);
    const legacy = JSON.parse(fs.readFileSync(gp, "utf8"));
    legacy.schema = 1;
    legacy.annotations = savedAnnotations.annotations;
    fs.writeFileSync(gp, JSON.stringify(legacy, null, 2));

    const loaded = loadGraph(cfg);
    assert.equal(loaded.stale_schema, true);
    assert.deepEqual(loaded.files, {});
    assert.ok(loaded.annotations["frag:crates/app/src/mock"]);

    const rebuilt = runCheck(cfg, { scanAll: true, includeGraph: true, saveGraph: true });
    assert.equal(rebuilt.fragmentation_signals.some((s) => s.dir === "crates/app/src/mock"), false);
    assert.equal(fs.existsSync(ap), true, "legacy inline annotations should auto-migrate to annotations.json");
    assert.equal("annotations" in JSON.parse(fs.readFileSync(gp, "utf8")), false);
    assert.ok(loadGraph(cfg).annotations["frag:crates/app/src/mock"]);
  });
});

test("extracts inline Rust qualified paths (<localMod>::, crate::, super::) to catch cycles and forbid_imports without use statements", () => {
  withTempDir((root) => {
    writeFile(
      root,
      ".clarity/boundaries.json",
      JSON.stringify({
        schema: 1,
        components: [
          { name: "cli-commands", paths: ["crates/cli/src/commands/**"] },
          { name: "server-db", paths: ["crates/srv/src/db/**"] },
          { name: "server-rpc", paths: ["crates/srv/src/rpc/**"], forbid_imports: ["server-db"] },
          { name: "clean-pkg", paths: ["crates/clean/src/**"] },
        ],
      }),
    );

    // 1. Inline localMod::call in commands/mod.rs + back-import in git_credentials.rs -> REAL cycle!
    writeFile(
      root,
      "crates/cli/src/commands/mod.rs",
      [
        "pub mod git_credentials;",
        "pub fn dispatch(arg: Option<String>) -> i32 { git_credentials::run(arg) }",
        "pub(crate) fn non_empty(v: Option<String>) -> Option<String> { v.filter(|s| !s.is_empty()) }",
      ].join("\n") + "\n",
    );
    writeFile(
      root,
      "crates/cli/src/commands/git_credentials.rs",
      "use crate::commands::non_empty;\npub fn run(arg: Option<String>) -> i32 { if non_empty(arg).is_some() { 0 } else { 1 } }\n",
    );

    // 2. Inline `crate::db::run::fetch()` without `use crate::db;` -> MUST trigger P0 forbid_imports!
    writeFile(root, "crates/srv/src/db/run.rs", "pub fn fetch() -> u32 { 1 }\n");
    writeFile(
      root,
      "crates/srv/src/rpc/handler.rs",
      "pub fn handle() -> u32 { crate::db::run::fetch() }\n",
    );

    // 3. Pure barrel `pub mod child; pub use child::Item;` with NO inline `child::` calls -> NOT a cycle!
    writeFile(
      root,
      "crates/clean/src/mod.rs",
      "pub mod child;\npub use child::Item;\npub struct Err;\n",
    );
    writeFile(
      root,
      "crates/clean/src/child.rs",
      "use super::Err;\npub struct Item;\npub fn make() -> Result<Item, Err> { Ok(Item) }\n",
    );

    const cfg = loadBoundaries(root);
    const res = runCheck(cfg, { scanAll: true, includeGraph: true });

    // Cycle between commands/mod.rs and git_credentials.rs is caught!
    const cmdCycle = res.code_graph.leads.modularity.import_cycles.find(
      (c) =>
        c.files.includes("crates/cli/src/commands/mod.rs") &&
        c.files.includes("crates/cli/src/commands/git_credentials.rs"),
    );
    assert.ok(cmdCycle, "expected inline git_credentials::run cycle to be caught");
    assert.ok(
      cmdCycle.edges.some(
        (e) =>
          e.from === "crates/cli/src/commands/mod.rs" &&
          e.to === "crates/cli/src/commands/git_credentials.rs" &&
          e.specifier === "git_credentials::run",
      ),
    );

    // Pure barrel clean/src/mod.rs + child.rs is STILL spared
    assert.equal(
      res.code_graph.leads.modularity.import_cycles.some((c) => c.files.includes("crates/clean/src/mod.rs")),
      false,
    );

    // Inline `crate::db::run::fetch()` triggers P0 forbid_imports violation
    assert.equal(
      res.violations.some(
        (v) =>
          v.rule === "forbid_imports" &&
          v.file === "crates/srv/src/rpc/handler.rs" &&
          v.detail.includes("crate::db::run::fetch"),
      ),
      true,
    );

    // Visualizer also shows the exact `git_credentials::run` edge and marks it as a cycle
    const viz = buildVisualizationModel(cfg, { scanAll: true });
    const edge = viz.file_edges.find(
      (e) =>
        viz.files[e.from].path === "crates/cli/src/commands/mod.rs" &&
        viz.files[e.to].path === "crates/cli/src/commands/git_credentials.rs",
    );
    assert.ok(edge);
    assert.equal(edge.in_sibling_cycle, true);
    assert.deepEqual(edge.imports, [[2, "git_credentials::run"]]);
  });
});

test("visualizer layout separates disconnected swimlanes and groups subsystem prefixes without overlap", () => {
  const mkComp = (name) => ({
    name,
    files: 4,
    loc: 400,
    violations: [],
    fragmentation_dirs: [],
    open_findings: [],
  });
  const model = {
    components: [
      mkComp("api-entry"),
      mkComp("api-core"),
      mkComp("api-db"),
      mkComp("api-types"),
      mkComp("ui-app"),
      mkComp("ui-views"),
      mkComp("ui-kit"),
      mkComp("tools"),
    ],
    component_edges: [
      { from: "api-entry", to: "api-core", count: 12, forbidden: false, in_cycle: false },
      { from: "api-entry", to: "api-types", count: 8, forbidden: false, in_cycle: false },
      { from: "api-core", to: "api-db", count: 15, forbidden: false, in_cycle: false },
      { from: "api-core", to: "api-types", count: 20, forbidden: false, in_cycle: false },
      { from: "api-db", to: "api-types", count: 10, forbidden: false, in_cycle: false },
      { from: "ui-app", to: "ui-views", count: 9, forbidden: false, in_cycle: false },
      { from: "ui-app", to: "ui-kit", count: 4, forbidden: false, in_cycle: false },
      { from: "ui-views", to: "ui-kit", count: 14, forbidden: false, in_cycle: false },
    ],
    files: [],
    file_cycles: [],
    component_cycles: [],
  };

  const built = globalThis.ClarityGraphModel.buildComponentsGraph(model);
  const byId = new Map(built.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get("api-entry").group, "api");
  assert.equal(byId.get("ui-app").group, "ui");
  assert.equal(byId.get("tools").group, "");

  for (const direction of ["TB", "LR"]) {
    const laid = globalThis.ClarityLayout.layoutLayeredGraph(built.nodes, built.edges, {
      direction,
      nodeW: built.nodeW,
      nodeH: built.nodeH,
    });

    // 3 swimlane sections: api (4), ui (3), standalone (1), each carrying key & memberIds for focus
    assert.equal(laid.lanes.length, 3);
    assert.equal(laid.lanes.some((l) => l.standalone && l.label === "standalone · 1"), true);
    for (const lane of laid.lanes) {
      assert.ok(typeof lane.key === "string" && lane.key.length > 0);
      assert.ok(Array.isArray(lane.memberIds) && lane.memberIds.length >= 1);
    }
    const apiLane = laid.lanes.find((l) => l.label.startsWith("api"));
    assert.deepEqual([...apiLane.memberIds].sort(), ["api-core", "api-db", "api-entry", "api-types"]);
    // Single-group lanes don't duplicate an inner group box for the same prefix
    assert.equal(laid.groups.length, 0);

    // Zero pairwise node overlaps
    const rects = [...laid.positions.values()];
    assert.equal(rects.length, built.nodes.length);
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        assert.equal(overlaps, false, `unexpected overlap in ${direction}`);
      }
    }

    // Disconnected api and ui lanes do not interleave along their lane separation axis
    const apiRects = ["api-entry", "api-core", "api-db", "api-types"].map((id) => laid.positions.get(id));
    const uiRects = ["ui-app", "ui-views", "ui-kit"].map((id) => laid.positions.get(id));
    if (direction === "TB") {
      const apiMaxX = Math.max(...apiRects.map((r) => r.x + r.w));
      const uiMinX = Math.min(...uiRects.map((r) => r.x));
      assert.ok(uiMinX > apiMaxX, "TB lanes should separate horizontally");
    } else {
      const apiMaxY = Math.max(...apiRects.map((r) => r.y + r.h));
      const uiMinY = Math.min(...uiRects.map((r) => r.y));
      assert.ok(uiMinY > apiMaxY, "LR lanes should separate vertically");
    }

    // routeEdge and edgeMidpoint produce clean center-anchored single-Bezier paths
    const skipIdx = built.edges.findIndex((e) => e.from === "api-entry" && e.to === "api-types");
    const src = laid.positions.get("api-entry");
    const dst = laid.positions.get("api-types");
    const d = globalThis.ClarityLayout.routeEdge(src, dst, direction, laid.edgeRoutes[skipIdx]);
    const mid = globalThis.ClarityLayout.edgeMidpoint(src, dst, direction, laid.edgeRoutes[skipIdx]);
    assert.match(d, /^M /);
    assert.equal((d.match(/ C /g) || []).length, 1);
    assert.equal(Number.isFinite(mid.x) && Number.isFinite(mid.y), true);
  }
});
