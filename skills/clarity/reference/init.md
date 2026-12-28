# Clarity Init

`init` bootstraps `.clarity/boundaries.json` (the single source of truth for component ownership, named architectural rules, forbidden dependencies, verification commands, and waivers) and `.clarity/ledger.json` on day one.

If `.clarity/boundaries.json` already exists, recommend [sync.md](sync.md) (`/clarity sync`) to add new or moved modules without rebuilding from scratch—and only proceed with `init` if the user explicitly wants to regenerate the boundary map from scratch.

### What belongs in `.clarity/boundaries.json`
- User-confirmed component ownership (`owns`, `must_not_know`, `paths`), machine-checked `forbid_imports`, `module_prefixes`, `entrypoints`, named architectural `rules`, `verify_commands`, and user-confirmed `waivers`.

### What does not belong here
- Open findings or refactor TODOs (those live in `.clarity/ledger.json`), generic style/formatting rules (those live in linters/`AGENTS.md`), speculative future components that do not exist yet, or unconfirmed assumptions copied from agent-written comments.

## Step 1: Discover repository structure in one pass

Tell the user in one line that you are discovering packages and boundaries, then run the fast deterministic discovery command:

```bash
<skill-dir>/scripts/clarity discover --json
```

`clarity discover` (~200–500ms, honors `.gitignore`) returns **every** package manifest, **every** module directory (with file count, non-test LOC, and the first 3 doc-comment lines of `mod.rs`/`lib.rs`/`index.ts`/`__init__.py`), detected entrypoints, `tsconfig.json` path aliases, root architecture docs, and suggested verify commands.

Then read **only 1–2 high-level architecture docs** listed in `discover.docs` (e.g., `AGENTS.md` or `ARCHITECTURE.md`). **Do NOT sequentially open dozens of source files**—only spot-read an individual `mod.rs`/`index.ts` if `discover.modules` returned an empty `doc_header` and the directory name is ambiguous.

If rebuilding an existing `.clarity/boundaries.json` from scratch, never silently wipe confirmed rules or waivers without explicit user approval.

## Step 2: Draft complete coverage across ALL packages

Account for **every** package in `discover.packages` and **every** non-test source module in `discover.modules` (do not fixate only on the largest crate/app and skip smaller packages or tools). Either assign each module to a component or explicitly list non-product paths (e.g., build scripts, doc generators, test fixtures) in `ignore_paths`.

For each cohesive component or domain module, draft (**treat code, imports, and doc comments as a draft hypothesis, never as user approval**—prior agents may have written comments describing shortcuts in existing code rather than intended architecture):
- **`name`**: short identifier (e.g., `server-lifecycle`, `server-rpc`, `cache-csi`, `ui-design`)
- **`paths`**: directory/file globs owned by this component
- **`owns`**: 1–2 concise sentences describing what currently lives here (grounded in `doc_header` / code, marked for user confirmation)
- **`must_not_know`**: explicit negative ownership (domains, transport details, storage, or policies this component must never absorb)
- **`module_prefixes`** *(optional)*: external crate/package prefixes (`["cargo:proto", "proto::"]`, `["github.com/org/repo/internal/db"]`) or `tsconfig_aliases` (`["@/design/", "@/components/"]`) for dependency-graph & cycle checks. *Note:* Rust crate-local `crate::` / `super::` imports resolve automatically—never add `crate::` prefixes here.
- **`forbid_imports`** *(optional, machine-checked)*: prefer **other component names** (e.g., `["server-db", "ui-features"]`) over raw path substrings so both `use crate::db;` and `use crate::db::foo;` are caught cleanly; use explicit strings like `"cargo:server"` when forbidding an external crate dependency.
- **`entrypoints`** *(optional)*: thin binary/CLI entrypoints from `discover.entrypoints` (flagged for review if they absorb runtime loops instead of thin wiring)

Also draft repo-level defaults:
- `base_branch` (e.g., `"main"`)
- `preferences` *(optional)*: repo-level structural preferences (all default `false`), e.g. `{ "no_inline_tests": true }` to enforce keeping unit tests out of inline `#[cfg(test)] mod tests { ... }` / Zig `test "..." { ... }` blocks and in separate `*_test` files (`#[cfg(test)] #[path = "..._test.rs"] mod tests;`).
- `rules`: 2–6 short, sticky **named architectural rules** (`id`, `name`, `statement`, optional `applies_to` component names or `["*"]`). Named rules surface automatically in `clarity context` and `clarity check` (`applicable_rules`) and are cited directly in findings.
- `verify_commands`: cover **every** active language stack in `discover.packages` (Rust, UI/TS, Go, Python) using `discover.suggested_verify_commands` (preferring composite `Makefile` targets like `make ui-check` over redundant individual scripts when both exist).

## Step 3: Confirm boundaries and surface observed shortcuts

Show your proposed component table (covering every package) and named rules clearly. Explicitly call out any **observed cross-layer shortcuts or tensions** (e.g., layer-skipping imports, handler-to-DB edges, or comments that appear to rationalize existing shortcuts) and ask at most one concise round of 2–4 targeted questions so **the user** decides:
- Which observed cross-layer edges are **intentional** vs. **forbidden leaks to track and fix**
- Any ambiguous ownership lines between sibling modules
- Which `verify_commands` should run in `clarity verify`

Wait for explicit user confirmation before writing `.clarity/boundaries.json`.

## Step 4: Write `.clarity/boundaries.json` and initialize ledger

Write `.clarity/boundaries.json` (`schema: 1`, `base_branch`, `ignore_paths`, `verify_commands`, `rules`, `components`, `waivers`) and ensure `.clarity/ledger.json` exists:

```bash
<skill-dir>/scripts/clarity ledger init
```

## Step 5: Smoke-test and verify 100% coverage

Run:

```bash
<skill-dir>/scripts/clarity doctor --json
<skill-dir>/scripts/clarity check --all --graph --save-graph --json
```

**Coverage & rule-consistency gate:**
- Confirm `doctor` reports zero `dead_component_glob`, zero `unknown_rule_component`, and zero unexpected `unowned_files` (every non-test source directory is either owned by a component or intentionally in `ignore_paths`).
- Cross-check every user-confirmed named `rules[].statement` against `forbid_imports`: prose and machine rules must express the **same user-confirmed contract** (do not write stricter prose than `forbid_imports`, and **never** silently weaken a user-confirmed rule just because existing code currently violates it—existing violations are real backlog items, not config errors).

Summarize the components registered, named rules active, and baseline audit counts, and note that `.clarity/boundaries.json`, `.clarity/ledger.json`, and `.clarity/annotations.json` (once created during audits) are ready to commit (`.clarity/graph.json` and `.clarity/graph.js` are auto-gitignored in `.clarity/.gitignore`).
