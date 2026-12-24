# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Engineers and software teams using AI coding agents (Claude Code, Antigravity, Codex, Cursor, Gemini CLI, GitHub Copilot, Grok Build) on real multi-file codebases who want architectural health, clear ownership, and maintainability to hold up over time.

## Product Purpose

Clarity is a code health and structure skill for AI coding agents, backed by a local CLI and interactive architecture viewer. Its landing page (`docs/`) introduces Clarity, communicates how it maintains code health and structure across agent sessions, and gets visitors installed quickly—especially via a one-line prompt-style agent setup and a dedicated Agent Installation page (`docs/install/`).

## Positioning

Tools for maintaining code health and structure in AI-assisted codebases: explicit component ownership boundaries, independent fresh-eyes reviews, targeted structural refactoring commands (`decouple`, `defrag`, `distill`, `extract`, `polish`, `fix`, `shape`), an interactive local architecture viewer, and optional boundary hooks—persisted in git so architectural decisions survive across sessions.

## Operating Context

- Used inside AI coding agents operating on Rust, TypeScript/JavaScript, Go, and Python repositories.
- Landing site is hosted as a static site from `docs/` (GitHub Pages at `https://ctxswitch.github.io/clarity/` unless a custom domain is configured later).
- Local review workflow uses a standalone Node.js preview server (`scripts/preview-docs.mjs`) kept strictly separate from Clarity's built-in architecture viewer (`viewer/` and `scripts/clarity_cli/`).

## Capabilities and Constraints

- **Confirmed capabilities:** 15 agent commands across Setup (`init`, `doctor`, `hooks`), Design (`shape`), Evaluate (`review`, `audit`, `critique`, `visualize`), and Act (`fix`, `decouple`, `defrag`, `distill`, `extract`, `polish`, `waive`); supports Rust, TypeScript/JavaScript, Go, and Python; local interactive architecture viewer; optional local boundary hooks for 7 agent harnesses + Git `pre-commit`; installable via agent setup prompt (`docs/prompts/agent-setup.md`), `npx skills add ctxswitch/clarity`, or `git clone`; requires Node.js 18+.
- **Hard constraints:**
  - Never invent benchmarks, latency/timing claims (such as `~20ms`), testimonials, or synthetic toy code examples. Stick strictly to real capabilities.
  - Keep landing-page copy user-facing; do not leak internal JSON schemas, hook event names, internal CLI flags, or implementation plumbing into public marketing copy.
  - Emphasize the one-line prompt-style agent installation and maintain a dedicated Agent Installation page (`docs/install/`).
  - Never modify or hijack Clarity's own architecture viewer (`viewer/` / `scripts/clarity_cli/`) for landing-page previewing.
- **Open / undecided:** Custom domain (currently targeting `ctxswitch.github.io/clarity`).

## Brand Commitments

- **Name:** Clarity (`ctxswitch/clarity`, MIT License).
- **Inspiration boundary:** Modeled in product category after Impeccable (`impeccable.style`)—focused on code health and structure rather than frontend UI/UX—and must have its own authentic voice and visual identity rather than copying Impeccable's visual design.

## Evidence on Hand

- Real project documentation and playbooks in `README.md`, `SKILL.md`, and `reference/*.md`.
- Real interactive architecture viewer implementation in `viewer/` and local CLI in `scripts/clarity_cli/`.
- Real executable agent setup prompt in `docs/prompts/agent-setup.md`.
- **Absences not to fabricate:** No user testimonials, press quotes, adoption counts, latency benchmarks, or external case studies.

## Product Principles

- **Honest, grounded claims only:** Every statement on the site reflects real, verifiable product capabilities.
- **User-facing clarity over internal plumbing:** Speak in the developer's language about code health and structure, never leaking internal config schemas or implementation trivia.
- **Prompt-first onboarding:** Make installing Clarity inside an AI coding agent effortless via a single copyable prompt and a clear installation guide.
- **Show real architectural value:** Any visuals or demonstrations must authentically reflect Clarity's structural workflows rather than generic linter clichés.
