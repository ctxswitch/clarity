# Clarity Scoring & Severity Rubric

Use this rubric in `audit` (whether auditing a branch/PR diff, path, component, or full repo) so severities and `1–4` ratings stay predictable, calibrated, and mechanically consistent across runs.

Clarity reports a **`1–4` rating (`4` = best)** alongside exact `P0`–`P3` counts—**no pass/fail verdict**. Let the user decide whether the rating and findings are acceptable.

## 1. Seven Orthogonal Categories (One Primary Category Per Finding)

Assign every finding to **exactly one** primary category—never double-count a single issue across two categories:

| Domain | Category | Owns these defects | Typical action |
|---|---|---|---|
| **Structure** | `ownership` | Cross-component boundary leaks (`forbid_imports`, `must_not_know`, Named Rule breaches), split writers mutating the same state/table, misplaced domain logic, transport/handler bloat, fat entrypoints, over-exposed public API surface. | `/clarity split` (or `/clarity waive`) |
| **Structure** | `modularity` | Component dependency cycles (`A -> B -> A`), file/cross-directory import cycles (`import_cycles`), mixed-concern monoliths combining unrelated responsibilities, flat directories violating declared layers, or over-split/fragmented sibling files (mutual sibling import cycles, shattered single-type `impl`s, standalone re-export files). | `/clarity split` (split/align) or `/clarity defrag` (merge) |
| **Code Health** | `correctness` | Logic bugs, parser/edge-case defects, uncaught async rejections, silent error swallowing, race conditions, broken invariant enforcement, or drifted copies causing wrong behavior. | Direct bug fix + regression test (then verify & close ledger ID) |
| **Code Health** | `duplication` | Copy-pasted business, validation, parsing, path-resolution, or error-classification logic across 2+ paths or files that can silently drift; parallel constants or state machines. | `/clarity extract` |
| **Code Health** | `simplicity` | Single-caller traits/interfaces/wrappers adding indirection, inline pass-through re-exports, speculative generics/factories/flags, dead struct fields, unreferenced files or unused exports (zombie code), unnecessary DB/network round-trips or O(N²) work on hot paths, deep arrow-code nesting, unnecessary shared mutable state. | `/clarity simplify` |
| **Code Health** | `maintainability` | Code comprehension & incident diagnosability friction: working-memory overload (too many simultaneous mutable locals/preconditions), vague/dishonest names, opaque signatures (mystery booleans, positional tuples), buried happy paths or dense over-compressed expressions, bare errors lacking incident context. **Never score raw file line count alone when a file is cohesive and clear.** | `/clarity polish` |
| **Documentation** | `documentation` | Stale, narrative, or false-truth inline comments verified against code; drifted `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/**/*.md`, CLI/env-var tables, or broken doc file links (`doc_drift`) that mislead humans or poison future agent sessions. | `/clarity align` |

## 2. Calibrated Severity Definitions (`P0` – `P3`)

- **`P0` (rating value `1`) — Critical Boundary Break or Data-Integrity Risk:**
  - Unwaived deterministic `forbid_imports` violation, `must_not_know` breach, or Named Rule violation.
  - Wrong component mutating state owned by another component (cross-component split writer).
  - Layering cycle (`A -> B -> A`) breaking intended architecture.
  - Severe correctness, security, or data-integrity bug.
- **`P1` (rating value `2`) — Material Structural, Code-Health, or False-Truth Documentation Defect:**
  - Unwaived deterministic `component_cycle` violation (`dependency_graph.cycles`, including mixed-layer grouping cycles — never dismiss as a non-defect without a `.clarity/boundaries.json` waiver).
  - Confirmed functional bug, uncaught async error, silent error swallowing, or edge-case defect breaking real paths.
  - Genuine mixed-concern monolith combining unrelated responsibilities that impedes testing or comprehension (never triggered by raw LOC alone on a cohesive file).
  - Clear over-splitting / fragmentation or multi-file/cross-directory import cycles (`import_cycles` spanning ≥ 4 files or forcing awkward test mocks/layer workarounds) breaking one-way layering or human reading flow (mutual sibling cycles, cross-directory ping-pong, shattered single-type `impl`s, standalone re-export files).
  - Duplicated validation, parsing, error-classification, or state-transition logic across 2+ entry paths or files that can silently drift.
  - Unnecessary abstraction adding multi-file pass-through hops, dead unreferenced modules left behind after refactors, or suboptimal hot-path work (N+1 queries, futile retries).
  - Serious comprehension or context-poisoning hazard: dishonest names hiding mutation/I/O, opaque errors making production failures undiagnosable, false-truth comments claiming invariants the code does not enforce, or severely drifted `AGENTS.md`/`README.md`/architecture docs directing agents onto dead patterns.
- **`P2` (rating value `3`) — Minor Cleanup or Local Polish:**
  - Confirmed `cross_component` or `cross_directory` file import cycles (`import_cycles`) with smaller blast radius (2–3 files) — **severity floor: never downgrade real cross-directory import cycles to `P3`**.
  - Flat directory layout mismatching declared layers or narrowing unused `pub` surface / unused exports with zero external callers.
  - Inline pass-through re-exports, single-line forwarding helpers, minor control-flow flattening, or localized mechanical boilerplate.
  - Localized naming, mystery-boolean/tuple cleanup, narrative play-by-play or refactor-diary comment clutter, broken doc links (`doc_drift`), or minor edge-case hardening.
- **`P3` (rating value `4`) — Informational Note / Optional Observation:**
  - Low-urgency note, minor nit, or context worth flagging without requiring immediate change.
  - **Anti-padding rule:** Only emit findings clearly worth noting; never pad `P2`/`P3` items to avoid giving a `4/4`.

## 3. Mechanical `1–4` Monotonic Rating Formula

Never pick ratings by gut feel. Map each open finding in scope to its `1–4` value and compute the **worst-severity floor (`min`)** via `<skill-dir>/scripts/clarity score --json <findings-file>`:

| Severity | Rating Value | Meaning |
| :---: | :---: | --- |
| **`P0`** | **1** | Critical issue |
| **`P1`** | **2** | Material defect |
| **`P2`** | **3** | Minor cleanup |
| **`P3`** *(or 0 findings)* | **4** | Clean / informational only |

- **Per-category rating (`1–4`):** minimum mapped value of open findings in that category (`4` if zero findings or `P3`-only).
- **Overall rating (`1–4`):** minimum mapped value across all open findings in the evaluated scope (`4` if zero findings or `P3`-only).
- **Strictly monotonic:** minor `P2`/`P3` notes can never mask a `P0`, and fixing findings can never lower a rating.
- **Uniform scope:** `audit` rates all 7 categories whether scoped to a diff/PR, a module, or the full repository.
- **No verdicts:** Always display the `1–4` rating alongside exact severity counts (`P0`, `P1`, `P2`, `P3`) and let the user decide what to act on.
