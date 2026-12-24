# Clarity Review

Run an isolated post-work review **strictly between changes** (default: current branch + uncommitted diff), catching **both structural defects** (ownership boundaries, seams, cycles, fragmentation) **and code-health defects** (over-engineering, duplication, simplicity, human maintainability) introduced or worsened by the diff. Persist confirmed findings to `.clarity/ledger.json` and guide triage. Do not edit code during review.

For overall **code health** on existing code use [audit.md](audit.md). For **structural & architectural teardown** on existing code use [dissect.md](dissect.md).

## Step 1: Resolve scope

- **Default (no target or `diff`)**: all uncommitted changes plus commits on the current branch ahead of `base_branch` (from `.clarity/boundaries.json`, falling back to `main`).
- **Explicit target (`<path>...`)**: those specific changed files/directories (plus immediate caller/callee neighbors when verifying ownership).

## Step 2: Gather diff, neighbors, deterministic checks, and open ledger

Run these simple, unchained `clarity` commands directly in this context (one single binary prefix, zero `&&` / `|` chains or shell redirection):

```bash
# For diff scope:
<skill-dir>/scripts/clarity check --diff --graph --neighbors --json
# Or for explicit targets:
<skill-dir>/scripts/clarity check <path>... --graph --neighbors --json
```

Fetch open ledger findings and write the combined git diff to a temp file so the review sub-agent never touches the shell:

```bash
<skill-dir>/scripts/clarity ledger list --status open --json
<skill-dir>/scripts/clarity diff --out /tmp/clarity-review-diff.patch --json
```

Note any open findings whose files overlap the review scope (especially those flagged `stale` because their files changed since last check). Delete `/tmp/clarity-review-diff.patch` after the review completes.

## Step 3: Run isolated fresh-context review

**Hard invariant:** Delegate code inspection to **one fresh read-only sub-agent** (`invoke_subagent`, TypeName `research`). Do not run inline just because it feels faster; breaking author confirmation bias is the core mechanism of `clarity`.

Only run inline if no sub-agent tool is exposed, and prefix your report with:
`⚠️ DEGRADED: inline review (no sub-agent tool exposed)`

Give the sub-agent a crisp prompt containing:
1. **No-shell constraint:** Explicitly instruct the sub-agent to use **`read_file` ONLY—do NOT run `run_command`, `git`, `grep`, or any shell commands** (so it never blocks waiting on user shell approvals).
2. Paths to `<skill-dir>/reference/anti-patterns.md` and `<skill-dir>/reference/scoring-rubric.md` (read both first).
3. Path to `.clarity/boundaries.json` (if it exists; read component ownership, `must_not_know`, named `rules`, and active `waivers`).
4. Path to `/tmp/clarity-review-diff.patch` (or paste the diff inline if small), plus the exact list of changed/untracked files and their **`neighbors`** (`imports` and `imported_by` caller/callee file paths from `clarity check --neighbors`) so the sub-agent can inspect callers/callees directly via `read_file`.
5. **Diff Attribution Rule:** Score **only** defects introduced or worsened by this diff. List untouched pre-existing `--graph` cycles for context only—never penalize a PR for pre-existing debt on unchanged lines. For pre-existing boundary leaks: a pure mechanical rename touching an already-leaked file is pre-existing context; adding new logic that **extends** a leaked boundary is a `P0`.
6. The deterministic `clarity check --json` output (`violations`, `applicable_rules`, `fragmentation_signals`, `file_metrics`, cross-component touch map, cycles, active waivers).
7. Any overlapping open ledger findings (verify each against current code and report `fixed`, `still_open`, or `partially_fixed`).
8. Required return structure:
   - **Verdict** (`clean` | `needs-fixes` | `boundary-broken`) & **Pillar Scores (0–4 each, /20 total)** computed strictly via `scoring-rubric.md` (never by gut feel).
   - **Prior Findings Check**: status of each overlapping open ledger finding.
   - **Findings**: concrete, non-trivial issues introduced or worsened by this diff (including any false-truth/contradictory comments or narrative clutter verified against the code), each assigned to **one primary category** per `scoring-rubric.md` with `severity` (`P0`|`P1`|`P2`), `category`, `component`, `rule` (violated named rule `name`/`id` or `""`), `files`, `title`, `why`, `fix`, `behavior_risk`.
   - **What Works Well**: 1–3 concise callouts of clean seams or restraint worth keeping.
   - **Constraint**: omit style nitpicks, formatting, or waived issues; do not invent findings when the diff is genuinely clean.

## Step 4: Validate, score, persist, and deliver the report

Validate the sub-agent's findings against the deterministic output, active waivers, and [scoring-rubric.md](scoring-rubric.md) (drop clear false positives or waived items; never soften real `P0`/`P1` defects).

Write the validated findings JSON to a temp file and compute the canonical scores/verdict mechanically so numbers and findings can never contradict each other:

```bash
<skill-dir>/scripts/clarity score --mode review --json <temp-findings.json>
<skill-dir>/scripts/clarity ledger update <ID> --status fixed --note "Verified resolved in review"
<skill-dir>/scripts/clarity ledger add --json <temp-findings.json>
```

Delete `<temp-findings.json>` right after `ledger add` succeeds.

Deliver the full report in chat:
1. **Header**: `Verdict: <verdict> | Score: <total>/20 | Method: fresh-subagent (<conversationId>) | Scope: <scope>` (or the degraded banner).
2. **Pillar Scores Table** (5 pillars from `clarity score`, `0–4` each).
3. **Deterministic Check Summary**: boundary rule violations, fragmentation signals, cross-component touches, cycles.
4. **Prior Findings Check** *(if applicable)*: `ID`: `fixed` / `still_open` / `partially_fixed` with one-line evidence.
5. **Findings** (grouped `P0` → `P1` → `P2`, with ledger IDs and clickable file links).
6. **Recommended Actions (Ordered Sequence)**: map **every** actionable finding introduced/worsened by the diff (`P0` → `P1` → `P2`) into a numbered command list with concise focus context.
   - **Rules for recommendations:** Only recommend commands from `/clarity fix`, `/clarity decouple`, `/clarity defrag`, `/clarity simplify`, `/clarity extract`, `/clarity polish`, `/clarity waive` (never `/clarity audit`, `/clarity dissect`, `/clarity review`, or `/clarity blueprint` as a remediation step). Skip commands that address zero issues. End with `/clarity review` as the single final re-verification step if any fixes were recommended.
7. **What Works Well**: 1–3 bullets.
8. **Ledger line**: `Open ledger: X P0, Y P1, Z P2`.

## Step 5: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response. Skip only when `verdict` is `clean` with 0 actionable findings, or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Scope / Priority:** *"All P0 + P1 findings in order"*, *"P0 blockers only"*, specific `C<n>` IDs, or *"Defer to ledger for later"*.
2. **Execution mode:** *"Execute the selected sequence automatically step-by-step"*, *"Keep the scoped Action Summary to run manually"*, or *"Fix step 1 first and pause"*.
3. **Intentional trade-offs / Off-limits** *(only if relevant)*: Should any finding be waived in `.clarity/boundaries.json` or any file left untouched?

After receiving the user's answers, filter out any out-of-scope or off-limits items, then either execute the chosen sequence step-by-step (verifying and closing resolved ledger IDs) or output the scoped **Action Summary** ready to run manually.
