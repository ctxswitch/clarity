# Clarity Sync

Update `.clarity/boundaries.json` to reflect new, renamed, or reorganized packages and modules while preserving all existing confirmed architectural rules and waivers.

*(Boundary fence: `init` bootstraps `.clarity/` on day one; `sync` updates component boundaries as the codebase evolves; `doctor` diagnoses and repairs broken globs, invalid rules, unused waivers, and orphaned/stale ledger findings.)*

## Step 1: Load current boundaries and discover repository changes

If `.clarity/boundaries.json` does not exist yet, tell the user to run `/clarity init` first and stop.

Otherwise, emit a one-line progress note and run both deterministic scans:

```bash
<skill-dir>/scripts/clarity discover --json
<skill-dir>/scripts/clarity doctor --json
```

Read `.clarity/boundaries.json` and compare `discover.packages` / `discover.modules` / `discover.entrypoints` / `discover.suggested_verify_commands` against the existing components and globs.

## Step 2: Draft minimal boundary updates (never silently wipe confirmed rules)

Identify what changed since boundaries were last updated:
- **New unowned packages or modules (`unowned_files`):** draft new component entries (`name`, `paths`, `owns`, `must_not_know`, optional `module_prefixes`, `forbid_imports`, `entrypoints`) or add non-product folders to `ignore_paths`. Spot-read `mod.rs`/`index.ts` only if `discover.modules` returned an empty `doc_header` and the folder name is ambiguous.
- **Moved or renamed directories (`dead_component_glob` + matching new path):** update the component's `paths` globs (and `entrypoints` if moved) while keeping its confirmed `owns`, `must_not_know`, and `forbid_imports` intact.
- **Verification commands:** suggest adding any new stack's verify commands from `discover.suggested_verify_commands` if missing.
- **Preserve confirmed intent:** Never drop or weaken existing confirmed `rules`, `forbid_imports`, or active `waivers` without explicit user approval.

If every package and module is already accounted for with zero boundary drift, still refresh the incremental graph cache in Step 4 (`--save-graph`, which also auto-migrates legacy annotations into `.clarity/annotations.json` and updates `.clarity/.gitignore`), then report `Boundaries are already in sync with the repository.` and stop.

## Step 3: Confirm changes with the user

Present a concise diff-style summary of proposed additions, glob updates, and any newly observed cross-layer edges or ownership ambiguities. Ask at most 2–3 focused questions if ownership or forbidden imports for new modules are ambiguous.

Wait for explicit user confirmation before writing `.clarity/boundaries.json`.

## Step 4: Write updates and verify coverage

Apply the confirmed changes to `.clarity/boundaries.json`, then verify:

```bash
<skill-dir>/scripts/clarity doctor --json
<skill-dir>/scripts/clarity check --all --graph --save-graph --json
```

Confirm zero `dead_component_glob`, zero `unknown_rule_component`, and zero unexpected `unowned_files`, and summarize the updated components and baseline check counts.
