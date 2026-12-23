# Clarity Decouple

Decompose mixed-concern modules along real responsibility seams and relocate misplaced code to its rightful owner—breaking boundary leaks, cycles, and oversized monoliths while preserving exact external behavior.

## Step 1: Load anti-patterns, boundaries, open ledger, and baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (component `owns`, `must_not_know`, `forbid_imports`, named `rules`).
3. Capture baseline metrics and check open `ownership` / `maintainability` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target> --graph --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Identify real seams (anti-fragmentation gate)

Read the target files and their real callers/callees. Apply the **Owner Test** and **Change-Impact Trace**:

- **Cross-component leak or cycle:** Identify the exact functions, types, or state living in the wrong component (follow who actually calls/mutates them) and determine the single clean move or dependency inversion that restores the boundary and breaks the cycle.
- **Mixed-concern monolith:** Partition the file into genuinely distinct responsibilities with minimal cross-talk (e.g., transport/router vs. daemon lifecycle; core data structure vs. GC/relocation; coordination vs. background worker).

**Anti-fragmentation & human reading-flow gate:** Do **not** split a genuinely cohesive, single-purpose file (such as a tight wire codec, static table, or linear workflow) purely for size convention. Only split when concerns are genuinely distinct and splitting makes the human top-to-bottom reading path *clearer*—never choppier. If the file is cohesive as-is, say so and stop.

## Step 3: Plan placement and verify DAG direction

Before editing, map each moved/split unit:
- **Destination & owner:** exact file/submodule path (or target component for cross-component moves).
- **Dependency direction:** verify the resulting imports form a clean **DAG** (no cycle between parent and newly split children; zero `forbid_imports` or `must_not_know` violations).
- **API stability:** keep external/crate-level entrypoints stable (e.g., re-exporting from `mod.rs` when splitting internally) unless the finding specifically targets an internal leak. Confirm with the user first only if the move breaks a published external API or introduces a new component in `.clarity/boundaries.json`.

## Step 4: Move, rewire callers, and preserve behavior

1. Relocate each concern into its target module/component along with the unit tests covering its invariants.
2. Update all callers and narrow visibility (`pub(super)` / private) on internal helpers that no external caller needs.
3. Keep the pass purely structural: preserve exact behavior, error semantics, lock acquisition order, and concurrency guarantees—do not mix in speculative traits or unrelated rewrites.

## Step 5: Verify and update ledger

Emit a brief progress note, then run:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Confirm zero new `forbid_imports` violations or cycles, cleared target boundary/coupling issues, and all verification commands passing. Close any resolved findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **Seams decoupled / modules split** (clickable links to old & new locations)
- **Dependency & structure delta** (cycles/leaks cleared, before → after file layout)
- **Verification**: `clarity check` + `clarity verify` results

**Avoid:**
- Arbitrary line-count slicing that turns one clear file into 4 tangled helper files with mutual imports.
- Swapping a boundary leak for a speculative trait/factory abstraction when moving the function to its true owner is simpler.
- Leaving dead re-exports or unused imports in the original file.
