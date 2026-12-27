---
name: clarity
version: 0.1.26
description: >-
  Stateful architecture, code-health, and documentation-truth skill for new
  changes and existing codebases. Use when the user asks for a clarity audit,
  PR or diff audit, ownership/boundary check, interactive codebase
  visualization, splitting mixed modules, defragging/consolidating over-split
  files, code simplification or dead-code removal, duplicate helper extraction,
  code readability polish, aligning comments and docs with code, syncing updated
  boundaries, boundary health doctor, or to initialize and enforce component
  boundary rules.
---

`clarity` enforces clean component ownership, catches correctness bugs and zombie code, eliminates over-engineering and unnecessary duplication, optimizes code for human comprehension, keeps comments and repo documentation aligned with code reality, and tracks findings across sessions.

Core principles:
- **Ownership first.** Every piece of state, logic, and policy belongs to one clear owner. Never extend a leaked boundary out of convenience.
- **Delete before abstracting.** Prefer removing layers, dead files/exports, and single-caller indirection over adding new wrappers.
- **Preserve behavior.** Refactors must keep externally observable behavior, invariants, and error contracts intact, verified by tests. (Bug fixes for tracked `correctness` findings explicitly fix broken behavior and add a regression test.)
- **Keep prose honest.** Comments, `README.md`, `AGENTS.md`, and docs must match actual code so stale context never poisons future sessions.
- **Fresh eyes for judgment.** Never let the context that just wrote the code be its own auditor; isolate `audit` in a fresh read-only sub-agent.
- **Two files of project state.** `.clarity/boundaries.json` is the single source of truth for ownership rules, named architectural rules, and waivers; `.clarity/ledger.json` tracks open, fixed, and waived findings.

## Setup

Run `<skill-dir>/scripts/clarity context` once per session from the project root, where `<skill-dir>` is the directory containing this `SKILL.md`. It reports whether `.clarity/boundaries.json` exists, the component map, open findings count, and whether uncommitted/branch changes are present. Do not rerun it unless `.clarity/boundaries.json` was just created.

## Commands

| Category | Command | Purpose | Playbook |
|---|---|---|---|
| **Setup** | `init` | Day-1 setup: inspect repo + confirm initial boundaries → write `.clarity/boundaries.json` & `.clarity/ledger.json` | [reference/init.md](reference/init.md) |
| | `sync` | Update `.clarity/boundaries.json` for new, renamed, or reorganized modules while preserving rules & waivers | [reference/sync.md](reference/sync.md) |
| | `doctor` | Diagnose & repair dead globs, broken rules, unused waivers, broken doc links, and stale/orphaned ledger entries | [reference/doctor.md](reference/doctor.md) |
| | `hooks [status\|on\|off\|reset]` | Install/manage fast deterministic `P0` boundary hooks across all agent harnesses & Git | [reference/hooks.md](reference/hooks.md) |
| **Evaluate** | `audit [diff\|target]` | Isolated audit of a branch/PR diff, component, path, or full repo across structure, code health & documentation truth | [reference/audit.md](reference/audit.md) |
| | `visualize [target]` | Local interactive architecture viewer: drill down from components → files → functional call paths | [reference/visualize.md](reference/visualize.md) |
| **Act** | `split [target]` | Split mixed-concern modules, move misplaced code/split writers to their owner, break cycles & align layers | [reference/split.md](reference/split.md) |
| | `defrag [target]` | Merge over-split sibling files, sibling cycles, and standalone re-export files into cohesive files | [reference/defrag.md](reference/defrag.md) |
| | `simplify [target]` | Delete unnecessary abstractions, wrappers, inline re-exports, zombie files/exports & tangled control flow | [reference/simplify.md](reference/simplify.md) |
| | `extract [target]` | Consolidate duplicated logic across 2+ callers into one shared helper and migrate all callers | [reference/extract.md](reference/extract.md) |
| | `polish [target]` | Code comprehension & diagnosability pass: naming, typed signatures, working memory, happy path & errors | [reference/polish.md](reference/polish.md) |
| | `align [target]` | Align code comments, `README.md`, `AGENTS.md`, and docs with actual code reality (prose & comments only) | [reference/align.md](reference/align.md) |
| | `waive <ID> "<reason>"` | Record a narrow, user-confirmed exception in `.clarity/boundaries.json` | [reference/waive.md](reference/waive.md) |

## Routing

- **No argument:** inspect the `clarity context` output and recommend the single highest-value next action (`init` if no `.clarity/boundaries.json`, `audit diff` if branch/uncommitted changes exist, the matching command for the top open `P0`/`P1` ledger finding if open findings exist, or `audit` on an established repo with no open findings). Never auto-run a command without asking.
- **Explicit or implied command:** load its playbook from `reference/` and follow it strictly.
- **Missing `.clarity/boundaries.json`:** offer `init` first so ownership rules are explicit. For a quick one-off `audit`, proceed using inferred structure if the user prefers and note that deterministic boundary checks were skipped.

## Hard Invariants

1. **Single isolated whole-scope auditor (never sharded):** `audit` MUST delegate code inspection to **one** fresh read-only sub-agent covering the entire requested scope whenever a sub-agent tool is exposed—never shard, chunk, partition, sample, or defer parts of the scope across multiple isolated sub-agents, because isolation hides cross-component duplication, split writers, and architectural drift. Only fall back inline if no sub-agent tool exists, and prefix the report with `⚠️ DEGRADED: inline audit (no sub-agent tool exposed)`.
2. **Evidence before edits:** `split`, `defrag`, `simplify`, `extract`, `polish`, and `align` MUST read [reference/anti-patterns.md](reference/anti-patterns.md) immediately before editing and MUST run both `clarity check` and `clarity verify` before declaring success or marking findings `fixed`. (Early refusal in `extract`, `split`, or `defrag` Step 2 makes zero edits and skips `clarity verify`.)
3. **Never repair drift as a side effect:** Do not edit `.clarity/boundaries.json` or product code as a side effect of another command; report config drift in one line and let the user invoke `sync` or `doctor`.
4. **No silent waivers or structural dismissals:** Never add a waiver to `.clarity/boundaries.json` OR persist an `import_cycle:*`, `component_cycle`, or `frag:*` dismissal without explicit user confirmation and a concrete reason; every cycle or fragmentation signal the auditor proposes to waive or mark benign MUST be surfaced to the user to allow or deny.
5. **Deliver before bookkeeping:** `audit` always presents the full report + 1–4 rating + ordered **Recommended Actions** + concrete **Execution Plan** (batched with verification gates and rating progression) first, persists confirmed findings to `.clarity/ledger.json`, and closes with inline targeted triage questions last.
6. **Never stall or prompt-loop:** `<skill-dir>/scripts/clarity` is 100% local/offline Node stdlib (only `visualize` binds a loopback HTTP port on `127.0.0.1`). Emit a concise one-line progress note before wide scans, verification suites, or sub-agents. In `audit`, run deterministic checks in the main session first and inline the full scope's compact graph leads, diff summary, rubric/anti-pattern rules, and `.clarity/boundaries.json` directly in the single sub-agent prompt—never ask the sub-agent to `read_file` `.clarity/`, `.agents/`, `.cache/`, or `/tmp/` files (which trigger read-approval prompts), and instruct the sub-agent to use read-only file/search tools on tracked repository source and doc files **only—never shell commands**.
