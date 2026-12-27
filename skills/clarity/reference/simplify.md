# Clarity Simplify

Remove excess mechanics, indirection, and structural/algorithmic complexity from a targeted module, file set, or diff—stripping over-engineering down to the simplest direct implementation while preserving exact external behavior.

*(Boundary fence: `simplify` owns **deleting unnecessary abstractions, dead code, and mechanical complexity**. For human readability—renaming vague identifiers, replacing mystery booleans/tuples with named types, breaking up dense expressions, and improving error context—use [polish.md](polish.md). For aligning stale/narrative comments and repo docs, use [align.md](align.md). For splitting mixed-concern files or moving misplaced code across boundaries, use [split.md](split.md); for merging over-split sibling files, use [defrag.md](defrag.md); for consolidating duplicated logic across callers, use [extract.md](extract.md). Over-correction guard: never inline across ownership boundaries or compress clear code into cryptic one-liners to shave lines.)*

## Step 1: Load anti-patterns, open ledger, and baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (so simplifications never accidentally merge across an intentional ownership boundary).
3. Record baseline metrics and check for open `simplicity` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target | --diff> --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

Note starting file counts, per-file `file_metrics` (`non_test_loc`), and overlapping open findings.

## Step 2: Hunt for deletion and simplification opportunities

Read the target files and their real callers (starting with `code_graph.leads.simplicity.{single_caller_wrappers, single_impl_traits}` and `dead_code_signals` from `clarity check --graph --json`—never guess whether an abstraction has a second caller; verify references in real code). Apply the **Deletion Test** and **Cold-Read Hop Count**:

- **Delete unnecessary abstractions:**
  - Single-implementation traits/interfaces with no genuine boundary or test-double requirement → inline concrete type.
  - Pass-through wrapper structs, service facades, inline pass-through re-exports, or one-line forwarding helpers → delete and call/import the real owner directly.
  - Speculative generics, factory functions, registries, or dead struct fields/enums/flags with one live mode → replace with direct code.
- **Flatten control flow & reduce wasted work:**
  - Deeply nested `if`/`match`/`for` blocks → early returns and flat guard clauses.
  - Mutually exclusive `Option` fields or redundant state flags → one clean enum/state representation.
  - Unnecessary N+1 queries, intermediate allocations/clones, multi-pass loops, or locks/channels where plain ownership suffices → simpler direct pass.
- **Inline pointless indirection:**
  - Inline tiny single-caller helper functions into their sole caller when they add a hop without hiding real complexity or enforcing a boundary. (For merging over-split sibling files, circular sibling pairs, or standalone re-export files across a directory, use [defrag.md](defrag.md).)
- **Delete dead weight:** unused parameters, dead branches, unreferenced modules/exports (using `dead_code_signals`, `neighbors`, and native compiler/linter checks as starting signals, verified against real callers/framework entrypoints), and obsolete compatibility shims.

If a target is already clean and direct, **say so and stop**—never churn working code just to look busy.

## Step 3: Plan and apply with strict behavior preservation

- **Caller updates are in scope:** Updating sibling callers to drop dead fields/parameters or import the real owner directly is expected; do not expand scope to refactor unrelated pre-existing debt in those callers.
- **Public API pause threshold:** Summarize planned cuts in 3–5 bullets and confirm before deleting **externally consumed or published public APIs** (cross-crate/package contracts or public endpoints). Internal items with zero external callers can be simplified directly.

Non-negotiable rules:
- **Net reduction bias (without over-compressing):** `simplify` removes layers, hops, and unnecessary mechanics—never swap one wrapper for a brand-new wrapper, and **never compress clear code into dense iterator/closure chains, opaque macros, or cryptic one-liners just to save lines**.
- **Exact behavior preservation:** Preserve every observable invariant, error path, ordering guarantee, and edge case.
- **Respect boundaries:** Never inline code across a `forbid_imports` / `must_not_know` boundary just to save lines.

## Step 4: Verify and report

Emit a brief progress note, then run both checks:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Confirm zero introduced `violations` or cycles and all verification commands passing. Close any open `simplicity` ledger findings resolved by this pass with `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **What was removed / simplified** (clickable file links)
- **Indirection & complexity removed** (abstractions, wrappers, dead paths, or hops eliminated)
- **Verification**: `clarity check` + `clarity verify` results
