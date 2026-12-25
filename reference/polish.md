# Clarity Polish

Improve **human comprehension, readability, and incident diagnosability** on a targeted module, file, or diff—while preserving exact external behavior.

*(Boundary fence: `polish` exclusively owns **human legibility & diagnosability**—naming, typed signatures, surfacing the happy path, un-compressing dense code, verifying/deleting stale & narrative comments, and enriching error context. Unlike `simplify` (which deletes unnecessary abstractions and flattens control-flow mechanics), `polish` is explicitly permitted to **add** lines when doing so lowers human cognitive load—while actively **removing** noisy narrative and false-truth comments. For removing wrappers or dead abstractions, use [simplify.md](simplify.md); for cross-component moves or mixed-concern splits, use [decouple.md](decouple.md); for merging over-split sibling files, use [defrag.md](defrag.md); for deduplicating logic across callers, use [extract.md](extract.md).)*

## Step 1: Load anti-patterns, boundaries, and open ledger

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (so readability improvements stay within component boundaries).
3. Check open `maintainability` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target | --diff> --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Run the 2am Human Read Pass

Read the target files top-to-bottom as an engineer encountering them for the first time during an incident. Look for concrete human comprehension friction:

- **Working-memory overload:** Functions juggling >4 simultaneous mutable locals, flags, or implicit preconditions—restructure into clear sequential phases or immutable values so a reader tracks one thing at a time.
- **Opaque signatures & dishonest/vague names:**
  - Replace positional tuples (`(String, String, String)`), mystery booleans (`sync(true, false)`), or untyped string literals with small named structs/enums so call sites read like plain English.
  - Rename vague or misleading identifiers (`process`, `handle`, `apply`, `data`, `state`, `tmp`, or `get_*`/`check_*` with hidden mutation) to honest domain names that make ownership and side effects obvious from the signature.
- **Buried happy path & dense over-compression:**
  - Surface the core happy path clearly instead of burying it beneath upfront plumbing or dense chained `.iter().filter_map().try_fold()` / opaque macro expressions.
  - Break cryptic expressions into 2–3 clearly named intermediate variables where a human can read them cleanly or set a breakpoint.
- **Comment accuracy & cleanup (sole owner of comment hygiene):**
  - Verify every existing comment (and user-facing help text) against the current code. **Delete** narrative play-by-play comments (`// Step 1: ...`, `// Now we ...`), refactor/history diary comments (`// Moved here to avoid ...`), obvious restatements of the next line, and any comment claiming an invariant, ownership rule, filename, or contract the code does not actually enforce.
  - Default to **no comment**—fix the name, type, or structure first. Only keep or add a 1–2 line plain factual comment when the code itself cannot express a genuine non-obvious constraint (an external API quirk, subtle lock acquisition order, or race-condition guard), verified directly against the code.
- **Incident failure diagnosability:**
  - Enrich bare errors that lose which entity, operation, or invariant failed (without breaking contracted public error variants/codes).

If the code already reads clearly for a human, **say so and stop**—never rewrite clean code to match personal taste.

## Step 3: Apply with exact behavior preservation

- Preserve all public contracts, error types/codes where contracted, ordering, concurrency invariants, and edge cases.
- Do not mix in speculative new abstractions, wrapper deletion (use [simplify.md](simplify.md)), cross-component moves (use [decouple.md](decouple.md)), over-split file merges (use [defrag.md](defrag.md)), or deduplication across callers (use [extract.md](extract.md)).

## Step 4: Verify and report

Emit a brief progress note, then run:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Close any resolved `maintainability` findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **Human readability & diagnosability improvements made** (clickable file links)
- **Verification**: `clarity check` + `clarity verify` results

**Avoid:**
- Adding narrative prose, play-by-play comments, or doc-comment walls that restate signatures or obvious code.
- Leaving unverified or stale comments behind as false truth.
- Breaking public wire/API signatures or error contracts silently.
- Compressing clear code into cryptic one-liners just to save lines.
