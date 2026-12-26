# Clarity

**A stateful code health and structure toolkit for engineers and AI coding agents.**

[Website & Docs](https://ctxswitch.github.io/clarity/) · [Walkthrough: Clarity on Clarity](https://ctxswitch.github.io/clarity/walkthrough/) · [Agent Installation Guide](https://ctxswitch.github.io/clarity/install/) · [Certify (Test Suite Sibling)](https://github.com/ctxswitch/certify)

Clarity helps teams define and enforce component boundaries, catch correctness bugs, keep module structure cohesive, eliminate over-engineering and duplication, improve human readability, and track architectural debt across sessions. It ships as an Agent Skill with multi-harness boundary hooks and an interactive architecture viewer.

## Install

**Requirements:** Node.js 18+ and a supported coding agent (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, or Grok Build).

### Install (Recommended)

From your project root:

```bash
npx skills add ctxswitch/clarity        # Project install
npx skills add ctxswitch/clarity -g     # Global install
```

Follow the prompts to select your coding agents, then reload your agent once installation completes.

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

Once Clarity is installed and your coding agent is reloaded, map your component boundaries once and invoke focused commands as you build:

```text
/clarity init                   # Discover your repo, confirm boundaries, and initialize tracking
/clarity audit                  # Audit the repo, a component/path, or a PR/branch diff (audit diff)
/clarity visualize              # Explore components, files, and call paths in your browser
/clarity hooks on               # Enable automatic boundary checks on edits and end-of-turn
```

## What Clarity Evaluates

Clarity evaluates **branch/PR diffs** (`audit diff`), **arbitrary paths or components** (`audit <target>`), and **full repositories** (`audit`) across seven orthogonal categories:

**Structure:**
1. **Ownership & Boundaries (`ownership`)** — Enforces what each component owns and must stay blind to, forbidden cross-layer imports, named architectural rules, and single-writer state ownership.
2. **Modularity & Coupling (`modularity`)** — Surfaces component dependency cycles, mixed-concern monoliths, flat-folder layer mismatches, circular sibling splits, scattered type implementations, and standalone re-export files.

**Code Health:**
3. **Correctness & Reliability (`correctness`)** — Flags logic and parser edge-case bugs, uncaught async rejections, silent error swallowing, and broken invariants.
4. **Duplication (`duplication`)** — Identifies copy-pasted validation, parsing, path resolution, and control flow drifting across two or more callers.
5. **Simplicity (`simplicity`)** — Removes speculative abstractions, single-caller wrappers, inline pass-through re-exports, unreferenced zombie files and dead exports, wasted hot-path work, and deeply nested control flow.
6. **Human Maintainability (`maintainability`)** — Reviews for cognitive load, honest names and typed signatures, clear happy paths, and actionable error context.
7. **Documentation (`documentation`)** — Keeps inline comments, `README.md`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, and `docs/` aligned with live code—catching broken links, stale file paths, and comments that contradict behavior.

### Stateful Across Sessions

Clarity stores boundaries, architectural rules, waivers, and tracked findings in `.clarity/`, which is safe to commit alongside your code. Each evaluation runs in an isolated read-only subagent, reports a `1–4` median rating alongside exact `P0`–`P3` counts so you decide what to act on, flags stale findings when referenced files change, and outputs a prioritized action plan.

### Interactive Architecture Viewer

`/clarity visualize` starts a local browser viewer (`http://127.0.0.1:4173/`) to explore your codebase interactively:

- Drill down from **Components → Files (with boundary dependencies) → File Symbols → Multi-hop Call Path Traces** (`1`–`3` hops).
- Filter by `P0` boundary violations, component/sibling cycles, fragmentation signals, and open findings.
- Search across all components, files, and functions (`/` or `⌘K`), inspect source snippets on demand, and refresh live after edits.

### Multi-Harness Boundary Hooks & CI Gate

`/clarity hooks on` wires fast, deterministic `P0` boundary checks on file edits, on turn completion, and optionally on Git `pre-commit` across:

- **Antigravity** · **Claude Code** · **Codex** · **Cursor** · **Gemini CLI** · **GitHub Copilot** · **Grok Build** · **Git `pre-commit`**

You can enforce the same zero-dependency boundary check in CI (exits non-zero on any unwaived `P0` boundary violation):

```yaml
# .github/workflows/clarity.yml
- name: Check component boundaries
  run: node .agents/skills/clarity/scripts/clarity check --all
```

(If you pinned Clarity via a Git submodule, point at `vendor/clarity/skills/clarity/scripts/clarity`.)

## Commands

| Category | Command | Purpose |
|---|---|---|
| **Setup** | `init` | Day-1 setup: discover repository structure, confirm initial boundaries, and initialize tracking |
| | `sync` | Update component boundaries for new, renamed, or reorganized modules while preserving rules and waivers |
| | `doctor` | Diagnose and repair dead paths, broken rules, broken doc references, unused waivers, and stale or orphaned findings |
| | `hooks [status\|on\|off\|reset]` | Install and manage deterministic boundary hooks for agent harnesses and Git |
| **Evaluate** | `audit [diff\|target]` | Isolated audit of a branch/PR diff, component, path, or full repo across ownership, modularity, bugs, duplication, simplicity, maintainability, and documentation |
| | `visualize [target]` | Launch the local interactive architecture and call-path viewer |
| **Act** | `split [target]` | Split mixed-concern modules, move misplaced code/split writers to their owner, break cycles, and align layers |
| | `defrag [target]` | Consolidate over-split sibling files, sibling cycles, and standalone re-export files into cohesive files |
| | `simplify [target]` | Delete unnecessary abstractions, wrappers, inline re-exports, zombie files/dead exports, and tangled control flow |
| | `extract [target]` | Consolidate duplicated logic across 2+ callers into one shared helper and migrate all callers |
| | `polish [target]` | Improve naming, typed signatures, happy-path readability, and error diagnosability |
| | `align [target]` | Reconcile inline comments, READMEs, agent instructions (`AGENTS.md`, `CLAUDE.md`), and docs with live code |
| | `waive <ID> "<reason>"` | Record a scoped, user-confirmed exception |

## Supported Languages

Built-in static import, symbol, call-graph, and fragmentation analysis for 13 languages:

- **Rust** (`.rs`, `Cargo.toml`, `#[cfg(test)]`-aware)
- **TypeScript & JavaScript** (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `tsconfig.json` path aliases)
- **Go** (`.go`, `go.mod`)
- **Python** (`.py`, `pyproject.toml`)
- **Java** (`.java`, `pom.xml`, `build.gradle`)
- **Kotlin** (`.kt`, `.kts`, `build.gradle.kts`)
- **C#** (`.cs`, `*.csproj`)
- **C & C++** (`.c`, `.h`, `.cc`, `.cpp`, `.cxx`, `.hh`, `.hpp`, `.hxx`, `CMakeLists.txt`)
- **Ruby** (`.rb`, `Gemfile`)
- **PHP** (`.php`, `composer.json` PSR-4 autoloading)
- **Swift** (`.swift`, `Package.swift`)
- **Zig** (`.zig`, `build.zig`, inline `test` block aware)

## Development

```bash
node --test scripts/tests/clarity.test.mjs
```

## License

[MIT](LICENSE)
