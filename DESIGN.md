# Clarity Design System

## Direction

Calm, crisp architectural precision for Clarity's static landing site (`docs/index.html`) and Agent Installation guide (`docs/install/index.html`). Alternating pure white (`#ffffff`) and cool mist-slate (`#f2f5f9`) structural bands, tight `5–10px` hairline framing, balanced neo-grotesque typography (`Schibsted Grotesk` + `Public Sans`), and Clarity's own Blueprint Indigo accent (`#2740c7`)—distinct from both generic dark-mode SaaS templates and Impeccable's condensed editorial gallery visual style.

## Surfaces & Color Tokens

### Light Default
- **Primary band (`--bg`):** `#ffffff`
- **Alternating band (`--bg-tinted`):** `#f2f5f9`
- **Elevated frame (`--surface`):** `#ffffff`
- **Toolbar / subtle tint (`--surface-muted`):** `#eef2f7`
- **Primary ink (`--ink`):** `#0f172a`
- **Secondary ink (`--ink-secondary`):** `#3f4b5c`
- **Muted ink (`--ink-muted`):** `#566476`
- **Borders:** `rgba(15, 23, 42, 0.1)` (`--border`), `rgba(15, 23, 42, 0.18)` (`--border-strong`)
- **Code surface:** `#0f141d` (`--code-bg`), `#eef2f7` (`--code-ink`), `#93afff` (`--code-accent`)

### Dark Mode (`[data-theme="dark"]`, opt-in toggle)
- **Primary band (`--bg`):** `#0c1017`
- **Alternating band (`--bg-tinted`):** `#111722`
- **Elevated frame (`--surface`):** `#141b27`
- **Primary ink (`--ink`):** `#f1f5f9`
- **Secondary ink (`--ink-secondary`):** `#c1cbd8`
- **Muted ink (`--ink-muted`):** `#92a0b2`

### Semantic Accents
- **Blueprint Indigo (`--accent`):** `#2740c7` (light) / `#7c93ff` (dark) — primary action, active navigation underline, selected command, seam slider handle.
- **Carmine (`--danger`):** `#c4283b` on `#fef2f4` (light) / `#fb7185` (dark) — duplicate seams and forbidden imports.
- **Ochre (`--warn`):** `#9a3412` on `#fff7ed` (light) / `#fbbf24` (dark) — sibling import cycles.
- **Teal-Emerald (`--ok`):** `#0d7a5f` on `#ecfdf8` (light) / `#34d399` (dark) — verified clean boundaries.

## Typography

- **Display & Headings (`--font-display`):** `Schibsted Grotesk` (`500`, `600`, `700`), balanced proportions with tight `-0.03em` tracking (`clamp(2.4rem, 4.2vw, 3.55rem)` hero, `clamp(1.85rem, 3vw, 2.5rem)` sections).
- **Body (`--font-sans`):** `Public Sans` (`400`, `500`, `600`, `16px–17px`, `line-height: 1.6`).
- **Code & Commands (`--font-mono`):** `JetBrains Mono` (`12px–13.5px`), strictly for real code excerpts, paths, `/clarity` verbs, and setup commands.

## Component Grammar

- **Header:** 64px sticky bar with lowercase `clarity` wordmark + split-module mark, hairline-underlined nav links, `GitHub`, theme toggle, and `Install` CTA (plus accessible mobile drawer `<860px`).
- **Hero:** Left-to-right editorial flow (direct pitch + agent/language specs on the left; working prompt-first install box with `Agent prompt` / `CLI` / `Skills CLI` / `Submodule` tabs, `Copy prompt`, inline `agent-setup.md` inspector, and 3-command quickstart strip on the right).
- **What It Catches:** Alternating tinted band with a 2×2 grid of the 4 structural failure modes (`decouple`, `defrag`, `distill`, `extract`), each linking straight into the Command Workbench.
- **Command Workbench:** Left vertical phase-grouped command rail (`Setup`, `Design`, `Evaluate`, `Act`) paired with fixed-height inspector and example session output (0px layout shift across all 15 commands).
- **Workflow & Capabilities:** 3-step expandable workflow overview (`init`, `review`, `hooks`) + 2-column summary of the local architecture viewer and git-tracked waivers.
