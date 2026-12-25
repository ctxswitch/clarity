# Clarity Audit

Run an isolated **code-health audit** across a repository, subsystem, or module—evaluating **correctness bugs** (`correctness`), **duplication** (`duplication`), **complexity & over-engineering** (`simplicity`), and **human maintainability** (`maintainability`)—persist confirmed findings to `.clarity/ledger.json`, and produce an ordered action plan. Do not edit code during the audit.

Use `audit` to answer: *"Is this code bug-free, simple, DRY, and maintainable for a human?"*
For **structural and architectural integrity** (ownership boundaries, dependency graphs, cycles, mixed-concern splits, and over-fragmented files), use [dissect.md](dissect.md). For **changes** (catching both code health and structure on a branch diff), use [review.md](review.md). For `.clarity/` **config and ledger hygiene**, use [doctor.md](doctor.md).

## Step 1: Resolve scope and gather deterministic baseline

- Default to `--all` (whole repository) if no target is named, or scope to the requested directory/component(s).
- Run deterministic baseline checks and fetch overlapping open ledger findings:

```bash
# Whole repo:
<skill-dir>/scripts/clarity check --all --json
# Or scoped subsystem/components:
<skill-dir>/scripts/clarity check <target>... --neighbors --json
```

```bash
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Run isolated fresh-context code-health audit

**Hard invariant:** Delegate code inspection to **one fresh read-only sub-agent** (`invoke_subagent`, TypeName `research`). Only run inline if no sub-agent tool is exposed, and prefix the report with `⚠️ DEGRADED: inline audit (no sub-agent tool exposed)`.

Instruct the sub-agent to:
1. **No-shell constraint:** Use **`read_file` ONLY—do NOT run `run_command`, `git`, `grep`, or any shell commands** (so it never blocks waiting on user shell approvals). Pass the exact target file list (from `by_component`) directly in the prompt.
2. Read `<skill-dir>/reference/anti-patterns.md`, `<skill-dir>/reference/scoring-rubric.md`, and `.clarity/boundaries.json` (if present) first.
3. Sample and read real source files across the target scope via `read_file`—never report speculative issues without verifying actual causes in code—evaluating strictly the 4 **code-health** categories:
   - **Correctness & Reliability (`correctness`):** logic or parser edge-case bugs, substring/alias false positives, uncaught async rejections, silent error swallowing, race conditions, broken invariants, or drifted copies causing wrong behavior.
   - **Duplication (`duplication`):** copy-pasted validation, parsing, path resolution, retry loops, error mapping, or parallel state machines across 2+ paths or files that can drift out of sync.
   - **Complexity & Over-Engineering (`simplicity`):** single-caller traits/interfaces, pass-through wrappers, inline pass-through re-exports, speculative factories/flags, dead fields/branches, unnecessary round-trips or hot-loop waste, deep arrow-code nesting, unnecessary shared mutable state.
   - **Human Maintainability (`maintainability`):** working-memory overload (>4 simultaneous mutable locals/preconditions), vague/dishonest names, opaque signatures (mystery booleans, positional tuples), buried happy paths or dense over-compressed chains, **narrative, stale, or false-truth comments verified against actual code**, and bare errors lacking incident context.
   - *(Leave ownership boundaries, dependency cycles, mixed-concern module splits, and over-split sibling folders to `dissect`; if deterministic `clarity check` surfaced `forbid_imports` violations or `fragmentation_signals`, note their count in one brief cross-reference line only.)*
   - Report `fixed`, `still_open`, or `partially_fixed` for any overlapping open code-health ledger findings.
4. Return:
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Code-Health Findings** (`P0` | `P1` | `P2` | `P3`, each assigned to **one primary category** from `correctness`, `duplication`, `simplicity`, `maintainability`, with `component`, `rule` or `""`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **What's Healthy**: 2–3 concrete modules or practices that are clean, simple, and readable.
   - **Constraint**: do not invent findings when code is healthy; do not emit a pass/fail verdict (ratings are computed mechanically from findings).

## Step 3: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the `1–4` median ratings mechanically (`clarity score --mode audit --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete the temp file, and present the complete audit in chat:

1. **Header**: `Rating: <rating>/4 | Findings: <P0> P0, <P1> P1, <P2> P2, <P3> P3 | Method: fresh-subagent (<conversationId>) | Scope: <scope>` (or the degraded banner).
2. **Code-Health Ratings Table** (the 4 code-health categories from `clarity score`: `correctness`, `duplication`, `simplicity`, `maintainability`, each `1–4`, `4` = best; plus a one-line cross-reference if deterministic `forbid_imports` violations or `fragmentation_signals` were present for `dissect`).
3. **Prior Findings Check** *(if any overlapped)*
4. **Code-Health Findings** (grouped `P0` → `P1` → `P2` → `P3`, with assigned `C<n>` ledger IDs and clickable file links).
5. **Recommended Actions (Ordered Sequence)**: map **every** actionable finding (`P0` → `P1` → `P2`) into a numbered list with concise focus context:
   - `correctness` bugs → direct bug fix + regression test (followed by `clarity verify` and closing the ledger ID).
   - `duplication` → `/clarity extract`
   - `simplicity` → `/clarity simplify`
   - `maintainability` → `/clarity polish`
   - Deliberate trade-offs → `/clarity waive`
   - Never recommend `/clarity audit`, `/clarity dissect`, `/clarity review`, or `/clarity blueprint` as a remediation step. Skip commands that address zero issues. End with `/clarity audit <scope>` as the single final re-verification step if any changes were recommended.
6. **What's Healthy**: 2–3 bullets.
7. **Ledger line**: `Open ledger: X P0, Y P1, Z P2, W P3`.

## Step 4: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response (nothing follows them). Skip only when there are 0 actionable findings or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Focus area:** Which findings or themes should we prioritize? (Top 2–3 themes from the report + *"All actionable items in recommended order"*.)
2. **Scope:** *"All P0 + P1 items"*, *"Top 2–3 highest-leverage items only"*, or *"Everything including P2/waivers"*.
3. **Execution mode:**
   - **Run the selected sequence automatically step-by-step** (execute each command or bug fix in order, run `clarity verify`, and close resolved ledger items as you go)
   - **Keep the scoped Action Summary** to run manually one at a time, all at once, or in any order
   - **Run step 1 first** and pause before continuing

After receiving the user's answers, filter the **Recommended Actions** to their chosen focus, scope, and any off-limits areas, then execute step-by-step or output the scoped **Action Summary**.
