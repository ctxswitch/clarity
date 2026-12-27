# Clarity Audit

Run an isolated **structure, code-health, and documentation-truth audit** across **any target**—a branch/PR diff (`audit diff` / `audit pr`), a component or path (`audit <target>`), or the entire repository (`audit` / `audit --all`)—evaluating **structure** (`ownership`, `modularity`), **code health** (`correctness`, `duplication`, `simplicity`, `maintainability`), and **documentation** (`documentation`), persisting confirmed findings to `.clarity/ledger.json`, and producing an ordered action plan. Do not edit code or docs during the audit.

For `.clarity/` **config and ledger hygiene**, use [doctor.md](doctor.md).

## Step 1: Resolve scope and gather deterministic baseline

- **Whole repository (default / `--all`):** scan the full repo (includes `doc_drift` and full component graph).
- **Diff / PR (`diff` or `pr`):** all uncommitted changes plus commits on the current branch ahead of `base_branch` (from `.clarity/boundaries.json`, falling back to `main`).
- **Component or path (`<target>...`):** resolve named components from `.clarity/boundaries.json` or any arbitrary directory/file paths.

Run simple, unchained `clarity` commands in the main session:

```bash
# Whole repo (persists incremental .clarity/graph.json cache for hash-pinned dismissed_signals):
<skill-dir>/scripts/clarity check --all --graph --save-graph --json
# Or diff / PR:
<skill-dir>/scripts/clarity check --diff --graph --neighbors --save-graph --json
<skill-dir>/scripts/clarity diff --json
# Or arbitrary component/path:
<skill-dir>/scripts/clarity check <target>... --graph --neighbors --save-graph --json
```

Fetch open ledger findings:

```bash
<skill-dir>/scripts/clarity ledger list --status open --json
```

*(If the repo has a fast native dead-code linter already configured—such as `cargo clippy`, `knip`, `go vet`/`deadcode`, or `vulture`—you may capture its output in the main session for the auditor; never install new tools without asking.)*

**Never** write diff patches or JSON slices to `.clarity/`, `.cache/`, or `/tmp/` for sub-agents to read—dot-dir and out-of-workspace reads trigger manual user approval prompts.

## Step 2: Run isolated fresh-context audit (Whole-Scope, Never Sharded)

**Hard invariant (Zero Sharding, Zero Deferral, Zero Escape Hatches):** Delegate code inspection to **ONE fresh read-only sub-agent** for the entire requested scope (whole repo, component, path, or diff). **NEVER shard, chunk, partition, sample, "top 2–4 hotspot components only," or defer parts of the scope—not across multiple sub-agents and not even on large repositories.** Splitting or deferring an audit breaks big-picture cross-component visibility—causing auditors to miss cross-component duplication, split writers, parallel state machines, and layer drift, or to falsely dismiss systemic duplication as "benign local boilerplate." Only narrow scope when the user explicitly requests a narrower target (`audit <target>` or `audit diff`). Do not run inline just because it feels faster; breaking author confirmation bias is the core mechanism of `clarity`. Only fall back inline if no sub-agent tool is exposed, and prefix the report with `⚠️ DEGRADED: inline audit (no sub-agent tool exposed)`.

In the parent session, read `<skill-dir>/reference/anti-patterns.md`, `<skill-dir>/reference/scoring-rubric.md`, and `.clarity/boundaries.json` (if present) **once**, then instruct the single fresh auditor:
1. **No-shell & zero-dotdir-read constraint:** Use **read-only file and search tools on tracked repository source and doc files ONLY—never run shell commands, and never call `read_file` on `.clarity/`, `.agents/`, `.cache/`, or `/tmp/` files**. Pass the full scope's compact context directly inline in the prompt: target file list (`by_component`, `file_metrics`), doc files (`doc_drift.doc_files`), caller/callee file paths (`neighbors`), diff patch (when auditing a diff/PR), deterministic `violations`, `applicable_rules`, `dependency_graph`, `fragmentation_signals`, `dead_code_signals`, `doc_drift`, `unowned_files`, `code_graph` (`summary`, `baselines`, `leads.{ownership, duplication, simplicity, modularity}` including `boundary_reexports`, `similar_functions`, `redeclared_helpers`, `single_caller_wrappers`, `single_impl_traits`, `reexport_stub_files`, `import_cycles`, `monolith_outliers`, `deep_relative_imports`), active waivers, overlapping open ledger findings, plus a concise inline summary of the 7-category rubric and paired-pole guardrails.
2. **Diff Attribution Rule *(when scope is `diff` / `pr`)*:** Rate **only** defects introduced or worsened by this diff. List untouched pre-existing `--graph` cycles for context only—never penalize a PR for pre-existing debt on unchanged lines. A pure mechanical rename touching an already-leaked file is pre-existing context; adding new logic that **extends** a leaked boundary is a `P0`. Flag **mechanical detector-gaming** introduced by the diff (e.g., rewriting idiomatic methods into free functions across the same files without reducing fragmentation, adding pass-through wrapper structs, or laundering forbidden imports via middle-component re-exports) as a `P1` `simplicity`/`modularity` defect.
3. **Mandatory Two-Pass Evaluation Order (Anti-Anchoring) & 100% Signal Accounting:**
   - **Pass 1 — Unanchored Code, Ownership & Duplication Sweep:** Read source and doc files across the entire scope directly—do not sample, skim, or defer files—evaluating all 7 categories (`ownership`, `modularity`, `correctness`, `duplication`, `simplicity`, `maintainability`, `documentation`) per [anti-patterns.md](anti-patterns.md) and [scoring-rubric.md](scoring-rubric.md) *before* triaging graph leads.
   - **Pass 2 — Whole-Repo Graph Signal Verification & No Silent Cycle Waivers:** Evaluate **every** surfaced `signal_key` across `fragmentation_signals`, `dead_code_signals`, `code_graph.leads.{ownership, duplication, simplicity, modularity}`, and `doc_drift` in full repository context. Treat deterministic leads as **high-recall directional signals, never automatic verdicts**—verify each candidate in real code (accounting for dynamic dispatch, framework entrypoints, and intentional public library APIs). Every surfaced `signal_key` MUST appear in either `findings` or `dismissed_signals` (`{ signal_key, files, verdict: "benign", note }`) with cited file:line evidence so Step 3 persists verified-benign non-cycle signals into `.clarity/annotations.json` pinned to each involved file's SHA-256 hash. Never dismiss a repo-wide cross-file duplication signal as `benign` just because one file looks small—judge it at full repository scale. **Hard Cycle, Severity Floor & User-Approval Rules:**
     - Every unwaived deterministic `component_cycle` violation in `violations` MUST be emitted as a finding (`P1` `modularity`/`ownership` — never silently dismissed as a "benign grouping artifact" unless explicitly waived in `.clarity/boundaries.json`). If you believe a component cycle is an intentional trade-off worth waiving, still emit the `P1` finding and flag it as a **proposed waiver** for the user to allow or deny.
     - Verify every whole-repo file import cycle in `code_graph.leads.modularity.import_cycles`: any confirmed `cross_component` or `cross_directory` cycle is **at minimum `P2`** (and **`P1`** when it spans ≥ 4 files or forces awkward test mocks/layer workarounds) — **never downgrade a real cross-directory import cycle to `P3` to inflate the rating to `4/4`**.
     - **Never independently waive or silently dismiss any cycle (`component_cycle` or `import_cycle:*`) or fragmentation warning (`frag:*`):** any cycle or fragmentation signal you recommend treating as benign/waived MUST be surfaced explicitly to the user in **Dependency Map & Cycles** (or a **Fragmentation Review** subsection) and in the **Step 4 triage questions** so the user can allow or deny each waiver/dismissal. `clarity ledger add` enforces this mechanically by holding `import_cycle:*` and `frag:*` dismissals in `pending_cycle_approvals` / `pending_frag_approvals` until the user approves them (never pass `--approve-structural-waivers` / `--approve-cycle-waivers` during `audit`).
     - Also check `fixed`, `still_open`, or `partially_fixed` for any overlapping open ledger findings.
4. Return:
   - **Executive Diagnosis**: a blunt 2–3 sentence structural, code-health, and documentation-truth read.
   - **Dependency Map & Cycles** (inbound/outbound edges, hub components, unexpected layer-skips, cycles).
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Findings** (`P0` | `P1` | `P2` | `P3`, each assigned to **one primary category** from `ownership`, `modularity`, `correctness`, `duplication`, `simplicity`, `maintainability`, `documentation`, with `component`, `rule` citing any violated named rule from `applicable_rules` or `""`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **Dismissed Signals** (`signal_key`, `files`, `verdict: "benign"`, `note`) for every surfaced graph signal verified benign in code (persisted into `.clarity/annotations.json` alongside findings via `clarity ledger add --json`).
   - **What Holds Cleanly**: 2–3 concrete boundaries, modules, or practices worth preserving.
   - **Constraint**: omit style nitpicks, formatting, or waived issues; do not invent findings when code is healthy; do not emit a pass/fail verdict (ratings are computed mechanically from findings).

## Step 3: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers, deterministic facts, and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the `1–4` monotonic ratings mechanically (`clarity score --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete temp files, and present the complete audit in chat:

1. **Header**: `Rating: <rating>/4 | Findings: <P0> P0, <P1> P1, <P2> P2, <P3> P3 | Method: fresh-subagent (<conversationId>) | Scope: <scope>` (or the degraded banner).
2. **Category Ratings Table** (all 7 categories from `clarity score`: `ownership`, `modularity`, `correctness`, `duplication`, `simplicity`, `maintainability`, `documentation`, each `1–4`, `4` = best) + deterministic snapshot (components, files, `P0` boundary violations, cycles, fragmentation signals, dead-code signals, broken doc refs, unowned files).
3. **Executive Diagnosis** + **Dependency Map & Cycles** (concise table of edges, unexpected cross-layer shortcuts, **every** surfaced component cycle, `import_cycles` entry, and `fragmentation_signals` directory — explicitly marking any cycle or fragmentation signal proposed as a waiver/benign dismissal as *Awaiting User Approval* with exact files and reason).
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
7. **Execution Plan** *(required whenever there is ≥ 1 finding of **any** severity `P0`–`P3` — never skip it just because findings are `P2`/`P3`)*: immediately follow **Recommended Actions** with a concrete, copy-ready execution plan grouped into dependency-ordered **Batches / PR slices** so the user knows exactly how to land the fixes cleanly:
   - Group related findings into logical batches (e.g., *Batch 1 — P0 Boundary/Cycle Fixes*, *Batch 2 — Correctness Bugs + Regression Tests*, *Batch 3 — Structural Cleanup*, *Batch 4 — Docs & Comments*), explicitly noting **ordering dependencies vs. parallelizable batches** and whether they fit in **one PR or stacked PRs**.
   - For each batch, list: **IDs**, **exact command or direct fix**, **verification gate** (`clarity check --diff --graph` + `clarity verify` + ledger close), and **expected rating progression** (e.g., `2/4 → 3/4 → 4/4`).
8. **What Holds Cleanly**: 2–3 bullets.
9. **Ledger line**: `Open ledger: X P0, Y P1, Z P2, W P3`.

## Step 4: Ask targeted triage questions (always last, always visible inline)

Write the entire report (including the **Execution Plan**) first; the triage questions are the **last** thing in the response (nothing follows them). Skip only when there are 0 findings (all `P0`–`P3` are 0) or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`). Always render the triage choices **as visible markdown text inline at the end of the response** (even if a structured question widget is also invoked, never omit the inline markdown questions or end silently after `Open ledger:`):

Ask **2–3 concrete questions** tied directly to the Execution Plan:
1. **Priority / Scope:** *"Run the full Execution Plan batch-by-batch"*, *"P0 + P1 batches only"*, *"Batch 1 first and pause"*, or specific `C<n>` IDs / batches from the plan.
2. **Execution mode:**
   - **Execute automatically batch-by-batch** (run each batch in order, verify with `clarity check` + `clarity verify`, and close resolved ledger items as you go)
   - **Execute Batch 1 now and pause** for review before Batch 2
   - **Keep the Execution Plan** to run manually
3. **Proposed Cycle & Fragmentation Waivers / Dismissals — Allow or Deny** *(required whenever any `component_cycle` waiver, `import_cycle:*` dismissal, or `frag:*` dismissal is proposed)*: list **each** proposed waiver/dismissal explicitly (path/files + trigger + reason) and ask the user to **allow** (persist via `/clarity waive` or `clarity ledger add --approve-structural-waivers`, which also clears it in `clarity visualize`) or **deny** (promote into `.clarity/ledger.json` and the Execution Plan to refactor/consolidate).
4. **Other Waivers / Off-limits** *(only if relevant)*: Should any other finding be waived in `.clarity/boundaries.json` or any file left untouched?

After receiving the user's answers, filter the **Execution Plan** to their chosen focus, scope, and any off-limits areas, then execute batch-by-batch or output the scoped plan ready to run manually.
