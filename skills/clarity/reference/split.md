# Clarity Split

Split mixed-concern modules along clear responsibility boundaries, move misplaced code and split writers back to their single owner, break component dependency cycles, and align flat directories to declared layers—while preserving exact external behavior.

*(Boundary fence: `split` owns **structural separation and ownership placement**. To merge over-split sibling files or sibling cycles, use [defrag.md](defrag.md); to consolidate duplicated logic with no ownership leak, use [extract.md](extract.md); to delete unnecessary wrappers or flatten control flow, use [simplify.md](simplify.md); to improve naming, signatures, or error context, use [polish.md](polish.md); to align comments and docs with code, use [align.md](align.md). Over-correction guard: never split a cohesive linear flow purely for line count or create circular sibling imports.)*

## Step 1: Load anti-patterns, boundaries, open ledger, and baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (component `owns`, `must_not_know`, `forbid_imports`, named `rules`).
3. Capture baseline metrics and check open `ownership` / `modularity` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target> --graph --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Identify real boundaries (anti-fragmentation gate)

Read the target files and their real callers/callees. Apply the **Owner Test** and **Change-Impact Trace**:

- **Cross-component leak, split writer, or cycle:** Identify the exact functions, types, or state writes living in the wrong component (follow who actually owns the state/invariant) and determine the single clean move or dependency inversion that restores one authoritative owner and breaks the cycle.
- **No boundary laundering (anti-pass-through rule):** Never "fix" a `forbid_imports` violation (`A` forbids `C`) by adding pass-through re-exports (`pub use C::Type` / `export { Type } from "C"`) in a middle component `B` just to silence the static check. Inspect what `A` actually needs from `C`:
  - **Shared pure data structs, DTOs, or filter enums trapped inside a storage/I/O component (`C`)** → move those pure types into the shared bottom types layer (e.g. `*-types` / `models`), leaving `C` to own *only* persistence/I/O mechanics.
  - **Query / side-effect calls** → move behind a genuine domain operation in `B` (never a 1-line pass-through stub).
  - **Intentional facade or pragmatic exception** → confirm with the user or waive explicitly rather than silently aliasing `C` through `B`.
- **Mixed-concern monolith:** Partition the file into genuinely distinct responsibilities with minimal cross-talk (e.g., transport/router vs. daemon lifecycle; pure graph projection vs. DOM rendering; coordination vs. background worker).
- **Flat-folder layer mismatch:** Group files belonging to distinct declared components into layer-aligned subdirectories so folder layout reflects the real architecture and replaces brittle per-file config globs.

**Anti-fragmentation & human reading-flow gate:** Do **not** split a genuinely cohesive, single-purpose file (such as a tight wire codec, static table, or linear workflow) purely for size convention. Only split when concerns are genuinely distinct and splitting makes the human top-to-bottom reading path *clearer*—never choppier. If the file or folder is cohesive as-is, make **zero edits**, skip Steps 3–5, and report why.

## Step 3: Plan placement and verify DAG direction

Before editing, map each moved or split unit:
- **Destination & owner:** exact file/submodule path (or target component for cross-component moves).
- **Dependency direction:** verify the resulting imports form a clean **DAG** (no cycle between parent and newly split children; zero `forbid_imports` or `must_not_know` violations).
- **API stability:** keep external/crate-level entrypoints stable (e.g., re-exporting from `mod.rs` when splitting internally) unless the finding specifically targets an internal leak. Confirm with the user first only if the move breaks a published external API or changes component definitions in `.clarity/boundaries.json`.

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
- **Modules split / code relocated** (clickable links to old & new locations)
- **Dependency & structure delta** (cycles/leaks cleared, before → after file layout)
- **Verification**: `clarity check` + `clarity verify` results

**Avoid:**
- Arbitrary line-count slicing that turns one clear file into 4 tangled helper files with mutual imports.
- Swapping a boundary leak for a speculative trait/factory abstraction or pass-through re-export aliasing (`boundary_reexports`) when moving the shared data types or function to their true owner is simpler.
- Leaving dead re-exports or unused imports in the original file.
