# Clarity Audit

Run an isolated **structure, code-health, and documentation-truth audit** across **any target**—a branch/PR diff (`audit diff` / `audit pr`), a component or path (`audit <target>`), or the entire repository (`audit` / `audit --all`)—evaluating **structure** (`ownership`, `modularity`), **code health** (`correctness`, `duplication`, `simplicity`, `maintainability`), and **documentation** (`documentation`), persisting confirmed findings to `.clarity/ledger.json`, and producing an ordered action plan. Do not edit code or docs during the audit.

For `.clarity/` **config and ledger hygiene**, use [doctor.md](doctor.md).

## Step 1: Resolve scope and gather deterministic baseline

- **Whole repository (default / `--all`):** scan the full repo (includes `doc_drift` and full component graph).
- **Diff / PR (`diff` or `pr`):** all uncommitted changes plus commits on the current branch ahead of `base_branch` (from `.clarity/boundaries.json`, falling back to `main`).
- **Component or path (`<target>...`):** resolve named components from `.clarity/boundaries.json` or any arbitrary directory/file paths.

Run simple, unchained `clarity` commands in the main session:

```bash
# Whole repo:
<skill-dir>/scripts/clarity check --all --graph --json
# Or diff / PR:
<skill-dir>/scripts/clarity check --diff --graph --neighbors --json
<skill-dir>/scripts/clarity diff --out .clarity/.tmp-audit-diff.patch --json
# Or arbitrary component/path:
<skill-dir>/scripts/clarity check <target>... --graph --neighbors --json
```

Fetch open ledger findings:

```bash
<skill-dir>/scripts/clarity ledger list --status open --json
```

*(If the repo has a fast native dead-code linter already configured—such as `cargo clippy`, `knip`, `go vet`/`deadcode`, or `vulture`—you may capture its output in the main session for the auditor; never install new tools without asking.)*

Delete `.clarity/.tmp-audit-diff.patch` after the audit completes (when created in diff mode).

### Large-Repo Hotspot & Sharding Rule (`files_scanned > 80`)

Do not cram 200+ source files into a single sub-agent prompt—context saturation causes superficial skimming. When `files_scanned > 80` on a whole-repo audit:
1. **Prioritize deterministic hotspots first:** components with `violations`, `cycles`, `fragmentation_signals`, `dead_code_signals`, `doc_drift`, highest cross-component edge fan-in/fan-out, or highest `non_test_loc`.
2. **Shard cleanly by component (or top 2–4 hotspot components)** when parallel sub-agents are available, OR ask the user which top hotspot components to audit deeply while reporting the full deterministic snapshot across the entire repo. Always state the exact files inspected vs. total repo files in the report header.

## Step 2: Run isolated fresh-context audit

**Hard invariant:** Delegate code inspection to **one fresh read-only sub-agent** (or sharded read-only sub-agents by component on large repos). Do not run inline just because it feels faster; breaking author confirmation bias is the core mechanism of `clarity`. Only fall back inline if no sub-agent tool is exposed, and prefix the report with `⚠️ DEGRADED: inline audit (no sub-agent tool exposed)`.

Instruct the sub-agent to:
1. **No-shell constraint:** Use **read-only file and search tools ONLY—never run shell commands**. Pass the exact target file list (from `by_component`), doc files (from `doc_drift.doc_files` when scanned), caller/callee file paths (from `neighbors`: `imports` and `imported_by`, when scoped), and `.clarity/.tmp-audit-diff.patch` (when auditing a diff/PR) directly in the prompt.
2. Read `<skill-dir>/reference/anti-patterns.md`, `<skill-dir>/reference/scoring-rubric.md`, and `.clarity/boundaries.json` (if present) first.
3. **Diff Attribution Rule *(when scope is `diff` / `pr`)*:** Rate **only** defects introduced or worsened by this diff. List untouched pre-existing `--graph` cycles for context only—never penalize a PR for pre-existing debt on unchanged lines. A pure mechanical rename touching an already-leaked file is pre-existing context; adding new logic that **extends** a leaked boundary is a `P0`.
4. Inspect the deterministic output (`violations`, `applicable_rules`, `dependency_graph.edges`, `dependency_graph.cycles`, `fragmentation_signals`, `dead_code_signals`, `doc_drift`, `unowned_files`, `neighbors`, waivers) and read real source and doc files across the target scope. Treat `fragmentation_signals`, `dead_code_signals`, and `doc_drift` as **directional signals, not automatic verdicts**—verify each candidate in real code (accounting for dynamic dispatch, framework entrypoints, and intentional public library APIs) before reporting or dismissing it. Evaluate all 7 categories per [anti-patterns.md](anti-patterns.md) and [scoring-rubric.md](scoring-rubric.md), applying the **Paired-Pole Guardrails** so you neither ignore real defects nor pad low-value nits. Also check `fixed`, `still_open`, or `partially_fixed` for any overlapping open ledger findings.
5. Return:
   - **Executive Diagnosis**: a blunt 2–3 sentence structural, code-health, and documentation-truth read.
   - **Dependency Map & Cycles** (inbound/outbound edges, hub components, unexpected layer-skips, cycles).
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Findings** (`P0` | `P1` | `P2` | `P3`, each assigned to **one primary category** from `ownership`, `modularity`, `correctness`, `duplication`, `simplicity`, `maintainability`, `documentation`, with `component`, `rule` citing any violated named rule from `applicable_rules` or `""`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **What Holds Cleanly**: 2–3 concrete boundaries, modules, or practices worth preserving.
   - **Constraint**: omit style nitpicks, formatting, or waived issues; do not invent findings when code is healthy; do not emit a pass/fail verdict (ratings are computed mechanically from findings).

## Step 3: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers, deterministic facts, and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the `1–4` monotonic ratings mechanically (`clarity score --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete temp files, and present the complete audit in chat:

1. **Header**: `Rating: <rating>/4 | Findings: <P0> P0, <P1> P1, <P2> P2, <P3> P3 | Method: fresh-subagent (<conversationId>) | Scope: <scope>` (or the degraded banner).
2. **Category Ratings Table** (all 7 categories from `clarity score`: `ownership`, `modularity`, `correctness`, `duplication`, `simplicity`, `maintainability`, `documentation`, each `1–4`, `4` = best) + deterministic snapshot (components, files, `P0` boundary violations, cycles, fragmentation signals, dead-code signals, broken doc refs, unowned files).
3. **Executive Diagnosis** + **Dependency Map & Cycles** (concise table of edges, unexpected cross-layer shortcuts, and cycles).
4. **Prior Findings Check** *(if any overlapped)*
5. **Findings** (grouped `P0` → `P1` → `P2` → `P3`, with assigned `C<n>` ledger IDs and clickable file links).
6. **Recommended Actions (Ordered Sequence)**: map **every** actionable finding (`P0` → `P1` → `P2`, boundary moves & cycle breaks first, then correctness bugs, then splits/merges/extractions/simplifications/polish/align) into a numbered list with concise focus context:
   - `ownership` / mixed-concern splits / layer alignment → `/clarity split`
   - Over-split sibling files / sibling cycles → `/clarity defrag`
   - `correctness` bugs → direct bug fix + regression test (followed by `clarity verify` and closing the ledger ID)
   - `duplication` → `/clarity extract`
   - `simplicity` (including zombie code & dead exports) → `/clarity simplify`
   - `maintainability` (code comprehension & error context) → `/clarity polish`
   - `documentation` (stale/false-truth comments, broken doc paths, drifted `README.md`/`AGENTS.md`/`docs/`) → `/clarity align`
   - Deliberate trade-offs → `/clarity waive`; unowned modules → `/clarity sync`
   - Never recommend `/clarity audit` as a remediation step. Skip commands that address zero issues. End with `/clarity audit <scope>` as the single final re-verification step if any changes were recommended.
7. **What Holds Cleanly**: 2–3 bullets.
8. **Ledger line**: `Open ledger: X P0, Y P1, Z P2, W P3`.

## Step 4: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response (nothing follows them). Skip only when there are 0 actionable findings or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Priority / Scope:** *"All P0 + P1 findings in recommended order"*, *"P0 boundary leaks & cycles only"*, *"Top 2–3 highest-leverage items"*, or specific `C<n>` IDs / themes from the report.
2. **Execution mode:**
   - **Run the selected sequence automatically step-by-step** (execute each command or bug fix in order, run `clarity verify`, and close resolved ledger items as you go)
   - **Keep the scoped Action Summary** to run manually one at a time, all at once, or in any order
   - **Run step 1 first** and pause before continuing
3. **Waivers / Off-limits** *(only if relevant)*: Should any finding be waived in `.clarity/boundaries.json` or any file left untouched?

After receiving the user's answers, filter the **Recommended Actions** to their chosen focus, scope, and any off-limits areas, then execute step-by-step or output the scoped **Action Summary**.
