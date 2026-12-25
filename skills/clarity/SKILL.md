---
name: clarity
version: 0.1.4
description: >-
  Stateful architecture and code-health skill for new changes and existing
  codebases. Use when the user asks for a clarity review, codebase audit,
  structural dissection, ownership/boundary check, interactive codebase
  visualization, splitting mixed modules, defragging/consolidating
  over-split files, code simplification pass, duplicate helper extraction,
  human readability polish, pre-code architecture blueprint, syncing updated
  boundaries, boundary health doctor, or to initialize and enforce component
  boundary rules.
---

`clarity` enforces clean component ownership, catches correctness bugs, eliminates over-engineering and unnecessary duplication, optimizes for simple and maintainable implementations without breaking behavior, and tracks findings across sessions.

Core principles:
- **Ownership first.** Every piece of state, logic, and policy belongs to one clear owner. Never extend a leaked boundary out of convenience.
- **Delete before abstracting.** Prefer removing layers, inlining single-caller indirection, and simplifying control flow over adding new wrappers.
- **Preserve behavior.** Refactors must keep externally observable behavior, invariants, and error contracts intact, verified by tests. (Bug fixes for tracked `correctness` findings explicitly fix broken behavior and add a regression test.)
- **Fresh eyes for judgment.** Never let the context that just wrote the code be its own reviewer; isolate `review`, `audit`, and `dissect` in a fresh read-only sub-agent.
- **Two files of project state.** `.clarity/boundaries.json` is the single source of truth for ownership rules, named architectural rules, and waivers; `.clarity/ledger.json` tracks open, fixed, and waived findings.

## Setup

Run `<skill-dir>/scripts/clarity context` once per session from the project root, where `<skill-dir>` is the directory containing this `SKILL.md`. It reports whether `.clarity/boundaries.json` exists, the component map, open findings count, and whether uncommitted/branch changes are present. Do not rerun it unless `.clarity/boundaries.json` was just created.

## Commands

| Category | Command | Purpose | Playbook |
|---|---|---|---|
| **Setup** | `init` | Day-1 setup: inspect repo + confirm initial boundaries → write `.clarity/boundaries.json` & `.clarity/ledger.json` | [reference/init.md](reference/init.md) |
| | `sync` | Update `.clarity/boundaries.json` for new, renamed, or reorganized modules while preserving rules & waivers | [reference/sync.md](reference/sync.md) |
| | `doctor` | Diagnose & repair dead globs, broken rules, unused waivers, and stale/orphaned ledger entries | [reference/doctor.md](reference/doctor.md) |
| | `hooks [status\|on\|off\|reset]` | Install/manage fast deterministic `P0` boundary hooks across all agent harnesses & Git | [reference/hooks.md](reference/hooks.md) |
| **Design** | `blueprint [feature]` | No-code Architecture Blueprint before coding (ownership, placement, justified abstractions) | [reference/blueprint.md](reference/blueprint.md) |
| **Evaluate** | `review [diff]` | Isolated diff check catching both structural and code-health defects between changes | [reference/review.md](reference/review.md) |
| | `audit [target]` | Isolated code-health audit: correctness bugs, duplication, simplicity & human maintainability | [reference/audit.md](reference/audit.md) |
| | `dissect [target]` | Isolated structural teardown: ownership boundaries, dependency graph, cycles, splits & fragmentation | [reference/dissect.md](reference/dissect.md) |
| | `visualize [target]` | Local interactive architecture viewer: drill down from components → files → functional call paths | [reference/visualize.md](reference/visualize.md) |
| **Act** | `split [target]` | Split mixed-concern modules, move misplaced code/split writers to their owner, break cycles & align layers | [reference/split.md](reference/split.md) |
| | `defrag [target]` | Merge over-split sibling files, sibling cycles, and standalone re-export files into cohesive files | [reference/defrag.md](reference/defrag.md) |
| | `simplify [target]` | Delete unnecessary abstractions, wrappers, inline re-exports, dead weight & tangled control flow | [reference/simplify.md](reference/simplify.md) |
| | `extract [target]` | Consolidate duplicated logic across 2+ callers into one shared helper and migrate all callers | [reference/extract.md](reference/extract.md) |
| | `polish [target]` | Human comprehension & diagnosability pass: naming, typed signatures, happy path, comments & errors | [reference/polish.md](reference/polish.md) |
| | `waive <ID> "<reason>"` | Record a narrow, user-confirmed exception in `.clarity/boundaries.json` | [reference/waive.md](reference/waive.md) |

## Routing

- **No argument:** inspect the `clarity context` output and recommend the single highest-value next action (`init` if no `.clarity/boundaries.json`, `review diff` if branch/uncommitted changes exist, the matching command for the top open `P0`/`P1` ledger finding if open findings exist, or `audit` on an established repo with no open findings). Never auto-run a command without asking.
- **Explicit or implied command:** load its playbook from `reference/` and follow it strictly.
- **Missing `.clarity/boundaries.json`:** offer `init` first so ownership rules are explicit. For a quick one-off `review`, `audit`, or `dissect`, proceed using inferred structure if the user prefers and note that deterministic boundary checks were skipped.

## Hard Invariants

1. **Isolated reviewer:** `review`, `audit`, and `dissect` MUST delegate code inspection to one fresh read-only sub-agent whenever a sub-agent tool is exposed. Only fall back inline if no sub-agent tool exists, and prefix the report with `⚠️ DEGRADED: inline <command> (no sub-agent tool exposed)`.
2. **Evidence before edits:** `split`, `defrag`, `simplify`, `extract`, and `polish` MUST read [reference/anti-patterns.md](reference/anti-patterns.md) immediately before editing code and MUST run both `clarity check` and `clarity verify` before declaring success or marking findings `fixed`. (Early refusal in `extract`, `split`, or `defrag` Step 2 makes zero edits and skips `clarity verify`.)
3. **Never repair drift as a side effect:** Do not edit `.clarity/boundaries.json` or product code as a side effect of another command; report config drift in one line and let the user invoke `sync` or `doctor`.
4. **No silent waivers:** Never add a waiver to `.clarity/boundaries.json` without explicit user confirmation and a concrete reason.
5. **Deliver before bookkeeping:** Evaluation commands (`review`, `audit`, `dissect`) always present the full report + 1–4 rating + ordered **Recommended Actions** first, persist confirmed findings to `.clarity/ledger.json`, and close with targeted triage questions last.
6. **Never stall or prompt-loop:** `<skill-dir>/scripts/clarity` is 100% local/offline Node stdlib—always run it sandboxed (never escalate to `BypassSandbox`). Emit a concise one-line progress note before wide scans, verification suites, or sub-agents. In `review`, `audit`, and `dissect`, pass the diff/scope directly in the sub-agent prompt and instruct the sub-agent to use `read_file` (and built-in non-shell search tools) **only—never shell commands**—so sub-agents never trigger interactive shell-approval prompts.
