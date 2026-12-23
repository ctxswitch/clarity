# Clarity

Stateful seam, ownership-boundary, and human-maintainability skill for AI coding agents.

`clarity` enforces component ownership, removes over-engineering and unnecessary duplication, detects arbitrary file fragmentation, reviews code for human maintainability (not arbitrary line counts), and tracks findings across sessions—backed by a zero-dependency Node.js CLI and a local interactive architecture viewer.

## Install

Install directly with the Agent Skills CLI:

```bash
npx skills add ctxswitch/clarity
```

Or clone directly into your agent's skills directory (project-local or global):

```bash
# Project-local
git clone https://github.com/ctxswitch/clarity.git .agents/skills/clarity

# Or global
git clone https://github.com/ctxswitch/clarity.git ~/.agents/skills/clarity
```

**Requirements:** Node.js 18+ (zero external npm dependencies).

## Core Principles

- **Ownership first.** Every piece of state, logic, and policy belongs to one clear owner.
- **Delete before abstracting.** Prefer removing layers, inlining single-caller indirection, and simplifying control flow over adding wrappers.
- **Human maintainability over arbitrary line caps.** Never chase raw LOC thresholds that incentivize over-splitting or cryptic one-liners. Treat narrative and unverified comments with skepticism.
- **Fresh eyes for judgment.** `review` and `critique` isolate inspection in a fresh read-only subagent with zero shell commands.
- **Two committed project files.** `.clarity/boundaries.json` defines ownership, named rules, and waivers; `.clarity/ledger.json` tracks findings (`C1`, `C2`, ...) with SHA-256 staleness fingerprints.

## Commands

| Category | Command | Purpose |
|---|---|---|
| **Setup** | `init` | Inspect repo + confirm boundaries → write `.clarity/boundaries.json` & `.clarity/ledger.json` |
| | `doctor` | Detect dead globs, unused waivers, unowned modules, and stale/orphaned ledger entries |
| | `hooks [status\|on\|off\|reset]` | Install/manage fast deterministic `P0` boundary hooks across all agent harnesses & Git |
| **Design** | `shape [feature]` | No-code Seam Brief before coding (ownership, placement, earned abstractions) |
| **Evaluate** | `review [diff]` | Post-work seam review on branch/uncommitted diff (isolated fresh subagent + ledger) |
| | `audit [<path> \| --all]` | Wide codebase scan: boundary drift, fragmentation signals, unowned files, dependency graph & cycles |
| | `critique <component \| path>` | Deep single-module architectural & maintainability teardown + sequenced refactor plan |
| | `visualize [<target> \| --all]` | Local loopback interactive viewer: drill down from components → files → functional call paths |
| **Act** | `fix [IDs \| all]` | Resolve confirmed open findings in `.clarity/ledger.json` with verification gate |
| | `decouple [target]` | Split mixed-concern modules and move misplaced code to its rightful owner |
| | `defrag [target]` | Merge over-split sibling files, sibling cycles, and re-export stubs back into cohesive files |
| | `distill [target]` | Ruthless simplification & deletion pass (strip over-engineering, preserve exact behavior) |
| | `extract [target]` | Consolidate duplicated logic into one clean shared seam and migrate all callers |
| | `polish [target]` | Human readability & incident diagnosability pass (naming, types, happy path, comment cleanup, errors) |
| | `waive <ID> --reason "..."` | Record a narrow, user-confirmed exception (`W1`, `W2`, ...) in `.clarity/boundaries.json` |

## Deterministic CLI

The bundled CLI (`scripts/clarity`) runs offline with zero dependencies and supports **Rust**, **TypeScript/JavaScript** (including `tsconfig.json` path aliases), **Go**, and **Python**:

```bash
./scripts/clarity context                         # Session summary
./scripts/clarity discover --json                 # Fast repo package/module/doc discovery
./scripts/clarity check --all --graph --json      # Boundary rules, cycles, fragmentation signals
./scripts/clarity check --diff --neighbors --json # Diff checks + incoming/outgoing file callers
./scripts/clarity diff --out /tmp/diff.patch      # Combined branch + working-tree diff
./scripts/clarity doctor                          # Config, waiver, and ledger health
./scripts/clarity hooks status                    # Inspect/manage harness & git boundary hooks
./scripts/clarity visualize                       # Start local interactive architecture viewer
./scripts/clarity verify                          # Run configured verify_commands
```

## Development

Run the test suite (Node built-in test runner):

```bash
node --test scripts/tests/clarity.test.mjs
```

## License

[MIT](LICENSE)
