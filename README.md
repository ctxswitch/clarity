# Clarity

An agent skill for enforcing component ownership boundaries, simplifying over-engineered or duplicated code, improving human maintainability, and tracking architectural findings across sessions.

Backed by a zero-dependency Node.js CLI (Rust, TypeScript/JavaScript, Go, Python), multi-harness lifecycle hooks, and a local interactive architecture viewer.

## Install

Install with the Agent Skills CLI:

```bash
npx skills add ctxswitch/clarity
```

Or clone directly into your skills directory (project-local or global):

```bash
# Project-local
git clone https://github.com/ctxswitch/clarity.git .agents/skills/clarity

# Global
git clone https://github.com/ctxswitch/clarity.git ~/.agents/skills/clarity
```

**Requirements:** Node.js 18+ (no external npm dependencies).

## How It Works

- **Explicit ownership boundaries:** `.clarity/boundaries.json` defines components, negative ownership (`must_not_know`), named architectural rules, machine-checked `forbid_imports`, verification commands, and waivers.
- **Persistent findings ledger:** `.clarity/ledger.json` tracks open, fixed, and waived findings across sessions with SHA-256 file fingerprints to flag stale entries automatically.
- **Independent reviews:** `review` and `critique` run in an isolated read-only subagent to evaluate changes objectively against your boundaries, diagnostic tests, and scoring rubric.
- **Behavior-preserving refactors:** Action commands verify deterministic boundary checks and your repository's test suite before closing findings.

## Commands

| Category | Command | Purpose |
|---|---|---|
| **Setup** | `init` | Discover repository structure, confirm boundaries, and initialize `.clarity/` |
| | `doctor` | Detect dead globs, unused waivers, unowned modules, and stale or orphaned ledger entries |
| | `hooks [status\|on\|off\|reset]` | Install and manage deterministic boundary hooks for agent harnesses and Git |
| **Design** | `shape [feature]` | Produce a no-code Seam Brief defining ownership and dependencies before coding |
| **Evaluate** | `review [diff]` | Run an isolated post-work seam review on branch and uncommitted changes |
| | `audit [<path> \| --all]` | Scan a repository or subsystem for boundary violations, cycles, unowned files, and fragmentation |
| | `critique <component \| path>` | Deep architectural and maintainability teardown of a single module with a sequenced action plan |
| | `visualize [<target> \| --all]` | Launch a local interactive viewer to explore components, files, and functional call paths |
| **Act** | `fix [IDs \| all]` | Resolve open findings in `.clarity/ledger.json` with behavior-preservation checks |
| | `decouple [target]` | Split mixed-concern modules and move misplaced code to its rightful owner |
| | `defrag [target]` | Consolidate over-split sibling files, sibling cycles, and re-export stubs into cohesive files |
| | `distill [target]` | Remove unnecessary abstractions, wrappers, and dead weight while preserving behavior |
| | `extract [target]` | Consolidate duplicated logic into a shared seam and migrate all callers |
| | `polish [target]` | Improve naming, signatures, control-flow clarity, comment accuracy, and error context |
| | `waive <ID> --reason "..."` | Record a narrow, user-confirmed exception in `.clarity/boundaries.json` |

## CLI

`scripts/clarity` runs locally with zero dependencies and supports **Rust**, **TypeScript/JavaScript**, **Go**, and **Python**:

```bash
./scripts/clarity context                         # Session summary
./scripts/clarity discover --json                 # Package, module, and doc discovery
./scripts/clarity check --all --graph --json      # Boundary rules, dependency graph, cycles, fragmentation
./scripts/clarity check --diff --neighbors --json # Diff checks with incoming/outgoing file callers
./scripts/clarity diff --out /tmp/diff.patch      # Combined branch and working-tree diff
./scripts/clarity doctor                          # Config, waiver, and ledger health
./scripts/clarity hooks status                    # Inspect and manage harness & Git hooks
./scripts/clarity visualize                       # Start local interactive architecture viewer
./scripts/clarity verify                          # Run configured verification commands
```

## Development

```bash
node --test scripts/tests/clarity.test.mjs
```

## License

[MIT](LICENSE)
