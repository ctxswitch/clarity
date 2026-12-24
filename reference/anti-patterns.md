# Clarity Anti-Patterns & Diagnostic Tests

Load this before reviewing code (`review`, `dissect`, `audit`) and immediately before refactoring (`fix`, `decouple`, `defrag`, `simplify`, `extract`, `polish`). Focus on ownership, earned abstraction, duplication, algorithmic simplicity, and **human comprehension**—never chase arbitrary line counts or formatting trivia.

## The Five Diagnostic Tests

Run these concrete tests on every non-trivial module, type, or function in scope:

1. **The Owner Test (Positive & Negative Ownership)**
   *If this state, query, or decision moved to component B, would component A even need to know it exists?*
   Check both directions: A knowing too much about B's internals, and A carrying plumbing that only exists to serve B.
2. **The Deletion Test (Earned Abstraction)**
   *If you delete or inline this trait, interface, wrapper struct, or helper function, what actually breaks?*
   If there is only one caller/implementation and no real boundary, polymorphism, or test-double need, the abstraction has not earned its keep.
3. **The Change-Impact Trace (Coupling & Duplication)**
   *If one business rule changes, how many files or layers must change in lockstep?*
   Shotgun edits across 4+ files for a single concept indicate leaked ownership or duplicated logic.
4. **The Cold-Read Hop Count (Locality of Behavior)**
   *Starting from the entrypoint, how many files or wrapper functions must a human open to see what actually happens?*
   More than ~3 hops of pure pass-through plumbing before reaching real logic is a readability defect.
5. **The 2am Human Read Test (Human Maintainability)**
   *If a tired engineer who didn't write this opens it at 2am during an incident, can they grasp the happy path in 30 seconds, see why non-obvious guards exist, trace it without holding >4 mutable variables/preconditions in their head, and diagnose a failure from its error message?*

## Concrete Anti-Patterns to Flag

### 1. Ownership & Boundary Leaks (`ownership`)
- **Transport/handler bloat:** RPC/HTTP/CLI handlers containing domain rules, SQL, or orchestration loops instead of converting types and delegating to domain modules.
- **Fat entrypoints:** `main.rs`, `bin/*`, or `cmd/*` owning runtime loops, signal orchestration, or business setup instead of thin CLI/wiring.
- **Cross-domain leakage:** A core/pure domain module importing scheduling, transport, storage, UI, or peer-domain routing concepts listed in `must_not_know`.
- **Dumping-ground modules:** `utils`, `helpers`, `common`, or `misc` absorbing domain-specific logic that belongs in one clear owner.
- **Split writers:** Two unrelated modules mutating the same table, state machine, or invariant without a single authoritative owner.

### 2. Over-Engineering (`over-engineering`)
- **Speculative abstractions:** Traits/interfaces, factories, registries, or generic parameters built for a hypothetical second implementation that does not exist.
- **Pass-through ceremony:** Wrapper structs, service facades, or single-line forwarding methods that add a layer without enforcing an invariant, translating a boundary, or hiding complexity.
- **Config/flag bloat:** Knobs, feature flags, or strategy enums added "just in case" with only one real mode.
- **Premature fragmentation / excessive splitting:** Shattering a cohesive linear workflow or single type (`impl Foo` across 4+ files) into tiny sibling files purely for a line-count cap—creating mutual sibling import cycles (`a <-> b`), micro-file re-export stubs, or `super::` ping-pong that destroys locality of behavior for a human reader.

### 3. Unnecessary Duplication (`duplication`)
- **Copy-pasted control flow:** Repeated retry loops, pagination, auth checks, error mapping, or transaction boilerplate across sibling handlers/modules.
- **Parallel state machines / dual parsers:** Two components or entry paths independently deriving or validating the same schema/state.
- **Re-inventing existing primitives:** Hand-rolling parsing, shutdown, retry, or utility logic already provided by workspace crates/packages or stdlib.

### 4. Suboptimal Implementation (`simplicity`)
- **Unnecessary work:** N+1 queries, repeated allocations/clones in hot loops, or extra round-trips where a simpler single-pass or direct query is cleaner *and* faster.
- **Boolean flag explosions:** Functions taking 3+ booleans or structs carrying mutually exclusive `Option` fields instead of a single clear enum/tagged union.
- **Arrow code & hidden invariants:** Deep nesting (`if` inside `for` inside `match`) where early returns make the invariant obvious.
- **Unnecessary shared mutable state:** Locks, channels, or interior mutability where plain ownership or message passing is simpler and safer.

### 5. Human Maintainability (`maintainability`)
- **Working-memory overload:** Functions juggling >4 simultaneous mutable locals, flags, or implicit preconditions ("caller must have validated X first").
- **Opaque signatures & dishonest names:** Positional tuples (`(String, String, String)`), mystery booleans (`sync(true, false)`), generic names (`process`, `handle`, `data`), or `get_*`/`check_*` functions with hidden side effects.
- **Narrative, stale, and false-truth comments:** Play-by-play narration (`// Step 1: ...`, `// Now we ...`), refactor/change-history diary notes (`// Moved here to avoid ...`), obvious restatements of the next line, and—worst of all—**comments asserting invariants, ownership rules, or guarantees that the code does not actually enforce**. Both humans and agents fixate on comments as ground truth, so an unverified or stale claim actively causes bugs. Default to no comment and let clear names and types speak; keep comments strictly to 1–2 factual lines for genuine non-obvious constraints the code cannot express (external API quirks, subtle lock/race ordering).
- **Buried happy path & dense over-compression:** Dense chained closures, opaque macros, cryptic one-liners written to save lines, or heavy upfront plumbing hiding what a function actually does.
- **Poor incident diagnosability:** Bare errors losing entity/operation/cause context, or silent fallbacks with zero diagnostic signal.
- **Mixed-concern sprawl:** A single file accumulating genuinely unrelated responsibilities (judged by cohesion and human mental model, **never** by raw line count alone).

## Anti-Rationalization Rules

- **Never optimize for AI legibility at a human's expense.** Do not compress clear code into dense one-liners or chained expressions just to save lines, and do not slice a cohesive file into fragments for a line-count cap.
- **Never trust comments over code.** Verify every comment's claim against the actual implementation; treat stale, misleading, or unenforced invariant comments as defects to delete or correct, never as settled truth.
- **Do not invent findings when code is clean.** A genuine `clean` verdict is a success, not a failure to work hard.
- **Do not swap abstractions.** When fixing `over-engineering`, delete or inline the bad layer rather than replacing it with a slightly prettier wrapper.
- **Do not rationalize leaks as "pragmatic for now."** Record deferred leaks in `.clarity/ledger.json` or explicitly waive them—never pretend a leak isn't a leak.
- **Do not trade correctness for brevity.** Shorter code that drops an edge case, weakens error context, or alters concurrency semantics is a regression, not a simplification.
