# Clarity — Agent Installation Protocol

Follow this procedure to install **Clarity** (`ctxswitch/clarity`) for the current user.

## Constraints

- Do not modify application source code or commit files.
- Always pass `-y` to `npx skills` commands so interactive prompts never block execution.
- Do not run `/clarity init` automatically; wait for explicit user confirmation after installation succeeds.

## Step 1: Verify Node.js 18+

```bash
node -v
```

If `node` is unavailable or below v18, stop and inform the user that Clarity requires Node.js 18+.

## Step 2: Confirm Scope and Optional Hooks

Unless the user already specified them, ask one concise question covering:
1. **Scope:** `project` (recommended for repositories/teams) or `global` (available across all projects on this machine).
2. **Boundary hooks** *(project scope only)*: whether to enable deterministic `P0` boundary hooks on edits and turn completion, and optionally Git `pre-commit`.

## Step 3: Install Non-Interactively

Run the matching command using `--json` so the exact installed path is returned without interactive prompts:

```bash
# Project-local install (optionally add -a <agent>, e.g. antigravity, claude-code, codex, cursor, gemini-cli, github-copilot):
npx --yes skills add ctxswitch/clarity -p -y --json

# Global install:
npx --yes skills add ctxswitch/clarity -g -y --json
```

Locate `<installed-skill-dir>` from the command output (standard paths: `.agents/skills/clarity`, `.claude/skills/clarity`, `.cursor/skills/clarity`, `.gemini/skills/clarity`, `.github/skills/clarity`, or `.grok/skills/clarity`, or the matching path under `~/` for global installs).

If the user opted into project-local hooks in Step 2, wire them now:

```bash
# Agent harness hooks only:
<installed-skill-dir>/scripts/clarity hooks on

# Agent harness hooks + Git pre-commit:
<installed-skill-dir>/scripts/clarity hooks on --git
```

## Step 4: Verify Installation

Run `clarity context` from the repository root:

```bash
<installed-skill-dir>/scripts/clarity context
```

Verify that:
- The command exits with code `0`.
- `<installed-skill-dir>/SKILL.md` exists.

If verification fails, stop and report the exact error output.

## Step 5: Report and Hand Off

Return a brief summary containing:
- Installed path, scope, and whether boundary hooks were enabled.
- Update command for later: `npx skills update clarity -y`.
- A reminder to reload the coding agent if needed for newly installed skills or hooks to register.
- An offer to initialize repository boundaries using `/clarity init` (or `$clarity init` if you are Codex), waiting for user confirmation before running it.
