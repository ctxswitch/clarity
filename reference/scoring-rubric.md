# Clarity Scoring & Severity Rubric

Use this rubric in `review`, `audit`, and `dissect` so severities and `1–4` ratings stay predictable, calibrated, and mechanically consistent across runs.

Clarity reports a **`1–4` rating (`4` = best)** alongside exact `P0`–`P3` counts—**no pass/fail verdict**. Let the user decide whether the rating and findings are acceptable.

## 1. Six Orthogonal Categories (One Primary Category Per Finding)

Assign every finding to **exactly one** primary category—never double-count a single issue across two categories:

| Domain | Category | Evaluated by | Owns these defects | Typical action |
|---|---|---|---|---|
| **Structure** | `ownership` | `dissect`, `review` | Cross-component boundary leaks (`forbid_imports`, `must_not_know`, Named Rule breaches), split writers mutating the same state/table, misplaced domain logic, transport/handler bloat, fat entrypoints, over-exposed public API surface. | `/clarity decouple` (or `/clarity waive`) |
| **Structure** | `modularity` | `dissect`, `review` | Component dependency cycles (`A -> B -> A`), mixed-concern monoliths combining unrelated responsibilities, flat directories violating declared layers, or over-split/fragmented sibling files (mutual sibling import cycles, shattered single-type `impl`s, standalone re-export files). | `/clarity decouple` (split/align) or `/clarity defrag` (merge) |
| **Code Health** | `correctness` | `audit`, `review` | Logic bugs, parser/edge-case defects, uncaught async rejections, silent error swallowing, race conditions, broken invariant enforcement, or drifted copies causing wrong behavior. | Direct bug fix + regression test (then verify & close ledger ID) |
| **Code Health** | `duplication` | `audit`, `review` | Copy-pasted business, validation, parsing, path-resolution, or error-classification logic across 2+ paths or files that can silently drift; parallel constants or state machines. | `/clarity extract` |
| **Code Health** | `simplicity` | `audit`, `review` | Single-caller traits/interfaces/wrappers adding indirection, inline pass-through re-exports, speculative generics/factories/flags, dead struct fields or branches, unnecessary DB/network round-trips or O(N²) work on hot paths, deep arrow-code nesting, unnecessary shared mutable state. | `/clarity simplify` |
| **Code Health** | `maintainability` | `audit`, `review` | Human comprehension & incident diagnosability friction: working-memory overload (>4 simultaneous mutable locals/preconditions), vague/dishonest names, opaque signatures (mystery booleans, positional tuples), buried happy paths or dense over-compressed expressions, stale/narrative/false-truth comments verified against code, bare errors lacking incident context. **Never score raw file line count alone when a file is cohesive and clear.** | `/clarity polish` |

## 2. Calibrated Severity Definitions (`P0` – `P3`)

- **`P0` (rating value `1`) — Critical Boundary Break or Data-Integrity Risk:**
  - Unwaived deterministic `forbid_imports` violation, `must_not_know` breach, or Named Rule violation.
  - Wrong component mutating state owned by another component (cross-component split writer).
  - Layering cycle (`A -> B -> A`) breaking intended architecture.
  - Severe correctness, security, or data-integrity bug.
- **`P1` (rating value `2`) — Material Structural, Correctness, or Maintainability Defect:**
  - Confirmed functional bug, uncaught async error, silent error swallowing, or edge-case defect breaking real paths.
  - Genuine mixed-concern monolith combining unrelated responsibilities that impedes testing or comprehension (never triggered by raw LOC alone on a cohesive file).
  - Clear over-splitting / fragmentation breaking human reading flow (mutual sibling cycles, shattered single-type `impl`s, standalone re-export files).
  - Duplicated validation, parsing, error-classification, or state-transition logic across 2+ entry paths or files that can silently drift.
  - Unnecessary abstraction adding 2+ cross-file hops or suboptimal hot-path work (N+1 queries, futile retries).
  - Serious human-comprehension hazard: false-truth or contradictory comments claiming invariants the code does not enforce; dishonest names hiding mutation/I/O; opaque errors making production failures undiagnosable.
- **`P2` (rating value `3`) — Minor Cleanup or Local Polish:**
  - Flat directory layout mismatching declared layers or narrowing unused `pub` surface with zero external callers.
  - Inline pass-through re-exports, single-line forwarding helpers, minor control-flow flattening, or localized mechanical boilerplate.
  - Localized naming, mystery-boolean/tuple cleanup, narrative play-by-play or refactor-diary comment clutter, or minor edge-case hardening.
- **`P3` (rating value `4`) — Informational Note / Optional Observation:**
  - Low-urgency note, minor nit, or context worth flagging without requiring immediate change.
  - **Anti-padding rule:** Only emit findings clearly worth noting; never pad `P2`/`P3` items to avoid giving a `4/4`.

## 3. Mechanical `1–4` Median Rating Formula

Never pick ratings by gut feel. Map each open finding in scope to its `1–4` value and take the **median** (verified via `<skill-dir>/scripts/clarity score --mode <review|audit|dissect> --json <findings-file>`):

| Severity | Rating Value | Meaning |
| :---: | :---: | --- |
| **`P0`** | **1** | Critical issue |
| **`P1`** | **2** | Material defect |
| **`P2`** | **3** | Minor cleanup |
| **`P3`** *(or 0 findings)* | **4** | Clean / informational only |

- **Per-category rating (`1–4`):** median of the mapped values of open findings in that category (`4` if zero findings).
- **Overall rating (`1–4`):** median of the mapped values across all open findings in the evaluated scope (`4` if zero findings).
- **Even-count tie-breaker:** round `.5` medians down conservatively (`Math.floor((a + b) / 2)`, so `[P0, P1]` rates `1/4`, `[P1, P2]` rates `2/4`, `[P2, P3]` rates `3/4`).
- **Scope isolation:**
  - `dissect` rates only the 2 structural categories (`ownership`, `modularity`).
  - `audit` rates only the 4 code-health categories (`correctness`, `duplication`, `simplicity`, `maintainability`).
  - `review` rates all 6 categories on defects introduced or worsened by the diff.
- **No verdicts:** Always display the `1–4` rating alongside exact severity counts (`P0`, `P1`, `P2`, `P3`) and let the user decide what to act on.
