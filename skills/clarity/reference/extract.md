# Clarity Extract

Consolidate genuinely duplicated logic across 2+ callers into one clean, well-owned shared helper, migrate every caller, delete the dead copies, and verify exact behavior preservation.

*(Boundary fence: `extract` owns **deduplicating repeated logic** where no cross-component ownership leak exists. If two modules are both mutating state owned by a third component—a split writer or ownership violation—use [split.md](split.md) to restore single ownership. For single-file cleanup or deleting wrappers, use [simplify.md](simplify.md).)*

## Step 1: Load anti-patterns, boundaries, and open ledger

1. Read [anti-patterns.md](anti-patterns.md) immediately before planning or editing.
2. Read `.clarity/boundaries.json` (components, ownership, `forbid_imports`).
3. Capture baseline metrics and check open `duplication` findings in scope as priority candidates:

```bash
<skill-dir>/scripts/clarity check <target> --graph --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Verify extraction is actually justified (5 Gates)

Search the target area (and sibling modules) for all instances of the repeated logic, starting with `code_graph.leads.duplication.{similar_functions, redeclared_helpers}` from `clarity check --graph --json` alongside direct code inspection. A candidate MUST pass **all five gates**:

1. **Sufficient caller count:** At least **2 callers** when the duplicated logic is non-trivial and divergence causes bugs (e.g., 2+ files or 2 diverging parsing/validation/path-resolution paths); otherwise **3+ real callers today** (never extract for a hypothetical future caller).
2. **Same domain intent:** The copies enforce the *same concept/invariant*, not unrelated flows that merely look syntactically similar right now. (Extracting coincidental similarity couples independent axes and creates flag-bloated helpers.)
3. **Substantive invariant (anti-stdlib-wrapper):** The repeated logic must carry real behavior or an invariant worth owning—never extract 1-line stdlib predicates or thin struct-wiring wrappers that fail the Deletion Test. Over-correction guard: never force superficially similar callers behind a mode-flagged shared helper.
4. **Clear owner exists:** You can name the exact owning component/module—**never** dump domain logic into a generic `utils/`, `helpers/`, or `common/` grab-bag.
5. **No boundary violation:** Every caller is allowed to depend on the target owner under `.clarity/boundaries.json` (zero new `forbid_imports` leaks or component cycles).

**Early refusal path:** If no candidate passes all 5 gates, make **zero file edits**, skip Steps 3–5 (`clarity verify` is not needed), and report concisely which candidates were evaluated and which gate each failed.

## Step 3: Design the minimal shared helper

- Expose the smallest, clearest API serving today's real callers—no speculative config flags, unused trait hooks, or overly generic type parameters.
- Co-locate the extracted helper with its true owner—never divert it into a generic `utils/` grab-bag. Ask the user first only if a brand-new shared crate/module or cross-component boundary change is required.
- List every caller to migrate and every subtle site-specific guard/edge-case difference—preserve observable site-specific guards before delegating rather than silently flipping error contracts.

## Step 4: Extract, migrate, and delete

1. Implement the shared helper cleanly; add focused unit tests for pure logic (or verify existing integration-test coverage for I/O-bound helpers).
2. Migrate **every** identified caller in one cohesive pass (never leave half the callers on the old copy).
3. Delete all replaced copies and dead helpers immediately.
4. Do not mutate `.clarity/boundaries.json` as a side effect—if a new shared module or prefix needs registration, report it in one line and suggest `/clarity sync`.

## Step 5: Verify and update ledger

Emit a brief progress note, then run:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Confirm zero new boundary violations or cycles and all tests passing. Close any matching `duplication` findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- Extracted helper location & owner (clickable link)
- Callers migrated, dead copies deleted, and net non-test LOC delta
- Verification results (`clarity check` + `clarity verify`)
