# Clarity Fix

Resolve confirmed open findings from `.clarity/ledger.json` with strict behavior preservation and mandatory verification.

## Step 1: Load targets and anti-patterns

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (for ownership rules, named rules, and `verify_commands`).
3. Fetch the requested findings (or all open findings if `all`):

```bash
<skill-dir>/scripts/clarity ledger list --status open --json
<skill-dir>/scripts/clarity ledger stale --json
```

If a target finding is marked `stale` (its files changed since the review), inspect the current code before assuming it still applies—if already resolved, mark it `fixed` with a note instead of making unnecessary edits.

If the user did not specify which findings to fix and multiple open findings exist, confirm scope (`P0` only, `P0 + P1`, or specific IDs) before editing.

## Step 2: Fix in priority order

Address findings strictly in order:
1. **`P0` (Ownership / Boundary leaks & invariant risks)** — fix the architectural seam first; never patch around a broken seam.
2. **`P1` (Over-engineering, duplication, suboptimal implementation, maintainability drag)**
3. **`P2` (Local simplifications)**

### Non-negotiable edit rules
- **Exact behavior preservation:** Do not silently alter public API contracts, serialization formats, error semantics, authorization checks, ordering, or concurrency guarantees. If fixing a seam legitimately requires a behavior or API change, stop and ask the user first.
- **No abstraction swapping:** Do not replace one unnecessary abstraction with a new wrapper/trait/helper. Prefer moving logic to its true owner, deleting dead indirection, or flattening control flow.
- **Keep diff tight:** Touch only what is required to resolve the targeted findings. Do not mix unrelated cleanup into the same pass.
- **Contract tests only:** Update or add tests only to cover real behavior/boundary invariants—never write tests asserting internal file layout or helper names.

## Step 3: Verify before closing any finding

Run both deterministic clarity checks and the repository's configured verification suite:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

- Every targeted `clarity check` violation must be resolved with zero new boundary regressions.
- Every command in `verify_commands` must pass cleanly. If `verify_commands` is empty, run the repository's standard build/lint/test commands directly and report what ran.
- **Never** mark a finding `fixed` if verification fails or was skipped.

## Step 4: Update `.clarity/ledger.json` and report

For each resolved finding:

```bash
<skill-dir>/scripts/clarity ledger update <ID> --status fixed --note "<concise summary of change>"
```

If any finding turned out to be an intentional trade-off after reading deeper context, leave it `open`, explain why, and offer `/clarity waive <ID> --reason "..."`.

Report concisely:
- Which finding IDs were fixed and what changed (with clickable file links)
- Verification results (`clarity check` + `clarity verify`)
- Remaining open ledger counts
