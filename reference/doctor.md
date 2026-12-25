# Clarity Doctor

Check `.clarity/boundaries.json` and `.clarity/ledger.json` for configuration and state drift as the codebase evolves. Maintenance only—never refactor product code or auto-run `init`/`audit`/`dissect` as a side effect.

## Step 1: Run deterministic diagnostics

```bash
<skill-dir>/scripts/clarity doctor --json
```

If `healthy: true` (empty `issues`), report the clean summary in one line and stop.

## Step 2: Categorize and present issues

Group reported issues clearly:

- **Dead component globs (`dead_component_glob`):** a path glob in `.clarity/boundaries.json` matches 0 files (likely renamed or deleted directory).
- **Broken named rules (`invalid_rule`, `unknown_rule_component`):** a named rule is missing `name`/`statement` or references a component in `applies_to` that no longer exists.
- **Dead or unused waivers (`dead_waiver`, `unused_waiver`):** a waiver targets a deleted file or no longer suppresses any violation—safe candidate to prune so waivers never accumulate stale noise.
- **Unowned directories (`unowned_files`):** new modules/folders containing non-test source files not claimed by any component (or missing from `ignore_paths`).
- **Orphaned or stale open ledger findings (`orphaned_finding`, `stale_finding`):** open findings pointing at deleted files or files modified since the last evaluation.

## Step 3: Offer targeted repairs (never mutate silently)

For each category found, propose the exact minimal repair and wait for user approval before modifying `.clarity/boundaries.json` or `.clarity/ledger.json`:
- Prune unused/dead waivers from `.clarity/boundaries.json`.
- Update moved globs or add unowned modules via `clarity init`.
- Close orphaned ledger findings whose files were deleted (`clarity ledger update <ID> --status fixed --note "Target file removed"`), or re-verify stale open findings with `clarity review`, `clarity audit`, or `clarity dissect`.
