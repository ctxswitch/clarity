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

Install Clarity using the Agent Skills CLI (`skills`), targeting the active agent (`-a <agent>`) or letting it auto-detect:

```bash
# Project-local install:
npx --yes skills add ctxswitch/clarity -y

# Or global install:
npx --yes skills add ctxswitch/clarity -g -y
```

This installs only the self-contained skill payload (`SKILL.md`, `reference/`, `scripts/`, `viewer/`) into the active agent's skill directory (e.g., `.agents/skills/clarity`, `.claude/skills/clarity`, `.cursor/skills/clarity`, `.gemini/skills/clarity`, `.github/skills/clarity`, or `.grok/skills/clarity`).

If the user opted into project-local boundary hooks in Step 2, enable them now:

```bash
<installed-skill-dir>/scripts/clarity hooks on
```

## Step 4: Verify installation

Run `clarity context` from the repository root using the installed skill path from Step 3:

```bash
<installed-skill-dir>/scripts/clarity context
```

Confirm it exits cleanly (code `0`) and reports repository state without errors.

## Step 5: Offer boundary initialization

Summarize where Clarity was installed (and whether hooks were wired), then offer the next step and wait for confirmation before writing project files:

- **Initialize boundaries:** Offer to run `/clarity init` (using `$clarity init` if running in Codex) to discover packages and modules, confirm component ownership and architectural rules, and initialize `.clarity/`.
- **Optional hooks:** If hooks were not enabled yet, mention `/clarity hooks on` and `--git` for Git `pre-commit`.
- **Updates:** Note that future updates run with `npx skills update`.

Remind the user to reload their coding agent if required for newly installed skills or hooks to take effect.
