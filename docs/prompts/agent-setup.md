# Clarity — Agent Setup Instructions

You are installing **Clarity** (`ctxswitch/clarity`), a stateful code health and structure toolkit for AI coding agents.

Follow these steps carefully, narrating briefly as you go. Do not modify application source code during installation.

## Step 1: Check prerequisites

Verify Node.js 18+ is available:

```bash
node -v
```

- If Node.js is missing or older than v18, stop and let the user know Clarity requires Node.js 18+.

## Step 2: Confirm installation scope and hooks (unless already specified)

If the user has not already stated their preferences, ask concisely:
- **Scope:** **Project-local** (recommended for teams; scoped to this repository) or **Global** (available across all repositories on this machine).
- **Optional boundary hooks** *(project-local only)*: Whether to also enable fast deterministic `P0` boundary checks on file edits and turn completion.

## Step 3: Install Clarity

Identify the active coding agent (`antigravity`, `claude`, `codex`, `cursor`, `gemini`, `copilot`, or `grok`) and run the bundled installer non-interactively:

```bash
# Project-local install (add --hooks if the user opted into boundary hooks):
npx --yes github:ctxswitch/clarity install -y --providers=<agent> --scope=project

# Or global install (all agents except GitHub Copilot, which is project-only):
npx --yes github:ctxswitch/clarity install -y --providers=<agent> --scope=global
```

*(Fallback if `npx github:ctxswitch/clarity` is unavailable: `npx skills add ctxswitch/clarity` for project-local or `npx skills add ctxswitch/clarity -g` for global.)*

The installer copies only the skill files (`SKILL.md`, `reference/`, `scripts/`, `viewer/`) into the exact skill directory for the active harness (never leaving a nested `.git/` directory):
- **Antigravity:** `.agents/skills/clarity` (project) · `~/.gemini/config/skills/clarity` (global)
- **Claude Code:** `.claude/skills/clarity` (project) · `~/.claude/skills/clarity` (global)
- **Codex:** `.agents/skills/clarity` (project) · `~/.agents/skills/clarity` (global)
- **Cursor:** `.cursor/skills/clarity` (project) · `~/.cursor/skills/clarity` (global)
- **Gemini CLI:** `.gemini/skills/clarity` (project) · `~/.gemini/skills/clarity` (global)
- **GitHub Copilot:** `.github/skills/clarity` (project)
- **Grok Build:** `.grok/skills/clarity` (project) · `~/.grok/skills/clarity` (global)

## Step 4: Verify installation

Run `clarity context` from the repository root using the installed skill path printed in Step 3:

```bash
<installed-skill-dir>/scripts/clarity context
```

Confirm it exits cleanly (code `0`) and reports repository state without errors.

## Step 5: Offer boundary initialization

Summarize where Clarity was installed (and whether hooks were wired), then offer the next step and wait for confirmation before writing project files:

- **Initialize boundaries (`/clarity init`, or `$clarity init` in Codex):** Discover packages and modules, confirm component ownership and named architectural rules, and initialize `.clarity/`.
- If hooks were not enabled yet, mention `/clarity hooks on` (and `--git` for optional Git `pre-commit`).

Remind the user to reload their coding agent if required for newly installed skills or hooks to take effect.
