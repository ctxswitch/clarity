# Clarity Critique

Perform a deep, principal-engineer architectural and human-maintainability teardown of **one existing component, module, or vertical slice**, persist confirmed findings to `.clarity/ledger.json`, and produce a concrete, behavior-preserving action sequence. Do not edit code during critique.

Use `critique` when an existing area feels murky, over-engineered, or hard to change. For recent branch changes use [review.md](review.md); for a repo-wide scan use [audit.md](audit.md).

## Step 1: Resolve one concrete target

Resolve the user's target to a specific component name from `.clarity/boundaries.json` or a concrete directory/module path (avoid whole-repo targets—route those to `audit`).

## Step 2: Gather deterministic metrics and prior state

Run:

```bash
<skill-dir>/scripts/clarity check <target> --graph --neighbors --json
<skill-dir>/scripts/clarity ledger list --status open --component <component> --json
```

(If `<target>` is a path not matching one component name, run `ledger list --status open --json` and filter overlapping paths.)

## Step 3: Run isolated fresh-context teardown

**Hard invariant:** Delegate the deep inspection to **one fresh read-only sub-agent** (`invoke_subagent`, TypeName `research`). Only run inline if no sub-agent tool is exposed, and prefix the report with `⚠️ DEGRADED: inline critique (no sub-agent tool exposed)`.

Instruct the sub-agent to:
1. **No-shell constraint:** Use **`read_file` ONLY—do NOT run `run_command`, `git`, `grep`, or any shell commands** (so it never blocks waiting on user shell approvals). Pass the exact target file list (from `by_component`) and caller/callee file paths (from `neighbors`: `imports` and `imported_by`) directly in the prompt.
2. Read `<skill-dir>/reference/anti-patterns.md`, `<skill-dir>/reference/scoring-rubric.md`, and `.clarity/boundaries.json` (if present) first.
3. Read the target module's files **end-to-end**, plus its immediate callers and callees (to verify real boundary usage and whether abstractions have multiple real callers).
4. Inspect the deterministic check JSON (`applicable_rules`, forbidden imports, `fragmentation_signals`, dependency edges, waivers) and any overlapping open ledger findings (reporting `fixed`, `still_open`, or `partially_fixed` for each).
5. Evaluate the module deeply across all five pillars using the **Five Diagnostic Tests** (checking for mixed-concern sprawl, excessive splitting / fragmentation, and narrative or false-truth comments verified against actual code), check compliance with every named rule in `applicable_rules`, and apply the canonical category tie-breaker and severity definitions in `scoring-rubric.md` (exactly one primary category per finding):
   - **Ownership & Seams (`ownership`)**
   - **Over-Engineering (`over-engineering`)**
   - **Duplication (`duplication`)**
   - **Optimal Simplicity (`simplicity`)**
   - **Human Maintainability (`maintainability`)**
6. Return:
   - **Verdict** & **Pillar Scores (0–4 each, /20 total)** derived strictly from the `scoring-rubric.md` formula, plus a blunt 2–3 sentence **Executive Diagnosis**.
   - **Prior Findings Check** (for any overlapping open ledger items).
   - **Findings** (`P0` / `P1` / `P2`, with single `category`, `component`, `rule` citing any violated named rule from `applicable_rules`, `files`, `title`, `why`, `fix`, `behavior_risk`).
   - **Recommended Actions**: ordered, behavior-preserving **action steps only** (boundary moves/splits first, then over-split merges, deletions/simplifications, extractions, and human-readability polish) using only `/clarity fix`, `/clarity decouple`, `/clarity defrag`, `/clarity distill`, `/clarity extract`, `/clarity polish`, or `/clarity waive` (never another discovery command like `audit`/`critique`/`review`).
   - **What Works Well**: 2–3 specific strengths to preserve during any refactor.

## Step 4: Score, persist, and deliver the full report

Validate the sub-agent's findings against `.clarity/boundaries.json` waivers, deterministic facts, and [scoring-rubric.md](scoring-rubric.md). Write validated findings to a temp JSON file, compute the canonical score and verdict mechanically (`clarity score --mode critique --json <temp-findings.json>`), persist via `clarity ledger add` / `clarity ledger update`, delete the temp file, and present the complete teardown in chat:

1. **Header**: `Verdict: <verdict> | Score: <total>/20 | Method: fresh-subagent (<conversationId>) | Target: <target>`
2. **Pillar Scores Table** (5 pillars from `clarity score`, `0–4` each, noting when `P0` overrides total score).
3. **Executive Diagnosis**: blunt 2–3 sentence architectural read + deterministic snapshot (file count, total non-test LOC, violations, external dependencies).
4. **Prior Findings Check** *(if any overlapped)*
5. **Findings** (grouped `P0` → `P1` → `P2`, with assigned `C<n>` ledger IDs and clickable links)
6. **Recommended Actions (Full Ordered Sequence)**: map **every** actionable finding (`P0` → `P1` → `P2`, boundary moves/splits first, then deletions/simplifications, then extractions, then human-readability polish) into a numbered command list with concise focus context and behavior-preservation notes.
   - **Rules for recommendations:** Only recommend commands from `/clarity fix`, `/clarity decouple`, `/clarity defrag`, `/clarity distill`, `/clarity extract`, `/clarity polish`, `/clarity waive` (never `/clarity audit`, `/clarity critique`, `/clarity review`, or `/clarity shape` as a remediation step). Skip commands that address zero issues. End with `/clarity critique <target>` as the single final re-verification step if any fixes were recommended.
7. **What Works Well**
8. **Ledger line**: `Open ledger: X P0, Y P1, Z P2`

## Step 5: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response. Skip only when `verdict` is `clean` with 0 actionable findings, or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Priority / Scope:** *"All P0 + P1 findings in recommended order"*, *"P0 boundary fixes only"*, *"Top 2–3 highest-leverage items"*, or specific `C<n>` IDs / themes from the report.
2. **Execution mode:** *"Execute the selected sequence automatically step-by-step"*, *"Keep the scoped Action Summary to run manually"*, or *"Run step 1 first and pause"*.
3. **Waivers / Off-limits** *(only if relevant)*: Are any findings intentional trade-offs to `/clarity waive` or files to leave untouched?

After receiving the user's answers, filter out any out-of-scope or off-limits items, then either execute the chosen sequence step-by-step (verifying and closing ledger IDs) or output the scoped **Action Summary** ready to run one at a time, all at once, or in any order.
