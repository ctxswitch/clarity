---
version: 1
slug: "docs-index-html"
primary_target: "docs/index.html"
related_targets: ["docs/install/index.html"]
---

# Clarity Landing & Agent Install Surfaces

- **Scope:** `docs/index.html`, `docs/install/index.html` (shared `docs/styles.css`, `docs/app.js`)
- **Mode:** Persuade
- **Audience:** Senior engineers and tech leads running AI coding agents (Claude Code, Antigravity, Codex, Cursor, Gemini CLI, GitHub Copilot, Grok Build) on real multi-file repositories.
- **Job:** Prove with a real catch from Clarity's own codebase that Clarity maintains structural health across sessions, explain the 15-command vocabulary in candid engineer-to-engineer language, and get visitors to copy the one-line setup prompt or open the Agent Installation Guide.
- **Proof:** Real duplication catch (`scripts/clarity_cli/checker.mjs:12` `relativeCandidates()` duplicated as `scripts/clarity_cli/viz_model.mjs:17` `candidatePaths()`) and Clarity's own 4-layer ownership map (`cli`, `analysis`, `viewer`, `docs`), keeping the interactive viewer preview lightweight until `viewer/` is reviewed.
- **Constraints:** Real capabilities only (no invented benchmarks, latency claims, or testimonials); no leaked internal JSON schemas or hook event names; zero eyebrow kickers above headings; zero nested cards; keep `viewer/` and `scripts/clarity_cli/` untouched.

## Direction contract

- **THESIS:** An informative, zero-gimmick architectural editorial manual for Clarity that refuses both generic AI-SaaS split-hero templates (Inter + Slate + blue glow + pill badges) and theatrical visual costumes, letting candid engineering prose and real codebase evidence carry conviction.
- **OWN-WORLD:** Mineral stone-paper ground (`#f5f4f0`) and elevated inspection sheets (`#fcfcfa`) with crisp charcoal-ink dark mode (`#111417`), deep carbon ink (`#14171a`), structural forest-pine accent (`#14533c` light / `#4ac295` dark), semantic crimson fracture (`#b91c1c`) and ochre drift (`#92400e`) signals strictly for real code findings, hairline architectural rules (no soft-shadow card grids), and `Bricolage Grotesque` display paired with `Source Sans 3` body and `JetBrains Mono` strictly for code and commands.
- **STORY:** Visitor immediately recognizes the week-three AI-codebase drift problem, inspects a verifiable duplication and boundary catch inside Clarity's own source files, understands the 4-pass workflow and 15 commands without hype, verifies what `agent-setup.md` does before running it, and copies the one-line setup prompt or opens `/install/`.
- **FIRST VIEWPORT:** Quiet hairline header (`clarity`, four links, theme toggle, GitHub) above an asymmetric 12-column editorial opening: left 8 columns carry the candid `Bricolage Grotesque` display thesis and direct two-sentence pitch with zero eyebrow chip; right 4 columns carry a plain factual specification column (languages, agents, Node.js 18+ runtime); anchored immediately beneath sits the full-width hairline-ruled prompt-first install strip with `Agent Prompt` / `Interactive CLI` / `Skills CLI` tabs, one-click `Copy prompt`, safety line, and inline `agent-setup.md` preview drawer.
- **FORM:** Code-led calm architectural editorial system (aligned with user's explicit steering after two re-rolls from `seed:09e21ee99331eb31`: "Match impeccable.style's calm editorial structure & craft bar, with Clarity's own authentic palette and engineer-to-engineer voice (not a clone)" and "Skip more AI image comps and build the real landing page + /install/ page directly in code").
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
