# Clarity Align

Keep **code comments, repository documentation, and agent instruction files** aligned with actual code reality—so stale prose never misleads humans or poisons future coding-agent sessions.

*(Boundary fence: `align` exclusively owns **prose and comment truth** (`documentation` category)—inline code comments, docstrings, user-facing help text, `README.md`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, and `docs/**/*.md`. It edits comments and documentation **only** and must **never** alter executable code behavior. If verifying a comment or doc claim uncovers a real bug in code, log a `correctness` finding instead of changing behavior here. For renaming identifiers, improving signatures, or surfacing happy paths in code, use [polish.md](polish.md).)*

## Step 1: Load anti-patterns, boundaries, and deterministic doc-drift baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before editing.
2. Read `.clarity/boundaries.json` (source of truth for component layout and rules).
3. Run deterministic checks to capture broken doc links/paths and open `documentation` findings:

```bash
<skill-dir>/scripts/clarity check --all --graph --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

Inspect `doc_drift.broken_references` and `doc_drift.doc_files` alongside any explicitly targeted source or markdown files.

## Step 2: Verify comments and docs against actual code

Read the actual implementation first—**never trust a comment or doc claim over code**:

- **Inline code comments & docstrings:**
  - **Delete** narrative play-by-play narration (`// Step 1: ...`, `// Now we ...`), refactor/change-history diary notes (`// Moved here to avoid ...`), obvious restatements of the next line, and dead commented-out code.
  - **Fix or delete** false-truth or stale comments claiming invariants, filenames, ownership rules, or concurrency guarantees the code does not actually enforce.
  - Default to **no comment** when clear names and types already speak; keep comments strictly to 1–2 plain factual lines for genuine non-obvious constraints the code cannot express (external API quirks, subtle lock ordering, invariants).
- **Repository docs & agent instructions (`README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/**/*.md`):**
  - Repair or remove broken file/directory links and backticked paths (`doc_drift.broken_references`).
  - Sync component maps, directory trees, CLI subcommands, env-var/config tables, and architecture notes with current `.clarity/boundaries.json` and real code.
  - Remove contradictory or obsolete agent instructions that would cause future sessions to follow retired patterns or edit deleted paths.

If comments and docs are already accurate and lean, **say so and stop**—never pad docs with filler prose.

## Step 3: Apply prose-only edits and verify

- Keep the diff strictly limited to comments, docstrings, user-facing help strings, and documentation files—zero behavioral changes to executable code.
- Emit a brief progress note, then verify:

```bash
<skill-dir>/scripts/clarity check --all --graph --json
<skill-dir>/scripts/clarity doctor
<skill-dir>/scripts/clarity verify
```

Close any resolved `documentation` findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **Comments and documentation aligned** (clickable file links)
- **Broken doc references resolved** (`before → after`)
- **Any real code bugs surfaced** (logged separately as `correctness`, not silently edited)
- **Verification**: `clarity check`, `clarity doctor`, and `clarity verify` results.
