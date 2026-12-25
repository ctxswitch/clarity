# Clarity

**A stateful code health and structure toolkit for engineers and AI coding agents.**

[Website & Docs](https://ctxswitch.github.io/clarity/) · [Walkthrough: Clarity on Clarity](https://ctxswitch.github.io/clarity/example/) · [Agent Installation Guide](https://ctxswitch.github.io/clarity/install/)

Clarity helps teams define and enforce component boundaries, catch correctness bugs, keep module structure cohesive, eliminate over-engineering and duplication, improve human readability, and track architectural debt across sessions. It ships as an Agent Skill with multi-harness boundary hooks and an interactive architecture viewer.

## Install

**Requirements:** Node.js 18+ and a supported coding agent (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, or Grok Build).

### Install (Recommended)

From your project root:

```bash
npx skills add ctxswitch/clarity        # Project install
npx skills add ctxswitch/clarity -g     # Global install
```

Follow the prompts to choose your coding agents (auto-detected by default). Reload your coding agent once finished.

### Updating

```bash
npx skills update
```

### Team Setup via Git Submodule

Pin a shared team version inside your repository and link it into each agent's skill directory:

```bash
git submodule add https://github.com/ctxswitch/clarity.git vendor/clarity
node vendor/clarity/skills/clarity/scripts/clarity link --source=vendor/clarity/skills/clarity --providers=antigravity,claude,codex
```

## Quick Start

After installing and reloading your coding agent, initialize Clarity in your project (use `/clarity` in Antigravity, Claude Code, Cursor, Gemini CLI, and Copilot; `$clarity` in Codex):

```text
/clarity init                   # Discover your repo, confirm boundaries, and initialize tracking
/clarity dissect                # Analyze structure: ownership boundaries, dependency cycles & module splits
/clarity audit                  # Scan code health: correctness bugs, duplication, simplicity & maintainability
/clarity visualize              # Explore components, files, and call paths in your browser
/clarity hooks on               # Enable automatic boundary checks on edits and end-of-turn
/clarity blueprint <feature>    # Agree on ownership and boundaries before writing code
/clarity review                 # Catch both structural and code-health regressions in your current diff
```

## What Clarity Evaluates

Clarity separates **structure** (`dissect`) from **code health** (`audit`), and checks both on branch changes (`review`), across six orthogonal categories:

**Structure (`dissect`, `review`):**
1. **Ownership & Boundaries (`ownership`)** — Enforces what each component owns and must stay blind to, forbidden cross-layer imports, named architectural rules, and single-writer state ownership.
2. **Modularity & Coupling (`modularity`)** — Surfaces component dependency cycles, mixed-concern monoliths, flat-folder layer mismatches, circular sibling splits, scattered type implementations, and standalone re-export files.

**Code Health (`audit`, `review`):**
3. **Correctness & Reliability (`correctness`)** — Flags logic and parser edge-case bugs, uncaught async rejections, silent error swallowing, and broken invariants.
4. **Duplication (`duplication`)** — Identifies copy-pasted validation, parsing, path resolution, and control flow drifting across two or more callers.
5. **Simplicity (`simplicity`)** — Removes speculative abstractions, single-caller wrappers, inline pass-through re-exports, dead weight, wasted hot-path work, and deeply nested control flow.
6. **Human Maintainability (`maintainability`)** — Reviews for cognitive load, honest names and typed signatures, clear happy paths, stale or false-truth comments verified against code, and actionable error context.

### Stateful Across Sessions

Clarity tracks boundaries, named architectural rules, waivers, and open findings (`P0`–`P3`) in `.clarity/` (managed for you by `init`, `sync`, `doctor`, `review`, `audit`, `dissect`, and `waive`, and safe to commit with your repo). Evaluations run in an isolated read-only subagent, compute a deterministic `1–4` median rating (`4` = best) alongside exact `P0`–`P3` counts (with no rigid pass/fail verdict—you decide what to address), flag stale findings automatically when files change, and output a prioritized action plan.

### Interactive Architecture Viewer

`/clarity visualize` starts a local browser viewer (`http://127.0.0.1:4173/`) to explore your codebase interactively:

- Drill down from **Components → Files (with boundary dependencies) → File Symbols → Multi-hop Call Path Traces** (`1`–`3` hops).
- Filter by `P0` boundary violations, component/sibling cycles, fragmentation signals, and open findings.
- Search across all components, files, and functions (`/` or `⌘K`), inspect source snippets on demand, and refresh live after edits.

### Multi-Harness Boundary Hooks

`/clarity hooks on` wires fast, deterministic `P0` boundary checks (on file edit, on turn completion, and optionally on Git `pre-commit`) across:

- **Antigravity** · **Claude Code** · **Codex** · **Cursor** · **Gemini CLI** · **GitHub Copilot** · **Grok Build** · **Git `pre-commit`**

## Commands

| Category | Command | Purpose |
|---|---|---|
| **Setup** | `init` | Day-1 setup: discover repository structure, confirm initial boundaries, and initialize tracking |
| | `sync` | Update component boundaries for new, renamed, or reorganized modules while preserving rules and waivers |
| | `doctor` | Diagnose and repair dead paths, broken rules, unused waivers, and stale or orphaned findings |
| | `hooks [status\|on\|off\|reset]` | Install and manage deterministic boundary hooks for agent harnesses and Git |
| **Design** | `blueprint [feature]` | Produce a no-code Architecture Blueprint defining ownership, abstractions, and dependencies before coding |
| **Evaluate** | `review [diff]` | Isolated diff check catching both structural and code-health regressions between changes |
| | `audit [target]` | Isolated code-health audit: correctness bugs, duplication, simplicity, and human maintainability |
| | `dissect [target]` | Isolated structural teardown: ownership boundaries, dependency cycles, layer alignment, and module splits |
| | `visualize [target]` | Launch the local interactive architecture and call-path viewer |
| **Act** | `split [target]` | Split mixed-concern modules, move misplaced code/split writers to their owner, break cycles, and align layers |
| | `defrag [target]` | Consolidate over-split sibling files, sibling cycles, and standalone re-export files into cohesive files |
| | `simplify [target]` | Delete unnecessary abstractions, wrappers, inline re-exports, dead weight, and tangled control flow |
| | `extract [target]` | Consolidate duplicated logic across 2+ callers into one shared helper and migrate all callers |
| | `polish [target]` | Improve naming, typed signatures, happy-path readability, comment accuracy, and error diagnosability |
| | `waive <ID> "<reason>"` | Record a scoped, user-confirmed exception |

## Supported Languages

Built-in static import, symbol, call-graph, and fragmentation analysis for:

- **Rust** (`.rs`, `Cargo.toml`, `#[cfg(test)]`-aware)
- **TypeScript & JavaScript** (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, including `tsconfig.json` path aliases)
- **Go** (`.go`)
- **Python** (`.py`)

## Development

```bash
node --test scripts/tests/clarity.test.mjs
```

## License

[MIT](LICENSE)
