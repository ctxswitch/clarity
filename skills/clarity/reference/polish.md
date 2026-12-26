# Clarity Polish

Improve **code comprehension, readability, and incident diagnosability** on a targeted module, file, or diff—while preserving exact external behavior.

*(Boundary fence: `polish` exclusively owns **code legibility & diagnosability** (`maintainability` category)—honest names, typed signatures, reducing working-memory overload, surfacing the happy path, un-compressing dense code, and enriching error context. Unlike `simplify` (which deletes unnecessary abstractions and flattens control-flow mechanics), `polish` is explicitly permitted to **add** lines when doing so lowers human cognitive load. For comment cleanup and syncing `README.md`/`AGENTS.md`/`docs/` against code reality, use [align.md](align.md); for removing wrappers or dead abstractions, use [simplify.md](simplify.md); for cross-component moves or mixed-concern splits, use [split.md](split.md); for merging over-split sibling files, use [defrag.md](defrag.md); for deduplicating logic across callers, use [extract.md](extract.md).)*

## Step 1: Load anti-patterns, boundaries, and open ledger

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (so readability improvements stay within component boundaries).
3. Check open `maintainability` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target | --diff> --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Run the 2am Human Read Pass

Read the target files top-to-bottom as an engineer encountering them for the first time during an incident. Look for concrete code comprehension friction:

- **Working-memory overload:** Functions juggling >4 simultaneous mutable locals, flags, or implicit preconditions—restructure into clear sequential phases or immutable values so a reader tracks one thing at a time.
- **Opaque signatures & dishonest/vague names:**
  - Replace positional tuples (`(String, String, String)`), mystery booleans (`sync(true, false)`), or untyped string literals with small named structs/enums so call sites read like plain English.
  - Rename vague or misleading identifiers (`process`, `handle`, `apply`, `data`, `state`, `tmp`, or `get_*`/`check_*` with hidden mutation) to honest domain names that make ownership and side effects obvious from the signature.
- **Buried happy path & dense over-compression:**
  - Surface the core happy path clearly instead of burying it beneath upfront plumbing or dense chained `.iter().filter_map().try_fold()` / opaque macro expressions.
  - Break cryptic expressions into 2–3 clearly named intermediate variables where a human can read them cleanly or set a breakpoint.
- **Incident failure diagnosability:**
  - Enrich bare errors that lose which entity, operation, or invariant failed (without breaking contracted public error variants/codes).

If the code already reads clearly for a human, **say so and stop**—never rewrite clean code to match personal taste.

## Step 3: Apply with exact behavior preservation

- Preserve all public contracts, error types/codes where contracted, ordering, concurrency invariants, and edge cases.
- Do not mix in doc/comment-only passes (use [align.md](align.md)), wrapper deletion (use [simplify.md](simplify.md)), cross-component moves (use [split.md](split.md)), over-split file merges (use [defrag.md](defrag.md)), or deduplication across callers (use [extract.md](extract.md)).

## Step 4: Verify and report

Emit a brief progress note, then run:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Close any resolved `maintainability` findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **Code readability & diagnosability improvements made** (clickable file links)
- **Verification**: `clarity check` + `clarity verify` results

**Avoid:**
- Adding narrative prose or doc-comment walls instead of fixing names and types.
- Breaking public wire/API signatures or error contracts silently.
- Compressing clear code into cryptic one-liners just to save lines.
