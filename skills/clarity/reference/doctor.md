# Clarity Doctor

Diagnose and repair broken or stale state in `.clarity/boundaries.json` and `.clarity/ledger.json`. Maintenance and diagnostics only—never refactor product code or auto-run `sync`/`audit` as a side effect.

*(To add new packages/modules or update component boundaries after reorganizing directories, use [sync.md](sync.md).)*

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
- **Unowned directories (`unowned_files`):** new modules/folders containing non-test source files not claimed by any component (hand off to `/clarity sync`).
- **Orphaned or stale open ledger findings (`orphaned_finding`, `stale_finding`):** open findings pointing at deleted files or files modified since the last evaluation.
- **Broken documentation references (`broken_doc_ref`):** broken local Markdown links or broken file-extension backtick paths in repo/package docs (hand off to `/clarity align`).

## Step 3: Offer targeted repairs (never mutate silently)

For each category found, propose the exact minimal repair and wait for user approval before modifying `.clarity/boundaries.json` or `.clarity/ledger.json`:
- Prune unused or dead waivers from `.clarity/boundaries.json`.
- Fix broken rule references or remove deleted component globs.
- Point new unowned modules or directory reorganizations to `/clarity sync`.
- Close orphaned ledger findings whose files were deleted (`clarity ledger update <ID> --status fixed --note "Target file removed"`), or re-verify stale open findings with `clarity audit`.
- Hand off broken documentation references to `/clarity align`.
