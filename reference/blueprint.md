# Clarity Blueprint

Design clean component ownership and seams **before** writing code. Returns a compact, confirmed **Seam Blueprint** and stops—never writes implementation code or edits `.clarity/`.

## Step 1: Load architectural context

1. Read `.clarity/boundaries.json` (components, `owns`, `must_not_know`, `forbid_imports`, named `rules`).
2. Read the existing modules/entrypoints adjacent to the requested feature so every placement decision is grounded in real code, not assumptions.

## Step 2: Clarify only material boundary ambiguities

If ownership, public API surface, or an architectural constraint is genuinely ambiguous from the repo and prompt, ask **at most one focused round of 2–3 questions** (concrete options, no generic questionnaires) and wait for answers. If the boundaries are already clear, skip straight to Step 3.

## Step 3: Write the Seam Blueprint

Keep it sharp and proportional to the task (5–10 bullets for a small feature; full structure below for multi-component work):

1. **Component Ownership (Positive & Negative):**
   - For each new piece of state, logic, or I/O, name the exact owning component and file/module path.
   - Explicitly state **negative ownership** (`must_not_know`) and cite every governing **named rule** from `.clarity/boundaries.json` (`rules`) that constrains this feature.
2. **Seam & Abstraction Decisions (Deletion Test Up Front):**
   - State where direct concrete calls suffice (default) vs. where a trait/interface/shared module is genuinely earned by multiple callers or a strict boundary today.
   - Name any existing shared primitive to reuse instead of re-implementing.
3. **Dependency & Data Flow:**
   - Exact direction of dependencies (confirming zero `forbid_imports` leaks and zero new component cycles).
   - Single authoritative writer for any mutated state or table.
4. **Behavior & Invariants:**
   - Key edge cases, error semantics, failure/shutdown paths, and the contract tests needed to lock them down.
5. **Non-Goals / Out of Scope:**
   - Neighboring code or legacy seams intentionally left untouched.

## Step 4: Confirm and stop

Present the Seam Blueprint for user confirmation or adjustment, then stop. Do not write implementation code until the user approves the seams.
