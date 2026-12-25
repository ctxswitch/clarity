# Clarity Dissect

Perform an isolated **structural and architectural teardown** of a component, module, subsystem, or repository—evaluating **ownership boundaries** (`ownership`) and **modularity, dependency graphs, cycles, mixed-concern sprawl, and over-fragmentation** (`modularity`)—persist confirmed findings to `.clarity/ledger.json`, and produce a concrete, behavior-preserving structural refactor plan. Do not edit code during dissection.

Use `dissect` to answer: *"Are the ownership boundaries, dependency graph, layer layout, and module splits right?"*
For **overall code health** (correctness bugs, duplication, local complexity, readability, comment accuracy, error clarity), use [audit.md](audit.md). For **changes** (catching both structure and health on a branch diff), use [review.md](review.md).

## Step 1: Resolve target

Resolve the user's target to a specific component name from `.clarity/boundaries.json`, a concrete directory/module path, or `--all` for a repo-wide structural dissection.

## Step 2: Gather deterministic structural metrics and prior state

Run:

```bash
# Scoped component or path:
<skill-dir>/scripts/clarity check <target> --graph --neighbors --json
# Or repo-wide structural dissection:
<skill-dir>/scripts/clarity check --all --graph --json
```

And fetch overlapping open findings:

```bash
<skill-dir>/scripts/clarity ledger list --status open --component <component> --json
```

(If `<target>` spans multiple components or is `--all`, run `ledger list --status open --json` and filter overlapping paths.)

## Step 3: Run isolated fresh-context structural teardown

**Hard invariant:** Delegate deep structural inspection to **one fresh read-only sub-agent** (`invoke_subagent`, TypeName `research`). Only run inline if no sub-agent tool is exposed, and prefix the report with `⚠️ DEGRADED: inline dissect (no sub-agent tool exposed)`.

Instruct the sub-agent to:
1. **No-shell constraint:** Use **`read_file` ONLY—do NOT run `run_command`, `git`, `grep`, or any shell commands** (so it never blocks waiting on user shell approvals). Pass the exact target file list (from `by_component`) and caller/callee file paths (from `neighbors`: `imports` and `imported_by`) directly in the prompt.
2. Read `<skill-dir>/reference/anti-patterns.md`, `<skill-dir>/reference/scoring-rubric.md`, and `.clarity/boundaries.json` (if present) first.
3. Inspect the deterministic structural output (`violations`, `applicable_rules`, `dependency_graph.edges`, `dependency_graph.cycles`, `fragmentation_signals`, `unowned_files`, `neighbors`, waivers) and read the key target files plus immediate callers/callees via `read_file` to verify real structural causes.
4. Evaluate strictly the 2 **structural** categories using the Owner Test, Change-Impact Trace, and Cold-Read Hop Count, checking every named rule in `applicable_rules`:
   - **Ownership & Boundaries (`ownership`):** `forbid_imports` leaks, `must_not_know` breaches, split writers mutating the same file/state/table outside its single owner, transport/handler bloat, fat entrypoints, unowned dumping-grounds (`utils/`, `common/`), over-exposed `pub` API surfaces.
   - **Modularity & Coupling (`modularity`):**
     - *Component dependency cycles* (`A -> B -> A`) and the cleanest edge to break each cycle; hub/god components; unexpected cross-layer shortcuts.
     - *Mixed-concern monoliths* combining unrelated responsibilities that should be split along clear boundaries (`decouple`).
     - *Flat-folder layer mismatches* where multiple declared layers sit flat in one directory instead of matching their layer boundaries (`decouple`).
     - *Over-split / fragmented directories* (`fragmentation_signals`: mutual sibling import cycles `a <-> b`, inherent `impl` blocks scattered across 3+ files, standalone micro-file re-export files, over-sharded small folders) that break top-to-bottom reading flow and should be merged (`defrag`).
   - *(Leave correctness bugs, duplicated helpers, local control-flow simplification, and human readability polish to `audit`.)*
   - Report `fixed`, `still_open`, or `partially_fixed` for any overlapping open structural ledger findings.
5. Return:
   - **Executive Structural Diagnosis**: a blunt 2–3 sentence architectural read.
   - **Dependency Map & Cycles** (inbound/outbound edges, hub components, unexpected layer-skips, cycles).
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Structural Findings** (`P0` | `P1` | `P2` | `P3`, each assigned to **one primary category** from `ownership` or `modularity`, with `component`, `rule` citing any violated named rule from `applicable_rules`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **What Holds Cleanly**: 2–3 boundaries or structural choices worth preserving.
   - **Constraint**: do not invent findings when structure is clean; do not emit a pass/fail verdict (ratings are computed mechanically from findings).

## Step 4: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers, deterministic facts, and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the `1–4` median ratings mechanically (`clarity score --mode dissect --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete the temp file, and present the complete teardown in chat:

1. **Header**: `Rating: <rating>/4 | Findings: <P0> P0, <P1> P1, <P2> P2, <P3> P3 | Method: fresh-subagent (<conversationId>) | Target: <target>` (or the degraded banner).
2. **Structural Ratings Table** (the 2 structural categories from `clarity score`: `ownership`, `modularity`, each `1–4`, `4` = best) + deterministic snapshot (components, files, `P0` boundary violations, cycles, fragmentation signals, unowned files).
3. **Executive Structural Diagnosis**: blunt 2–3 sentence architectural read.
4. **Dependency Map & Cycles**: concise table of outbound/inbound edges, unexpected cross-layer edges, and cycles.
5. **Prior Findings Check** *(if any overlapped)*
6. **Structural Findings** (grouped `P0` → `P1` → `P2` → `P3`, with assigned `C<n>` ledger IDs and clickable links).
7. **Recommended Actions (Ordered Sequence)**: map **every** actionable finding (`P0` → `P1` → `P2`, boundary moves & cycle breaks first, then mixed-concern splits and layer alignment, then over-split merges) into a numbered command list with concise focus context:
   - Only recommend commands from `/clarity decouple`, `/clarity defrag`, `/clarity waive` (plus `/clarity init` only for unowned modules). Never recommend `/clarity audit`, `/clarity dissect`, `/clarity review`, or `/clarity blueprint` as a remediation step. Skip commands that address zero issues. End with `/clarity dissect <target>` as the single final re-verification step if any changes were recommended.
8. **What Holds Cleanly**
9. **Ledger line**: `Open ledger: X P0, Y P1, Z P2, W P3`.

## Step 5: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response. Skip only when there are 0 actionable findings or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Priority / Scope:** *"All P0 + P1 structural findings in recommended order"*, *"P0 boundary leaks & cycles only"*, *"Top 2–3 highest-leverage changes"*, or specific `C<n>` IDs / themes from the report.
2. **Execution mode:** *"Execute the selected sequence automatically step-by-step"*, *"Keep the scoped Action Summary to run manually"*, or *"Run step 1 first and pause"*.
3. **Waivers / Off-limits** *(only if relevant)*: Are any boundary edges intentional trade-offs to `/clarity waive` or files to leave untouched?

After receiving the user's answers, filter out any out-of-scope or off-limits items, then either execute the chosen sequence step-by-step (verifying and closing ledger IDs) or output the scoped **Action Summary** ready to run one at a time, all at once, or in any order.
