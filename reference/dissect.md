# Clarity Dissect

Perform a **structural and architectural teardown** of a component, module, subsystem, or repository—evaluating ownership boundaries, seams, dependency graphs & cycles, coupling, mixed-concern sprawl, and over-fragmentation—persist confirmed findings to `.clarity/ledger.json`, and produce a concrete, behavior-preserving structural refactor plan. Do not edit code during dissection.

Use `dissect` to answer: *"Are the ownership boundaries, seams, dependency graph, and module splits right?"*
For **overall code health** (duplication, local complexity, readability, comment accuracy, error clarity), use [audit.md](audit.md). For **changes** (catching both structure and health on a branch diff), use [review.md](review.md).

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
4. Evaluate **structural and architectural integrity** using the Owner Test, Change-Impact Trace, and Cold-Read Hop Count, checking every named rule in `applicable_rules`:
   - **Ownership & boundary integrity:** `forbid_imports` leaks, `must_not_know` breaches, split writers mutating the same state/table, transport/handler bloat, fat entrypoints, unowned dumping-grounds (`utils/`, `common/`), over-exposed `pub` API surfaces.
   - **Dependency graph & coupling:** component cycles (`A -> B -> A`) and the cleanest edge to break each DAG cycle, god/hub components, unexpected cross-layer shortcuts.
   - **Module boundaries (too coarse vs. too fragmented):**
     - *Mixed-concern monoliths* combining unrelated responsibilities that should be split along real seams (`decouple`).
     - *Over-split / fragmented directories* (`fragmentation_signals`: mutual sibling import cycles `a <-> b`, inherent `impl` blocks scattered across 3+ files, micro-file re-export stubs, over-sharded small folders) that break top-to-bottom reading flow and should be merged (`defrag`).
   - Report `fixed`, `still_open`, or `partially_fixed` for any overlapping open ledger findings.
5. Return:
   - **Verdict** & **Structural Summary** (plus pillar scores derived strictly from `scoring-rubric.md`), and a blunt 2–3 sentence **Executive Structural Diagnosis**.
   - **Dependency Map & Cycles** (inbound/outbound edges, hub components, unexpected layer-skips, cycles).
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Structural Findings** (`P0` / `P1` / `P2`, with single `category`, `component`, `rule` citing any violated named rule from `applicable_rules`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **Recommended Actions**: ordered, behavior-preserving **structural action steps only** (boundary moves & cycle breaks first, then mixed-concern splits, then over-split merges) using `/clarity decouple`, `/clarity defrag`, `/clarity fix`, `/clarity waive` (plus `/clarity init` only for unowned modules).
   - **What Holds Cleanly**: 2–3 boundaries or structural seams worth preserving.

## Step 4: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers, deterministic facts, and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the canonical score and verdict mechanically (`clarity score --mode dissect --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete the temp file, and present the complete teardown in chat:

1. **Header**: `Verdict: <verdict> | Score: <total>/20 | Method: fresh-subagent (<conversationId>) | Target: <target>`
2. **Executive Structural Diagnosis**: blunt 2–3 sentence architectural read + deterministic snapshot (components, files, `P0` boundary violations, cycles, fragmentation signals, unowned files).
3. **Dependency Map & Cycles**: concise table of outbound/inbound edges, unexpected cross-layer edges, and cycles.
4. **Prior Findings Check** *(if any overlapped)*
5. **Structural Findings** (grouped `P0` → `P1` → `P2`, with assigned `C<n>` ledger IDs and clickable links)
6. **Recommended Actions (Full Ordered Sequence)**: map **every** actionable finding (`P0` → `P1` → `P2`, boundary moves & cycle breaks first, then mixed-concern splits, then over-split merges) into a numbered command list with concise focus context and behavior-preservation notes.
   - **Rules for recommendations:** Only recommend commands from `/clarity decouple`, `/clarity defrag`, `/clarity fix`, `/clarity waive` (plus `/clarity init` for unowned modules, or `/clarity simplify`/`/clarity extract` only when a structural seam requires removing a bad wrapper or extracting a shared owner). Never recommend `/clarity audit`, `/clarity dissect`, `/clarity review`, or `/clarity blueprint` as a remediation step. Skip commands that address zero issues. End with `/clarity dissect <target>` as the single final re-verification step if any fixes were recommended.
7. **What Holds Cleanly**
8. **Ledger line**: `Open ledger: X P0, Y P1, Z P2`

## Step 5: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response. Skip only when `verdict` is `clean` with 0 actionable findings, or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Priority / Scope:** *"All P0 + P1 structural findings in recommended order"*, *"P0 boundary leaks & cycles only"*, *"Top 2–3 highest-leverage seams"*, or specific `C<n>` IDs / themes from the report.
2. **Execution mode:** *"Execute the selected sequence automatically step-by-step"*, *"Keep the scoped Action Summary to run manually"*, or *"Run step 1 first and pause"*.
3. **Waivers / Off-limits** *(only if relevant)*: Are any boundary edges intentional trade-offs to `/clarity waive` or files to leave untouched?

After receiving the user's answers, filter out any out-of-scope or off-limits items, then either execute the chosen sequence step-by-step (verifying and closing ledger IDs) or output the scoped **Action Summary** ready to run one at a time, all at once, or in any order.
