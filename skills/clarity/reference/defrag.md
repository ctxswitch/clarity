# Clarity Defrag

Merge arbitrarily fragmented sibling files—circular sibling pairs (`a <-> b`), standalone micro-file re-export files, and single types or workflows shattered across many files—back into cohesive files that restore a linear top-to-bottom human reading flow while preserving exact external behavior.

*(Boundary fence: `defrag` owns **file-graph consolidation**—merging over-split sibling files and deleting standalone re-export files. To split mixed-concern modules or move misplaced code across boundaries, use [split.md](split.md); to remove inline pass-through re-exports or unnecessary wrappers inside a file, use [simplify.md](simplify.md).)*

## Step 1: Load anti-patterns, boundaries, open ledger, and baseline

1. Read [anti-patterns.md](anti-patterns.md) immediately before touching any code.
2. Read `.clarity/boundaries.json` (so merges never cross an intentional component boundary or `forbid_imports` rule).
3. Capture baseline fragmentation signals and check open `modularity` findings in scope as priority inputs:

```bash
<skill-dir>/scripts/clarity check <target> --graph --json
<skill-dir>/scripts/clarity ledger list --status open --json
```

## Step 2: Verify fragmentation is genuine (cohesion gate)

Read the files in the target directory and check who imports them externally. Look for concrete over-splitting defects:

- **Circular sibling splits:** Two or more files in the same directory importing each other (`a <-> b` or `a -> b -> c -> a`) because one cohesive feature or helper set was sliced across files.
- **Shattered single type or linear workflow:** One struct's inherent `impl` or one sequential pipeline split across 4+ sibling files with heavy `super::` reach-backs purely to stay under an arbitrary line count.
- **Standalone re-export files & tiny shards:** 1–20 line standalone pass-through re-export files or small directories of coupled 30–60 line files that read far more clearly as 1–2 cohesive files.

**Cohesion gate (early refusal):** Do **not** merge genuinely independent files that merely share a folder (e.g., one file per database table, one file per RPC service, independent UI primitives, or separate responsibilities that would create mixed-concern sprawl if combined). Only merge when the files share one cohesive concept/type and combining them makes top-to-bottom human reading *clearer*. If the current layout is already cohesive (for example, a 1,600+ LOC type cleanly grouped into 4–5 idiomatic `impl Type` files with zero cycles), make **zero edits**, skip Steps 3–5, and recommend asking the user to approve the `frag:*` signal as benign.

**No Detector Gaming (Hard Rule):** Never silence a `split_impls` (`inherent impl split across files`) or fragmentation signal by keeping the same files and mechanically rewriting idiomatic `&self` / `impl Type` methods into free functions taking `&Type` (e.g., `plan::run(&self)` instead of `self.plan()`) or inventing a pass-through wrapper struct (e.g., `RestClient`) solely to dodge the regex. A `defrag` pass MUST either **actually consolidate files** (reducing file count and improving locality of behavior) or **stop at the cohesion gate** and let the user approve the multi-file split as benign.

## Step 3: Plan the consolidated layout

Before editing, map the target structure:
- **Merge plan:** which sibling files collapse into which cohesive file(s), and which redundant `mod`/`pub(super)`/standalone re-export files will be deleted.
- **Boundary preservation:** confirm every merged file belongs to the same component in `.clarity/boundaries.json` and introduces zero `forbid_imports` violations or component cycles.
- **Public API stability:** update internal callers directly; keep published external entrypoints intact (or confirm with the user first if removing a publicly consumed module path).

## Step 4: Merge, update callers, and delete glue

1. Combine each over-split group into its consolidated file in clear top-to-bottom reading order, bringing co-located unit tests along.
2. Delete emptied files, standalone forwarding files, redundant re-exports, and `pub(super)` / `pub(crate)` visibility widenings that only existed to bridge the artificial split.
3. Update all caller imports across the repository in one pass.
4. Keep the pass purely structural: preserve exact external behavior, error semantics, lock order, and concurrency guarantees—do not mix in behavioral rewrites.

## Step 5: Verify and update ledger

Emit a brief progress note, then run:

```bash
<skill-dir>/scripts/clarity check --diff --graph --json
<skill-dir>/scripts/clarity verify
```

Confirm target `fragmentation_signals` (sibling cycles, split `impl`s, standalone re-export files) are cleared, zero new `violations` or cycles exist, and all verification commands pass. Close any resolved findings in `.clarity/ledger.json` via `clarity ledger update <ID> --status fixed --note "..."`.

Report concisely:
- **Files merged & stubs deleted** (clickable links to consolidated files)
- **Fragmentation cleared** (file count delta, sibling cycles/stubs removed)
- **Verification**: `clarity check` + `clarity verify` results

**Avoid:**
- Merging unrelated concerns into one catch-all file just to lower file count.
- **Gaming `split_impls` without consolidating files:** never convert `impl Type { fn f(&self) }` into free functions `mod::f(&Type)` or wrap `&self` in a new pass-through struct across the same files just to clear a fragmentation warning.
- Leaving dead re-export shims behind after updating all internal callers.
- Crossing component boundaries in `.clarity/boundaries.json`.
