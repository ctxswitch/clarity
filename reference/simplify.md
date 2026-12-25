# Clarity Simplify

A ruthless simplification and deletion pass on a targeted module, file set, or recent diff. Strip over-engineering, unnecessary indirection, and cognitive drag down to the simplest optimal implementation—while preserving exact external behavior.

*(To split mixed-concern monoliths or move misplaced code across ownership boundaries, use [decouple.md](decouple.md); to merge over-split sibling files or circular sibling pairs back into cohesive files, use [defrag.md](defrag.md); to consolidate duplicated copies into a shared seam, use [extract.md](extract.md); to improve human naming, types, comment hygiene, and error context, use [polish.md](polish.md).)*

## Step 1: Load anti-patterns, open ledger, and baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (so simplifications never accidentally merge across an intentional ownership boundary).
3. Record baseline metrics and check for open ledger findings in scope (`over-engineering`, `simplicity`, `maintainability` findings from prior `review`, `dissect`, or `audit` runs serve as priority inputs):

```bash
<skill-dir>/scripts/clarity check <target | --diff> --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

Note starting file counts, per-file `file_metrics` (`non_test_loc`), and overlapping open findings.

## Step 2: Hunt for deletion and flattening opportunities

Read the target files and their real callers (never guess whether an abstraction has a second caller—search for references). Apply the **Five Diagnostic Tests**:

- **Delete unnecessary abstractions (Deletion Test):**
  - Single-implementation traits/interfaces with no genuine boundary or test-double requirement → inline concrete type.
  - Pass-through wrapper structs, facades, or one-line forwarding helpers → delete and call the real owner directly.
  - Speculative generics, factory functions, registries, or dead struct fields/enums/flags with one live mode → replace with direct code.
- **Flatten control flow & state:**
  - Deeply nested `if`/`match`/`for` blocks → early returns and flat guard clauses.
  - Boolean flag explosions or mutually exclusive `Option` fields → one clear enum/state type.
  - Redundant intermediate allocations, clones, or multi-pass loops → simpler direct pass where clearer *and* cleaner.
- **Restore locality of behavior (Cold-Read Hop Count):**
  - Inline tiny single-caller helper functions into their sole caller when they add a hop without enforcing a genuine boundary. (For merging over-split sibling files, circular sibling pairs, or shattered `impl` slices across a directory, use [defrag.md](defrag.md).)
- **Delete dead weight:** unused parameters, obsolete compatibility shims, dead branches, stale/narrative comments.

If a target is already clean and minimal, **say so and stop**—never churn working code just to look busy.

## Step 3: Plan and apply with strict behavior preservation

- **Caller updates are in scope:** Updating sibling callers to drop dead fields/parameters or adopt moved single-caller helpers is expected; do not expand scope to refactor unrelated pre-existing debt in those callers.
- **Public API pause threshold:** Summarize planned cuts in 3–5 bullets and confirm before deleting **externally consumed or published public APIs** (cross-crate/package contracts or public endpoints). Crate-internal `pub` items with zero external callers can be simplified directly.

Non-negotiable rules:
- **Net reduction bias (without over-compressing):** `simplify` should *remove* layers, hops, and unnecessary complexity—never replace one wrapper with a brand-new wrapper, **and never compress clear code into dense iterator/closure chains, opaque macros, or cryptic one-liners just to save lines**.
- **Verify constraint comments before touching them:** Keep brief factual comments that are verified against the code (non-obvious lock order, race guards, external API quirks); delete stale, narrative, or false-truth comments.
- **Exact behavior preservation:** Preserve every observable invariant, error path, ordering guarantee, and edge case.
- **Respect boundaries:** Never inline code across a `forbid_imports` / `must_not_know` seam just to save lines.

## Step 4: Verify and report

Emit a brief progress note, then run both checks:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Confirm zero introduced `violations` or cycles and all verification commands passing. Close any open ledger findings resolved by this pass with `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **What was removed / simplified** (clickable file links)
- **Net delta**: files/layers removed and before → after `non_test_loc`
- **Verification**: `clarity check` + `clarity verify` results
