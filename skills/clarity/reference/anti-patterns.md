# Clarity Anti-Patterns & Diagnostic Tests

Load this before evaluating code (`audit`) and immediately before refactoring (`split`, `defrag`, `simplify`, `extract`, `polish`, `align`). Focus on ownership, modularity, correctness, duplication, simplicity, human comprehension, and documentation/comment truth—never chase arbitrary line counts or formatting trivia.

## Paired-Pole Guardrails (Anti-Oscillation)

Every Clarity judgment sits between two failure modes. Before applying any change, verify you are not swinging past the sweet spot into the opposite pole:

| Axis | Under-correction (neglect) | Over-correction (dogma) | Sweet-spot criterion |
|---|---|---|---|
| `split` ↔ `defrag` | Mixed-concern monoliths, cross-layer leaks, or split writers | Shattering one linear flow into circular siblings or micro-files for line count | Split only along one-way ownership/layer seams; merge circular siblings and forwarding stubs |
| `extract` ↔ `simplify` | Drifting copies of the same business/validation/parsing rule | Mode-flagged premature abstraction or single-caller wrappers | Extract only when 2+ callers share the same semantic contract without mode flags; delete 1-caller indirection |
| `polish` ↔ `align` | Opaque signatures, bare errors, or lying comments/docs | Gratuitous renaming churn or narration comments restating clear code | Change names/signatures only when they hide intent or cause errors; keep only comments explaining non-obvious *why* |
| `audit` calibration | Rubber-stamping real boundary leaks or bugs | Padding low-value nits or penalizing cohesive files for length | Rate confirmed defects on real engineering impact; a clean `4/4` is a valid outcome |

## The Five Diagnostic Tests

Run these concrete tests on every non-trivial module, type, or function in scope:

1. **The Owner Test (Positive & Negative Ownership)**
   *If this state, query, or decision moved to component B, would component A even need to know it exists?*
   Check both directions: A knowing too much about B's internals, and A carrying plumbing that only exists to serve B.
2. **The Deletion Test (Necessary Abstraction)**
   *If you delete or inline this trait, interface, wrapper struct, or helper function, what actually breaks?*
   If there is only one caller/implementation and no real boundary, polymorphism, or test-double need, the abstraction is unnecessary.
3. **The Change-Impact Trace (Coupling & Duplication)**
   *If one business rule changes, how many files or layers must change in lockstep?*
   Shotgun edits across multiple unrelated files for a single concept indicate leaked ownership or duplicated logic.
4. **The Cold-Read Hop Count (Locality of Behavior)**
   *Starting from the entrypoint, how many pass-through files or wrappers must a human open before reaching real logic?*
   Multi-hop forwarding layers with no invariant or abstraction value are indirection defects.
5. **The 2am Human Read Test (Human Maintainability)**
   *If a tired engineer who didn't write this opens it at 2am during an incident, can they follow the happy path quickly, see why non-obvious guards exist, hold the local state in their head, and diagnose a failure from its error message?*

## Concrete Anti-Patterns to Flag

### 1. Ownership & Boundaries (`ownership` — Structure)
- **Transport/handler bloat:** RPC/HTTP/CLI handlers containing domain rules, SQL, or orchestration loops instead of converting types and delegating to domain modules.
- **Fat entrypoints:** `main.rs`, `bin/*`, or `cmd/*` owning runtime loops, signal orchestration, or business setup instead of thin CLI/wiring.
- **Cross-domain leakage:** A core/pure domain module importing scheduling, transport, storage, UI, or peer-domain routing concepts listed in `must_not_know`.
- **Dumping-ground modules:** `utils`, `helpers`, `common`, or `misc` absorbing domain-specific logic that belongs in one clear owner.
- **Split writers:** Two unrelated modules mutating the same file, table, state machine, or invariant without going through a single authoritative owner.
- **Boundary-laundering re-exports (`boundary_reexports`):** Adding pass-through `pub use` / `export { ... } from` aliases in a middle component `B` to re-export symbols from a forbidden component `C` to downstream consumer `A` (e.g., `core` re-exporting `db` row structs so `rpc` stops importing `db` without actually moving ownership). That satisfies the static import check while leaving `A` coupled to `C` and adding alias noise to `B`. Fix the real seam: extract shared pure data structs/filter enums out of the storage/I/O layer into a shared bottom types layer (leaving storage to own queries/I/O only), or move behavior behind a real domain operation.

### 2. Modularity & Coupling (`modularity` — Structure)
- **Component dependency cycles:** Circular imports between declared components (`A -> B -> A`), including cycles caused by a mixed-layer component bundling both top-level dispatch/entrypoints and bottom-level shared utilities. Never wave these off as harmless "grouping artifacts" — split the mixed component or realign ownership so the component graph is a DAG (or record an explicit waiver).
- **File & cross-directory import cycles (`import_cycles`):** Mutual file-level imports across subdirectories, components, or non-barrel `mod.rs`/logic files (`A -> B -> ... -> A`, excluding pure module-tree declarations and parent-barrel re-exports). Break them by hoisting shared types/errors/traits to a lower module, inverting the dependency, or merging over-split siblings.
- **Mixed-concern sprawl:** A single file accumulating genuinely unrelated responsibilities (judged by cohesion and human mental model, **never** by raw line count alone).
- **Flat-folder layer mismatch:** Multiple declared architectural layers dumped flat in one folder, hiding layer boundaries and causing sibling coupling.
- **Premature fragmentation / excessive splitting (`frag:*`):** Shattering a cohesive linear workflow, interface/contract + its types, or single type into tiny or artificially sliced sibling files purely for an arbitrary LOC cap—creating mutual sibling import cycles (`a <-> b`), artificial continuation splits (`foo` + `foo_ext`/`foo_extra`/`foo_ops`/`foo_part*`), single-owner sibling shard clusters (one parent file exclusively owning 3+ private sibling shards), over-sharded small coupled directories (`≤ 600 LOC` split across 3+ coupled files), standalone re-export stubs, or component-wide shattered `impl`s that destroy top-to-bottom human reading flow.
- **Deep parent-climbing imports (`deep_relative_imports`):** Relative upward imports traversing **≥ 2 module levels** (`super::super::` in Rust, `../../` in TS/JS/C/C++/Ruby/Zig, `...` in Python). One level up (`super::`, `../`, `..`) is normal for immediate parent/sibling access; climbing 2+ levels breaks when files move, obscures true origins, and frequently signals shared logic left stranded in an ancestor module instead of a clean owner (prefer crate/package/alias-rooted imports and verify the target belongs in its own owner).
- **Inline test blocks *(opt-in via `preferences.no_inline_tests: true`)*:** When a repo opts into `no_inline_tests` in `.clarity/boundaries.json`, inline `#[cfg(test)] mod tests { ... }` / standalone `#[test]` blocks (Rust) or inline `test "..." { ... }` blocks (Zig) inside production files are flagged as `P1` modularity violations—move them into sibling `*_test` files (e.g. `#[cfg(test)] #[path = "foo_test.rs"] mod tests;`, which stays clean).

### 3. Correctness & Reliability (`correctness` — Code Health)
- **Logic & parser edge-case bugs:** Fragile matching causing false positives, parser/boundary bugs dropping real cases, ignored config/alias paths, or broken invariant guards.
- **Uncaught errors & silent swallowing:** Unhandled async rejections, empty `catch` blocks hiding real failures, or unchecked error returns.
- **Concurrency & ordering hazards:** Unprotected shared state races, lock-order inversions, or broken shutdown/cleanup paths.

### 4. Unnecessary Duplication (`duplication` — Code Health)
- **Copy-pasted control flow:** Repeated retry loops, pagination, auth checks, path resolution, error mapping, or transaction boilerplate across sibling handlers/modules.
- **Parallel state machines / dual parsers:** Two components or entry paths independently deriving or validating the same schema/state.
- **Re-inventing existing primitives:** Hand-rolling parsing, shutdown, retry, or utility logic already provided by workspace packages or stdlib.

### 5. Complexity & Over-Engineering (`simplicity` — Code Health)
- **Speculative abstractions:** Traits/interfaces, factories, registries, or generic parameters built for a hypothetical second implementation that does not exist.
- **Pass-through ceremony:** Wrapper structs, service facades, inline pass-through re-exports, or single-line forwarding methods that add a layer without enforcing an invariant or hiding complexity.
- **Config/flag bloat & dead code:** Unused knobs, feature flags, dead fields, unreferenced internal modules (verified via `neighbors` / native compiler or linter dead-code checks), or unreachable branches left behind after refactors.
- **Unnecessary work & tangled control flow:** N+1 queries, repeated allocations in hot loops, deep nesting where early returns simplify the flow, mutually exclusive optional fields instead of a clean tagged/state type, or locks/channels where plain ownership suffices.

### 6. Human Maintainability (`maintainability` — Code Health)
- **Working-memory overload:** Functions juggling too many simultaneous mutable locals, flags, or implicit preconditions ("caller must have validated X first").
- **Opaque signatures & dishonest names:** Positional multi-string tuples, mystery booleans (`sync(true, false)`), generic names (`process`, `handle`, `data`), or read-named functions with hidden side effects.
- **Buried happy path & dense over-compression:** Dense chained closures, opaque macros, cryptic one-liners written to save lines, or heavy upfront plumbing hiding what a function actually does.
- **Poor incident diagnosability:** Bare errors losing entity/operation/cause context, or silent fallbacks with zero diagnostic signal.

### 7. Documentation & Comment Truth (`documentation` — Documentation)
- **Narrative, stale, and false-truth comments:** Play-by-play narration (`// Step 1: ...`, `// Now we ...`), refactor/change-history diary notes (`// Moved here to avoid ...`), obvious restatements of the next line, and—worst of all—**comments asserting invariants, ownership rules, or guarantees that the code does not actually enforce**. Both humans and agents fixate on comments as ground truth, so an unverified or stale claim actively causes bugs.
- **Context-poisoning repo docs & agent instructions:** `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/**/*.md`, CLI/env-var tables, or architecture notes referencing deleted files (`doc_drift.broken_references`), retired commands, or patterns that contradict current code and `.clarity/boundaries.json`—causing future agent sessions to copy dead conventions.

## Anti-Rationalization Rules

- **Never optimize for AI legibility at a human's expense.** Do not compress clear code into dense one-liners or chained expressions just to save lines, and do not slice a cohesive file into fragments for a line-count cap.
- **Never trust comments over code.** Verify every comment's claim against the actual implementation; treat stale, misleading, or unenforced invariant comments as defects to delete or correct, never as settled truth.
- **Do not invent findings when code is clean.** A genuine `4/4` rating is a success, not a failure to work hard.
- **Never game detectors instead of fixing architecture.** Never silence `forbid_imports` with boundary-laundering re-exports (`pub use` / `export ... from` through a middle component), and never silence `split_impls` by keeping the same files and rewriting idiomatic `impl Type` (`&self`) methods into free functions taking `&Type` or adding a pass-through wrapper struct. Either genuinely consolidate/re-home ownership, or leave the idiomatic code untouched and surface the signal for explicit user approval/waiver.
- **Do not swap abstractions.** When fixing over-engineering, delete or inline the bad layer rather than replacing it with a slightly prettier wrapper.
- **Do not rationalize leaks as "pragmatic for now."** Record deferred leaks in `.clarity/ledger.json` or explicitly waive them—never pretend a leak isn't a leak.
- **Do not trade correctness for brevity.** Shorter code that drops an edge case, weakens error context, or alters concurrency semantics is a regression, not a simplification.
