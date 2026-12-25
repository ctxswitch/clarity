# Clarity Hooks

Manage fast, deterministic boundary-guard hooks across agent harnesses and Git.

Clarity hooks are strictly deterministic, local, and **silent on clean edits**—no LLM reviews, no line-count nagging, and no clean-file chatter:

- **Per-edit (`PostToolUse` / `AfterTool`, ~20ms):** checks the single edited file for unwaived **`P0` `forbid_imports` violations**. Emits a concise correction reminder only when a boundary leak is introduced.
- **End-of-turn (`Stop` / `AfterAgent`, ~200–400ms):** checks touched diff files for any remaining unwaived `P0` boundary leaks (guarded against continuation loops; silent when clean).
- **Git `pre-commit` (opt-in via `--git`):** runs `clarity check --diff --fail-on-violations` (wrapped in `# clarity-hook-start` / `# clarity-hook-end` markers so existing hooks are preserved).

## Supported Harnesses

| Harness | Project Manifest | Events |
|---|---|---|
| **Antigravity** | `.agents/hooks.json` | `PostToolUse` (`edit_file\|write_file`) + `Stop` |
| **Claude Code** | `.claude/settings.local.json` | `PostToolUse` (`Edit\|Write\|MultiEdit`) + `Stop` |
| **Codex** | `.codex/hooks.json` | `PostToolUse` (`Edit\|Write\|apply_patch`) + `Stop` |
| **Cursor** | `.cursor/hooks.json` | `postToolUse` (`Write\|Edit`) |
| **Gemini CLI** | `.gemini/settings.json` | `AfterTool` (`write_file\|replace`) + `AfterAgent` |
| **GitHub Copilot** | `.github/hooks/clarity.json` | `postToolUse` |
| **Grok Build** | `.grok/hooks/clarity.json` | `PostToolUse` (`Edit\|Write`) + `Stop` |
| **Git** | `.git/hooks/pre-commit` | `pre-commit` (with `--git`) |

## Actions

Default action is `status`.

```bash
# Inspect enabled state and wiring across all harnesses:
<skill-dir>/scripts/clarity hooks status

# Install hooks for every harness detected in this repo (or specific harnesses / --all / --git):
<skill-dir>/scripts/clarity hooks on
<skill-dir>/scripts/clarity hooks on --all --git
<skill-dir>/scripts/clarity hooks on --harness antigravity,claude,cursor

# Temporarily disable hooks without deleting manifests (sets hooks.enabled: false in .clarity/boundaries.json):
<skill-dir>/scripts/clarity hooks off

# Remove all Clarity hook entries cleanly (preserves unrelated settings and hooks):
<skill-dir>/scripts/clarity hooks reset
```

Set `CLARITY_HOOK_DISABLED=1` in the environment to bypass hooks for a single shell session.

## Flow

1. Resolve the requested action (`status`, `on`, `off`, or `reset`; default `status`).
2. Run `<skill-dir>/scripts/clarity hooks <action> [args...]` sandboxed.
3. Pass the output cleanly to the user. If `on` installed manifests, note that the harness may require reloading settings or trusting project hooks (e.g., `/hooks` in Codex, Settings → Hooks in Cursor, or committing `.github/hooks/clarity.json` for Copilot CLI) before they fire.

## Constraints

- Never edit harness manifests by hand for Clarity entries—always use `clarity hooks` so unrelated settings and malformed files are preserved safely.
- Keep all exception waivers in `.clarity/boundaries.json` via [waive.md](waive.md); hooks never write waivers on their own.
