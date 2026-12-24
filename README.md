# Clarity

**A stateful code health and structure toolkit for engineers and AI coding agents.**

[Website & Docs](https://ctxswitch.github.io/clarity/) · [Walkthrough: Clarity on Clarity](https://ctxswitch.github.io/clarity/example/) · [Agent Installation Guide](https://ctxswitch.github.io/clarity/install/)

Clarity helps teams define and enforce component boundaries, keep module structure cohesive, eliminate over-engineering and duplication, improve human readability, and track architectural debt across sessions. It ships as an Agent Skill with multi-harness boundary hooks and an interactive architecture viewer.

## Install

**Requirements:** Node.js 18+ and a supported coding agent (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, or Grok Build).

### Quick Interactive Install (Recommended)

From your project root:

```bash
npx @ctxswitch/clarity install
```

Follow the prompts to choose project or global scope, select your coding agents (auto-detected by default), and optionally enable boundary hooks. Reload your coding agent once finished.

### Non-Interactive Install

```bash
# Project install for specific providers (with boundary hooks)
npx @ctxswitch/clarity install -y --providers=antigravity,claude,codex --scope=project --hooks

# Global install across all detected providers
npx @ctxswitch/clarity install -y --providers=all --scope=global
```

### Updating

```bash
# Refresh all installed project and global copies without touching .clarity/
npx @ctxswitch/clarity@latest update
```

### Agent Skills CLI

```bash
npx skills add ctxswitch/clarity        # Project install
npx skills add ctxswitch/clarity -g     # Global install
```

### Team Setup via Git Submodule

Pin a shared team version inside your repository and link it into each agent's skill directory:

```bash
git submodule add https://github.com/ctxswitch/clarity.git vendor/clarity
node vendor/clarity/scripts/clarity link --source=vendor/clarity --providers=antigravity,claude,codex
```

## Quick Start

After installing and reloading your coding agent, initialize Clarity in your project (use `/clarity` in Antigravity, Claude Code, Cursor, Gemini CLI, and Copilot; `$clarity` in Codex):

```text
/clarity init                   # Discover your repo, confirm boundaries, and initialize tracking
/clarity audit                  # Scan code health: duplication, over-engineering, simplicity & maintainability
/clarity dissect                # Analyze structure: ownership boundaries, dependency cycles & module splits
/clarity visualize              # Explore components, files, and call paths in your browser
/clarity hooks on               # Enable automatic boundary checks on edits and end-of-turn
/clarity blueprint <feature>    # Agree on ownership and seams before writing code
/clarity review                 # Catch both code-health and structural regressions in your current diff
```

## What Clarity Does

Clarity evaluates and improves codebases across five structural pillars, combining deterministic static analysis with structured reviews:

1. **Ownership & Boundaries** — Establishes what each component owns and what it must stay blind to, enforces forbidden cross-layer imports and named architectural rules, and detects dependency cycles.
2. **Over-Engineering & Fragmentation** — Surfaces speculative abstractions, pass-through wrappers, circular sibling file splits, scattered type implementations, and re-export stubs so code stays direct and cohesive.
3. **Duplication** — Identifies duplicated business logic, validation, and control flow that risks silent drift and consolidates it into clean, well-owned shared seams.
4. **Algorithmic & Structural Simplicity** — Simplifies nested control flow, boolean-flag state explosions, unnecessary round-trips, and mixed-concern modules while preserving exact behavior.
5. **Human Maintainability** — Reviews for cognitive load, honest names and types, clear happy paths, accurate comments verified against code, and actionable error context.

### Stateful Across Sessions

Clarity tracks boundaries, named architectural rules, waivers, and open findings in `.clarity/` (managed for you by `init`, `doctor`, `review`, `dissect`, `fix`, and `waive`, and safe to commit with your repo). Evaluations run in an isolated read-only subagent, score findings deterministically across all five pillars (`/20`), flag stale findings automatically when files change, and output a prioritized, behavior-preserving sequence of remediation commands.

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
| **Setup** | `init` | Discover repository structure, confirm boundaries, and initialize tracking |
| | `doctor` | Detect dead paths, unused waivers, unowned modules, and stale or orphaned findings |
| | `hooks [status\|on\|off\|reset]` | Install and manage deterministic boundary hooks for agent harnesses and Git |
| **Design** | `blueprint [feature]` | Produce a no-code Seam Blueprint defining ownership, abstractions, and dependencies before coding |
| **Evaluate** | `review [diff]` | Isolated diff gate catching both code-health and structural regressions between changes |
| | `audit [target]` | Overall code-health scan: duplication, over-engineering, simplicity, maintainability, and config health |
| | `dissect [target]` | Structural & architectural teardown: ownership boundaries, seams, dependency cycles, and module splits |
| | `visualize [target]` | Launch the local interactive architecture and call-path viewer |
| **Act** | `fix [IDs \| all]` | Resolve open tracked findings with a behavior-preservation verification gate |
| | `decouple [target]` | Split mixed-concern modules and move misplaced code to its rightful owner |
| | `defrag [target]` | Consolidate over-split sibling files, sibling cycles, and micro-file stubs into cohesive files |
| | `simplify [target]` | Strip unnecessary abstractions, wrappers, and dead weight while preserving exact behavior |
| | `extract [target]` | Consolidate duplicated logic into one clean shared seam and migrate all callers |
| | `polish [target]` | Improve naming, types, happy-path readability, comment accuracy, and error diagnosability |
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
