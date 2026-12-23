# Clarity Audit

Run a wide structural and boundary audit across an existing repository, crate, or subsystem. Do not fix issues during the audit; document them and map each one to concrete action commands.

Use `audit` to establish a baseline or spot systemic drift across many files. For a deep architectural teardown of one cohesive module, use [critique.md](critique.md). For recent changes, use [review.md](review.md).

## Step 1: Resolve scope and run deterministic scans

- Default to `--all` (whole repository) if no target is named, or scope to the requested directory/component(s).
- If `.clarity/boundaries.json` does not exist, recommend running `clarity init` first so ownership rules and `forbid_imports` are defined; if the user wants a raw size/structure scan anyway, proceed and note that boundary rules were not active.

Run:

```bash
# Whole repo:
<skill-dir>/scripts/clarity check --all --graph --json
# Or scoped subsystem/components:
<skill-dir>/scripts/clarity check <target>... --graph --json
```

Also run `doctor` and check the open ledger so the audit surfaces config drift alongside code drift:

```bash
<skill-dir>/scripts/clarity doctor --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Analyze systemic patterns

Emit a short one-line progress note summarizing the deterministic scan totals before sampling files (e.g., *"Scanned 114 files across 11 components (17 violations, 0 cycles); spot-checking top hotspots..."*).

Inspect the JSON output and sample the worst-offending files directly (do not rely solely on counts—verify real causes in code):

1. **Boundary Integrity (`forbid_imports` & cycles)**
   - Group `forbid_imports` violations by `(source component -> forbidden target)` to expose systemic leaks rather than repeating identical lines.
   - Inspect every component cycle reported in `dependency_graph.cycles` (`A -> B -> A`) and identify the single edge most cleanly broken to restore a DAG.
2. **Fragmentation & Excessive Splitting (`fragmentation_signals`)**
   - Inspect directories surfaced in `fragmentation_signals` (sibling import cycles `a <-> b`, inherent `impl` blocks shattered across 3+ files, over-sharded small directories, or micro-file re-export stubs). Verify in code whether files were sliced arbitrarily (e.g., to dodge a line-count cap) and hurt human reading flow, and recommend `/clarity defrag` to merge them back into cohesive files.
3. **Mixed-Concern Hotspots & Fat Entrypoints**
   - Sample the largest or highest-fan-out files (`by_component` / `file_metrics`) to check whether they mix unrelated concerns, bury the happy path, or overload human working memory—never flag a file purely for line count if it is cohesive and readable.
   - Check declared `entrypoints` to verify they stay thin wiring rather than absorbing runtime loops.
4. **Ownership Coverage (`unowned_files`)**
   - Group unowned non-test files by directory to spot new modules or dumping-ground folders (`utils/`, `common/`) missing explicit ownership.
5. **Coupling & Fan-Out (`dependency_graph.edges`)**
   - Spot hub/god components imported by everyone or importing everything, and note unexpected cross-layer edges even when not yet listed in `forbid_imports`.
6. **Existing Ledger & Config Health (`doctor`)**
   - Note stale/orphaned open findings, dead globs, or unused waivers.

## Step 3: Deliver the full audit report + complete Recommended Actions

Present the complete audit report in chat **first**:

1. **Audit Summary**: scope, files scanned, components covered, counts (`P0` boundary violations, cycles, fragmentation signals, unowned files, waived violations, open ledger count).
2. **Component Dependency Map & Cycles**: concise table highlighting outbound edges, hub components, unexpected cross-layer edges, and any cycles.
3. **Systemic Patterns (Prioritized)**: every distinct recurring structural pattern found, ordered by leverage (`P0` boundary leaks & cycles first, then monolith/duplication hotspots, fat entrypoints, and low-urgency cohesive files), each with verified code causes and clickable links.
4. **Waiver & Config Hygiene**: summary from `doctor` plus any config refinements noticed.
5. **What's Healthy**: 2–3 concrete components or boundaries holding cleanly.
6. **Recommended Actions (Full Ordered Sequence)**: map **every** actionable finding above (P0 → P1 → P2) into a numbered command list:
   - `1. [P?] /clarity <command> <target>` — specific context (files/defect to address)
   - ...
   - `N. /clarity audit <scope>` — final re-verification step (only if any fixes were recommended)

   **Rules for recommendations:**
   - **Only recommend commands from:** `/clarity fix`, `/clarity decouple`, `/clarity defrag`, `/clarity distill`, `/clarity extract`, `/clarity polish`, `/clarity waive` (plus `/clarity init` or `/clarity doctor` only when `doctor` flagged config drift). Never recommend `/clarity audit`, `/clarity critique`, `/clarity review`, or `/clarity shape` as a remediation step.
   - Order by severity first (`P0` → `P1` → `P2`), then leverage; skip commands that address zero issues.
   - Carry enough context on each line that the command knows exactly what to fix without re-discovering it.
   - End with `/clarity audit <scope>` as the single final re-verification step if any fixes were recommended.

**Avoid:**
- Reporting counts without verifying real causes in code.
- Dropping lower-priority patterns from `Recommended Actions` when they are still worth tracking.
- Recommending another discovery pass (`critique` / `audit` / `review`) as a fix step.

## Step 4: Ask targeted triage questions (always last)

Write the entire report first; the questions are the **last** thing in the response (nothing follows them). Skip only when there are 0 actionable findings (confirm clean and stop) or on a non-interactive/delegated run (emit the literal line `Questions skipped: <reason>`).

Ask **2–3 concrete questions** (using the structured question tool when available, tied directly to the findings):
1. **Focus area:** Which findings/subsystems should we prioritize? (Top 2–3 themes from the report + *"All actionable items in recommended order"*.)
2. **Scope:** *"All P0 + P1 items"*, *"Top 2–3 highest-leverage items only"*, *"P0 / boundary fixes only"*, or *"Everything including P2/waivers"*.
3. **Execution mode:**
   - **Run the selected sequence automatically step-by-step** (persist to `.clarity/ledger.json`, execute each command in order, verify after each step)
   - **Persist to ledger & output the scoped Action Summary** to run manually one at a time, all at once, or in any order
   - **Run step 1 first** and pause before continuing

## Step 5: Execute or hand off

After receiving the user's answers, filter the **Recommended Actions** to their chosen focus, scope, and any off-limits areas:
- **Auto-run:** persist confirmed findings to `.clarity/ledger.json`, execute each step in order (verifying and closing resolved ledger items as you go), and finish with the closing `/clarity audit <scope>` summary.
- **Manual / plan-only:** persist confirmed findings if requested, print the scoped **Action Summary**, and note that the user can run the commands one at a time, all at once, or in any order.
