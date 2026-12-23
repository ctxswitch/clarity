# Clarity

**A stateful code health and structure toolkit for engineers and AI coding agents.**

Clarity helps teams define and enforce component boundaries, keep module structure cohesive, eliminate over-engineering and duplication, improve human readability, and track architectural debt across sessions. It ships as an Agent Skill backed by a zero-dependency Node.js CLI, multi-harness lifecycle hooks, and an interactive local architecture viewer.

## Install

Install with the Agent Skills CLI:

```bash
npx skills add ctxswitch/clarity
```

Or clone directly into your skills directory:

```bash
# Project-local
git clone https://github.com/ctxswitch/clarity.git .agents/skills/clarity

# Global
git clone https://github.com/ctxswitch/clarity.git ~/.agents/skills/clarity
```

**Requirements:** Node.js 18+ (zero external npm dependencies).

## What Clarity Does

Clarity evaluates and improves codebases across five structural pillars, combining fast deterministic static analysis with structured agent reviews:

1. **Ownership & Boundaries** — Defines positive and negative component ownership (`owns`, `must_not_know`), named architectural rules, and machine-checked `forbid_imports`, while mapping dependency graphs and detecting layer cycles.
2. **Over-Engineering & Fragmentation** — Surfaces speculative abstractions, pass-through wrappers, circular sibling file splits, scattered type implementations, and re-export stubs so code stays direct and cohesive.
3. **Duplication** — Identifies duplicated business logic, validation, and control flow that risks silent drift and consolidates it into clean, well-owned shared seams.
4. **Algorithmic & Structural Simplicity** — Simplifies nested control flow, boolean-flag state explosions, unnecessary round-trips, and mixed-concern modules while preserving exact behavior.
5. **Human Maintainability** — Reviews for cognitive load, honest names and types, clear happy paths, accurate comments verified against code, and actionable error context.

### Stateful Across Sessions

Clarity stores all project state in two committed files under `.clarity/`:

- **`.clarity/boundaries.json`** — Single source of truth for component globs, ownership rules, named architectural doctrines, `forbid_imports`, verification commands, and narrow, reason-documented waivers.
- **`.clarity/ledger.json`** — Persistent ledger of open, fixed, and waived findings with SHA-256 file fingerprints that automatically flag stale findings when underlying files change.

Evaluations (`review` and `critique`) run in an isolated read-only subagent, score findings deterministically across all five pillars (`/20`), persist confirmed issues to `.clarity/ledger.json`, and produce a prioritized, behavior-preserving sequence of remediation commands.

### Interactive Architecture Viewer

`clarity visualize` launches a lightweight local loopback viewer (`http://127.0.0.1:4173/`) directly from the skill directory:

- Drill down from **Components → Files (with boundary dependencies) → File Symbols → Multi-hop Call Path Traces** (`1`–`3` hops).
- Filter by `P0` boundary violations, component/sibling cycles, fragmentation signals, and open ledger findings.
- Search across all components, files, and functions (`/` or `⌘K`), inspect on-demand source snippets, and click **Refresh** to re-scan live after edits.

### Deterministic Boundary Hooks

`clarity hooks` wires fast, deterministic `P0` boundary guards (`PostToolUse` / `AfterTool` on edit, `Stop` / `AfterAgent` on turn completion, and optional Git `pre-commit`) across:

- **Antigravity** (`.agents/hooks.json`)
- **Claude Code** (`.claude/settings.local.json`)
- **Codex** (`.codex/hooks.json`)
- **Cursor** (`.cursor/hooks.json`)
- **Gemini CLI** (`.gemini/settings.json`)
- **GitHub Copilot** (`.github/hooks/clarity.json`)
- **Grok Build** (`.grok/hooks/clarity.json`)
- **Git** (`.git/hooks/pre-commit`)

## Commands

| Category | Command | Purpose |
|---|---|---|
| **Setup** | `init` | Discover repository structure, confirm boundaries, and initialize `.clarity/` |
| | `doctor` | Detect dead globs, unused waivers, unowned modules, and stale or orphaned ledger entries |
| | `hooks [status\|on\|off\|reset]` | Install and manage deterministic boundary hooks for agent harnesses and Git |
| **Design** | `shape [feature]` | Produce a no-code Seam Brief defining ownership, abstractions, and dependencies before coding |
| **Evaluate** | `review [diff]` | Isolated post-work seam review on branch and uncommitted changes |
| | `audit [<path> \| --all]` | Codebase-wide scan for boundary drift, dependency cycles, unowned files, and fragmentation |
| | `critique <component \| path>` | Deep single-module architectural and maintainability teardown with a sequenced refactor plan |
| | `visualize [<target> \| --all]` | Launch the local interactive architecture and call-path viewer |
| **Act** | `fix [IDs \| all]` | Resolve open findings in `.clarity/ledger.json` with a behavior-preservation verification gate |
| | `decouple [target]` | Split mixed-concern modules and move misplaced code to its rightful owner |
| | `defrag [target]` | Consolidate over-split sibling files, sibling cycles, and micro-file stubs into cohesive files |
| | `distill [target]` | Strip unnecessary abstractions, wrappers, and dead weight while preserving exact behavior |
| | `extract [target]` | Consolidate duplicated logic into one clean shared seam and migrate all callers |
| | `polish [target]` | Improve naming, types, happy-path readability, comment accuracy, and error diagnosability |
| | `waive <ID> --reason "..."` | Record a scoped, user-confirmed exception in `.clarity/boundaries.json` |

## Example `.clarity/boundaries.json`

```json
{
  "schema": 1,
  "base_branch": "main",
  "verify_commands": ["cargo test --workspace"],
  "rules": [
    {
      "id": "thin-rpc-handlers",
      "name": "Thin RPC Handlers",
      "statement": "RPC handlers translate types and delegate to core; no business logic or SQL.",
      "applies_to": ["api"]
    }
  ],
  "components": [
    {
      "name": "api",
      "paths": ["src/api/**"],
      "owns": "HTTP/RPC transport handlers",
      "must_not_know": "Database queries or persistence internals",
      "forbid_imports": ["db"]
    },
    {
      "name": "core",
      "paths": ["src/core/**"],
      "owns": "Domain state transitions and business rules"
    },
    {
      "name": "db",
      "paths": ["src/db/**"],
      "owns": "SQL queries and persistence models"
    }
  ],
  "waivers": []
}
```

## CLI & Language Support

The bundled CLI (`scripts/clarity`) runs locally with zero dependencies and parses **Rust**, **TypeScript/JavaScript** (including `tsconfig.json` path aliases), **Go**, and **Python**:

```bash
./scripts/clarity context                         # Session and open-ledger summary
./scripts/clarity discover --json                 # Fast package, module, and doc discovery
./scripts/clarity check --all --graph --json      # Boundary rules, dependency graph, cycles, fragmentation
./scripts/clarity check --diff --neighbors --json # Diff checks with incoming/outgoing file callers
./scripts/clarity diff --out /tmp/diff.patch      # Combined branch and working-tree diff
./scripts/clarity doctor                          # Config, waiver, and ledger health
./scripts/clarity hooks status                    # Inspect and manage harness & Git hooks
./scripts/clarity visualize                       # Start local interactive architecture viewer
./scripts/clarity verify                          # Run configured verify_commands
```

## Development

```bash
node --test scripts/tests/clarity.test.mjs
```

## License

[MIT](LICENSE)
