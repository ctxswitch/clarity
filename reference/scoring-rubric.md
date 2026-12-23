# Clarity Scoring & Severity Rubric

Use this rubric in `review` and `critique` so verdicts, severities, and pillar scores stay predictable, calibrated, and mechanically consistent across runs.

## 1. One Primary Category Per Finding (Canonical Tie-Breaker)

Assign every finding to **exactly one** primary category—never double-count a single issue across two pillars:

| Category | Owns these defects |
|---|---|
| `ownership` | Cross-component boundary leaks (`forbid_imports`, `must_not_know`, Named Rule breaches), split writers/state ownership across or within modules, cross-module split-invariant correctness bugs, misplaced domain logic, component cycles, over-exposed public API surface (`pub` items/modules with zero external callers). |
| `over-engineering` | Single-caller traits/interfaces/wrappers adding indirection, speculative generics/config flags/registries, excessive splitting / LOC-driven fragmentation (mutual sibling import cycles, single-type `impl` shattered across many files, micro-file re-export stubs), dead struct fields or unused result/wrapper types. |
| `duplication` | Copy-pasted business/validation/parsing/error-classification logic across 2+ paths or files, parallel constants/state machines, repeated local boilerplate (e.g., 3+ identical tx blocks). |
| `simplicity` | Unnecessary DB/network round-trips or O(N²) work on hot paths, silent error swallowing, single-module structural correctness bugs, boolean-flag or nested-`Option` state explosions, deep arrow-code nesting, inconsistent error/retry classification. |
| `maintainability` | Human comprehension friction: mixed unrelated concerns in one file, working-memory overload (>4 simultaneous mutable states/preconditions), opaque signatures (mystery tuples/booleans, dishonest/vague names, hidden side effects), narrative play-by-play comments or stale/false-truth comments claiming invariants the code does not enforce, missing factual constraint notes on non-obvious lock/race traps, buried happy path or dense over-compressed expressions, high cold-read hop count (>3 pass-through hops), poor incident error diagnosability. **Never score raw file line count alone when a file is cohesive and clear.** |

## 2. Calibrated Severity Definitions (`P0` / `P1` / `P2`)

- **`P0` — Boundary Break or Structural Correctness Risk:**
  - Unwaived deterministic `forbid_imports` violation, `must_not_know` breach, or Named Rule violation.
  - Wrong component mutating state owned by another component (cross-component split writer).
  - Layering cycle (`A -> B -> A`) that breaks intended architecture.
  - Structural flaw causing a real correctness, security, or data-integrity bug.
- **`P1` — Material Clarity, Complexity, or Human-Maintainability Drag:**
  - Genuine mixed-concern sprawl or a monolithic function with high cognitive load / buried happy path that significantly impedes human comprehension (never triggered by raw LOC alone on a cohesive file).
  - Split ownership *within* one component causing duplicated guards or latent bugs.
  - Clear over-engineering: unearned abstraction adding 2+ cross-file hops, excessive splitting / LOC-driven fragmentation breaking human reading flow (mutual sibling cycles, shattered single-type `impl`s, or over-sharded small modules that should be merged back together), or dead fields confusing callers.
  - Duplicated **validation, parsing, error-classification, or state-transition logic across 2+ entry paths or files** that can silently drift (even within one file).
  - Suboptimal data/control path causing wasted work (sequential N-query lookups where one JOIN fits, futile retries on static config, silent error swallowing).
  - Serious human-comprehension hazard: false-truth or contradictory comments claiming invariants, ownership rules, or safety guarantees the code does not actually enforce; undocumented non-obvious lock/race traps likely to cause bugs on future edits; dishonest names hiding mutation/I/O; or opaque errors making production failures undiagnosable.
- **`P2` — Local Cleanup or Readability Polish:**
  - Narrowing unused `pub` surface with zero external callers.
  - Mechanical local boilerplate (e.g., 2–3 identical short blocks inside one function) or single-line pass-through wrappers with low drift risk.
  - Localized naming, mystery-tuple/boolean cleanup, narrative play-by-play or refactor-diary comment clutter, or minor flattening.
  - **Anti-padding rule:** Only emit `P2`s clearly worth the diff; never invent `P2`s to avoid giving a `4/4`.

## 3. Mechanical Pillar Score & Verdict Formula

Never pick scores by gut feel. Compute each pillar's `0–4` score strictly from the findings assigned to that pillar (and verify with `<skill-dir>/scripts/clarity score --json <findings-file>`):

| Pillar Score | Exact Finding Criteria |
| :---: | --- |
| **4** | `0` `P0`, `0` `P1`, `0` `P2` findings in this category |
| **3** | `0` `P0`, `0` `P1`, `1+` `P2` findings |
| **2** | `0` `P0`, `1–2` `P1` findings (any number of `P2`s) |
| **1** | `1` `P0` finding **OR** `3+` `P1` findings |
| **0** | `2+` `P0` findings |

**Total:** Sum of the 5 pillars (`/20`).

**Verdict (strictly derived from findings; `P0` always overrides total score):**
- **`boundary-broken`**: `1+` `P0` findings (even if total score is high, e.g. `15/20`)
- **`needs-simplification`** *(or `needs-fixes` in `review`)*: `0` `P0` findings and `1+` `P1` findings
- **`clean`**: `0` `P0` findings and `0` `P1` findings (total `15–20/20`, every pillar `3–4`)
