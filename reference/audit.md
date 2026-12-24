# Clarity Audit

Run an **overall code-health audit** across a repository, subsystem, or module—evaluating duplication, over-engineering, algorithmic simplicity, human maintainability, and `.clarity/` config/ledger hygiene. Do not edit code during the audit; document verified causes and map each one to concrete action commands.

Use `audit` to answer: *"Is this code clean, simple, DRY, and maintainable for a human?"*
For **structural and architectural integrity** (ownership boundaries, dependency graphs, cycles, mixed-concern splits, and over-fragmented files), use [dissect.md](dissect.md). For **changes** (catching both health and structure on a branch diff), use [review.md](review.md).

## Step 1: Resolve scope and run baseline scans

- Default to `--all` (whole repository) if no target is named, or scope to the requested directory/component(s).
- Run deterministic baseline checks, config/ledger health (`doctor`), and open ledger inspection:

```bash
# Whole repo:
<skill-dir>/scripts/clarity check --all --json
# Or scoped subsystem/components:
<skill-dir>/scripts/clarity check <target>... --json
```

```bash
<skill-dir>/scripts/clarity doctor --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

Read [anti-patterns.md](anti-patterns.md) and [scoring-rubric.md](scoring-rubric.md) to calibrate severity (`P0` / `P1` / `P2`).

## Step 2: Analyze code health

Emit a short one-line progress note summarizing the scan scope before sampling files. Sample real code across the scope—never report counts without verifying actual causes in code:

1. **Over-Engineering & Dead Weight (`over-engineering`)**
   - Single-caller traits/interfaces, pass-through wrappers, speculative factories/flags, dead struct fields, obsolete shims.
2. **Duplication (`duplication`)**
   - Copy-pasted validation, parsing, retry loops, error mapping, or parallel state machines across sibling modules that can drift out of sync.
3. **Algorithmic & Control-Flow Simplicity (`simplicity`)**
   - Unnecessary round-trips or hot-loop waste, boolean-flag/nested-`Option` state explosions, deep arrow-code nesting, silent error swallowing.
4. **Human Maintainability (`maintainability`)**
   - Working-memory overload (>4 mutable locals/preconditions), opaque signatures (positional tuples, mystery booleans, vague/dishonest names), buried happy paths or dense over-compressed chains, **narrative or false-truth comments verified against actual code**, and bare errors lacking incident context.
5. **Config & Ledger Hygiene (`doctor`)**
   - Stale or orphaned open findings, dead globs, or unused waivers.
6. **Structural Cross-Reference (brief only)**
   - If `clarity check` surfaced `P0` `forbid_imports` violations or `fragmentation_signals`, note their count in one line in the summary so nothing is hidden, and leave deep ownership/dependency/splitting analysis to `dissect`.

## Step 3: Deliver the Code Health Audit report + Recommended Actions

Present the complete audit report in chat **first**:

1. **Code Health Summary**: scope, files scanned, components covered, health patterns found (`P0`/`P1`/`P2`), config/ledger hygiene status (plus a one-line cross-reference if any `forbid_imports` violations exist).
2. **Code Health Findings (Prioritized by Leverage)**: every distinct recurring health defect across over-engineering, duplication, simplicity, and human maintainability—ordered by severity and leverage, with verified code causes and clickable file links.
3. **Config & Ledger Hygiene**: summary from `doctor` (dead globs, unused waivers, stale/orphaned open findings).
4. **What's Healthy**: 2–3 concrete modules or practices that are clean, simple, and readable.
5. **Recommended Actions (Full Ordered Sequence)**: map **every** actionable finding above (`P0` → `P1` → `P2`) into a numbered command list:
   - `1. [P?] /clarity <command> <target>` — specific context (files/defect to address)
   - ...
   - `N. /clarity audit <scope>` — final re-verification step (only if any fixes were recommended)

   **Rules for recommendations:**
   - **Only recommend commands from:** `/clarity simplify`, `/clarity extract`, `/clarity polish`, `/clarity fix`, `/clarity waive` (plus `/clarity init` or `/clarity doctor` only when `doctor` flagged config drift, and `/clarity decouple` / `/clarity defrag` only if a deterministic `P0` boundary violation was directly surfaced). Never recommend `/clarity audit`, `/clarity dissect`, `/clarity review`, or `/clarity blueprint` as a remediation step.
   - Order by severity first (`P0` → `P1` → `P2`), then leverage; skip commands that address zero issues.
   - Carry enough context on each line that the command knows exactly what to fix without re-discovering it.
   - End with `/clarity audit <scope>` as the single final re-verification step if any fixes were recommended.

## Step 4: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response (nothing follows them). Skip only when there are 0 actionable findings (confirm clean and stop) or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Focus area:** Which health themes/subsystems should we prioritize? (Top 2–3 themes from the report + *"All actionable items in recommended order"*.)
2. **Scope:** *"All P0 + P1 items"*, *"Top 2–3 highest-leverage items only"*, or *"Everything including P2/waivers"*.
3. **Execution mode:**
   - **Run the selected sequence automatically step-by-step** (persist to `.clarity/ledger.json`, execute each command in order, verify after each step)
   - **Persist to ledger & output the scoped Action Summary** to run manually one at a time, all at once, or in any order
   - **Run step 1 first** and pause before continuing

## Step 5: Execute or hand off

After receiving the user's answers, filter the **Recommended Actions** to their chosen focus, scope, and any off-limits areas:
- **Auto-run:** persist confirmed findings to `.clarity/ledger.json`, execute each step in order (verifying and closing resolved ledger items as you go), and finish with the closing `/clarity audit <scope>` summary.
- **Manual / plan-only:** persist confirmed findings if requested, print the scoped **Action Summary**, and note that the user can run the commands one at a time, all at once, or in any order.
