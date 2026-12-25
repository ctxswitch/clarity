(function () {
  "use strict";

  const PROMPT_URL_WBR =
    "https://<wbr>ctxswitch.github.io/<wbr>clarity/<wbr>prompts/<wbr>agent-setup.md";

  const copyTimers = new WeakMap();

  function announceStatus(message) {
    let region = document.getElementById("sr-status");
    if (!region) {
      region = document.createElement("div");
      region.id = "sr-status";
      region.className = "sr-only";
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      document.body.appendChild(region);
    }
    region.textContent = "";
    window.setTimeout(() => {
      region.textContent = message;
    }, 20);
  }

  function resetCopyButton(btn) {
    const existing = copyTimers.get(btn);
    if (existing) {
      window.clearTimeout(existing);
      copyTimers.delete(btn);
    }
    btn.classList.remove("copied", "copy-error");
    if (btn.dataset.copyIcon === "true") {
      const def = btn.dataset.defaultLabel || "Copy";
      btn.setAttribute("aria-label", def);
      btn.setAttribute("title", def);
      return;
    }
    const labelEl = btn.querySelector(".copy-label") || btn;
    if (btn.dataset.defaultLabel) {
      labelEl.textContent = btn.dataset.defaultLabel;
    }
  }

  /* ==========================================================================
     1. Mobile Navigation Drawer
     ========================================================================== */
  function initMobileNav() {
    const toggle = document.getElementById("mobile-menu-toggle");
    const nav = document.getElementById("mobile-nav");
    if (!toggle || !nav) return;

    function setOpen(open) {
      nav.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    }

    toggle.addEventListener("click", () => setOpen(nav.hidden));
    nav.addEventListener("click", (ev) => {
      if (ev.target.closest("a")) setOpen(false);
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !nav.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  /* ==========================================================================
     3. WAI-ARIA Tablists
     ========================================================================== */
  function syncTablistState(tablist, activeTab) {
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    tabs.forEach((tab) => {
      const isActive = tab === activeTab;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
      tab.setAttribute("tabindex", isActive ? "0" : "-1");
    });

    const panelId = activeTab.getAttribute("aria-controls");
    if (panelId && activeTab.id) {
      const panel = document.getElementById(panelId);
      if (panel) panel.setAttribute("aria-labelledby", activeTab.id);
    }
  }

  function initTablists() {
    document.querySelectorAll('[role="tablist"]').forEach((tablist) => {
      const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
      if (!tabs.length) return;

      const current = tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0];
      syncTablistState(tablist, current);

      tablist.addEventListener("keydown", (ev) => {
        const idx = tabs.indexOf(document.activeElement);
        if (idx === -1) return;

        let nextIdx = idx;
        if (ev.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === "Home") nextIdx = 0;
        else if (ev.key === "End") nextIdx = tabs.length - 1;
        else return;

        ev.preventDefault();
        tabs[nextIdx].focus();
        tabs[nextIdx].click();
      });
    });
  }

  /* ==========================================================================
     4. Copy to Clipboard
     ========================================================================== */
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (!ok) throw new Error("Copy unavailable");
  }

  function initCopyButtons() {
    document.querySelectorAll("[data-copy-target], [data-copy-literal]").forEach((btn) => {
      if (!btn.dataset.defaultLabel) {
        const labelEl = btn.querySelector(".copy-label") || btn;
        btn.dataset.defaultLabel = labelEl.textContent.trim();
      }
    });

    document.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("[data-copy-target], [data-copy-literal]");
      if (!btn) return;

      const labelEl = btn.querySelector(".copy-label") || btn;
      if (!btn.dataset.defaultLabel) {
        btn.dataset.defaultLabel = labelEl.textContent.trim();
      }

      let text = "";
      if (btn.dataset.copyLiteral) {
        text = btn.dataset.copyLiteral;
      } else if (btn.dataset.copyTarget) {
        const el = document.getElementById(btn.dataset.copyTarget);
        if (!el) return;
        text = el.textContent.trim();
        if (btn.dataset.stripPrefix === "true") {
          text = text.replace(/^\$\s*/, "");
        }
      }
      if (!text) return;

      const existing = copyTimers.get(btn);
      if (existing) window.clearTimeout(existing);

      try {
        await copyText(text);
        btn.classList.remove("copy-error");
        btn.classList.add("copied");
        if (btn.dataset.copyIcon === "true") {
          btn.setAttribute("aria-label", "Copied");
          btn.setAttribute("title", "Copied");
        } else {
          labelEl.textContent = "Copied ✓";
        }
        announceStatus("Copied to clipboard.");
        const tid = window.setTimeout(() => resetCopyButton(btn), 1600);
        copyTimers.set(btn, tid);
      } catch (e) {
        btn.classList.remove("copied");
        btn.classList.add("copy-error");
        if (btn.dataset.copyIcon === "true") {
          btn.setAttribute("aria-label", "Press Command C or Control C to copy");
          btn.setAttribute("title", "Press ⌘C / Ctrl+C");
        } else {
          labelEl.textContent = "Press ⌘C / Ctrl+C";
        }
        announceStatus("Clipboard copy failed. Press Command C or Control C.");
        const tid = window.setTimeout(() => resetCopyButton(btn), 2600);
        copyTimers.set(btn, tid);
      }
    });
  }

  /* ==========================================================================
     5. Interactive 15-Command Workbench
     ========================================================================== */
  const PHASE_ORDER = ["Setup", "Design", "Evaluate", "Act"];

  const COMMANDS = [
    {
      name: "init",
      cat: "Setup",
      syntax: "/clarity init",
      desc: "Inspects the repository, drafts initial component ownership and architectural rules, surfaces existing shortcuts for your decision, and commits your boundaries to git.",
      when: "Run once when adding Clarity to a repository.",
      preview: `> /clarity init\n\nDiscovered 7 components:\n  cli-core      scripts/clarity_cli/core/**\n  cli-analysis  scripts/clarity_cli/analysis/**\n  cli-viz       scripts/clarity_cli/viz/**\n  cli-hooks     scripts/clarity_cli/hooks/**\n  viewer        viewer/**\n  docs          docs/**, scripts/preview-docs.mjs\n\nConfirmed boundaries committed to git.`,
      note: "Your architectural decisions now survive across new sessions and teammates.",
    },
    {
      name: "sync",
      cat: "Setup",
      syntax: "/clarity sync",
      desc: "Updates component boundaries when you add, rename, or reorganize packages and directories—while preserving all existing confirmed rules and waivers.",
      when: "Run after adding new modules, creating a package, or reorganizing folders.",
      preview: `> /clarity sync\n\nDetected repository changes:\n  + New module: crates/webhooks (4 files)\n  ~ Moved glob: scripts/clarity_cli/** -> skills/clarity/scripts/clarity_cli/**\n\nPreserving 6 existing rules and 0 waivers.\nConfirm boundary updates?`,
      note: "Keeps your component map current without rebuilding from scratch.",
    },
    {
      name: "doctor",
      cat: "Setup",
      syntax: "/clarity doctor",
      desc: "Diagnoses and repairs broken or stale Clarity state: dead path globs, broken named rules, unused waivers, and orphaned or stale open findings.",
      when: "Run to check config health or prune stale waivers and orphaned findings.",
      preview: `> /clarity doctor\n\nChecking component globs...        ok\nChecking named rules...            ok\nChecking active waivers...         1 unused waiver (W2 -> safe to prune)\nChecking tracked open findings...  up to date`,
      note: "Finds and cleans up broken or stale configuration and ledger entries.",
    },
    {
      name: "hooks",
      cat: "Setup",
      syntax: "/clarity hooks [status|on|off|reset]",
      desc: "Enables or manages optional local boundary hooks for your active coding agent and optional Git pre-commit checks, warning only when a rule breaks.",
      when: "Enable when you want immediate boundary feedback during active edits.",
      preview: `> /clarity hooks on\n\nWired local boundary checks for detected harness.\nOptional Git pre-commit can also be enabled on request.\n\nQuiet on clean edits; warns immediately on forbidden imports.`,
      note: "Supports all 7 coding agents plus optional Git pre-commit.",
    },
    {
      name: "blueprint",
      cat: "Design",
      syntax: "/clarity blueprint [feature]",
      desc: "Writes a short Architecture Blueprint agreeing on where new logic belongs, which abstractions are actually needed, and which boundaries stay untouched before editing code.",
      when: "Use before multi-file features or touching a sensitive core subsystem.",
      preview: `> /clarity blueprint "add Go symbol extraction"\n\nOwner:       analysis (scripts/clarity_cli/analysis/analyzers.mjs)\nBoundaries:  must not import viewer/ or cli.mjs\nReuse:       existing path candidate resolver in analysis/files.mjs\nStatus:      waiting for confirmation before editing files`,
      note: "Stops architectural mistakes before a single file is modified.",
    },
    {
      name: "review",
      cat: "Evaluate",
      syntax: "/clarity review [diff]",
      desc: "Reviews your branch diff in an isolated read-only session to catch structural and code-health regressions introduced by your changes, rating each area from 1 to 4.",
      when: "Run before opening a pull request or after a fast multi-file agent session.",
      preview: `> /clarity review\n\nRating: 2/4 | Findings: 1 P0, 1 P1, 0 P2, 0 P3\n  [P0] Boundary violation in api/handler.ts -> db/client.ts\n       -> Run /clarity split to restore the boundary.\n  [P1] Duplicate helper across checker.mjs:12 & viz_model.mjs:17\n       -> Run /clarity extract to consolidate into one helper.`,
      note: "Catches both structural drift and code-health issues introduced by your branch.",
    },
    {
      name: "audit",
      cat: "Evaluate",
      syntax: "/clarity audit [target]",
      desc: "Runs an isolated code-health audit across correctness bugs, duplication, unnecessary complexity, and human maintainability, with a 1–4 rating per category so you decide what to act on.",
      when: "Run to assess how bug-free, simple, DRY, and maintainable a codebase or subsystem is.",
      preview: `> /clarity audit\n\nRating: 2/4 | Findings: 0 P0, 3 P1, 2 P2, 0 P3\n  correctness:     2/4  (3 bugs -> fix + regression test)\n  duplication:     2/4  (4 duplicated helpers -> /clarity extract)\n  simplicity:      3/4  (inline re-exports -> /clarity simplify)\n  maintainability: 4/4`,
      note: "Focuses strictly on code health: correctness, duplication, simplicity, and readability.",
    },
    {
      name: "dissect",
      cat: "Evaluate",
      syntax: "/clarity dissect [target]",
      desc: "Runs an isolated structural teardown across component ownership, split writers, dependency cycles, layer alignment, mixed-concern monoliths, and over-split folders, rating structure on a 1–4 scale.",
      when: "Run when boundaries feel blurred, coupling is growing, or modules are over-split.",
      preview: `> /clarity dissect scripts/clarity_cli\n\nRating: 2/4 | Findings: 1 P0, 2 P1, 1 P2, 0 P3\n  ownership:   1/4  (split config writer -> /clarity split)\n  modularity:  2/4  (flat layer folder & mixed viewer -> /clarity split)`,
      note: "Focuses strictly on ownership boundaries, dependencies, and module structure.",
    },
    {
      name: "visualize",
      cat: "Evaluate",
      syntax: "/clarity visualize [target]",
      desc: "Opens Clarity's local interactive browser architecture viewer to inspect components, drill into file imports, and trace function call paths across files.",
      when: "Run whenever you want to see how parts of your codebase actually connect.",
      preview: `> /clarity visualize\n\nLocal interactive viewer running on localhost:\n  Level 1: Component boundaries & dependency graph\n  Level 2: File-to-file imports inside a component\n  Level 3: Function symbols & cross-file call paths`,
      note: "Runs 100% locally in your browser with zero external services.",
    },
    {
      name: "split",
      cat: "Act",
      syntax: "/clarity split [target]",
      desc: "Splits mixed-concern files, moves misplaced code and split writers back to their single owner, breaks component cycles, and aligns flat folders to declared layers.",
      when: "Use when one module absorbs another component's job, state has split writers, or layers sit flat in one folder.",
      preview: `> /clarity split viewer/app.js\n\nSplit viewer/app.js along clean responsibilities:\n  - Extracted viewer/graph_model.js (pure graph projection)\n  - Extracted viewer/renderer.js (SVG drawing & highlights)\n  - Verified 0 boundary violations & all tests passing`,
      note: "Restores clean separation and single ownership between declared components.",
    },
    {
      name: "defrag",
      cat: "Act",
      syntax: "/clarity defrag [target]",
      desc: "Merges over-split sibling files, circular sibling pairs, scattered type implementations, and standalone re-export files back into cohesive modules.",
      when: "Use when one cohesive feature was shattered across too many tiny mutually importing files.",
      preview: `> /clarity defrag src/webhooks\n\nConsolidated 3 circular sibling files into webhooks/verify.ts:\n  - Deleted standalone re-export file\n  - Eliminated hmac.ts <-> parse.ts cycle\n  - Updated callers & verified tests`,
      note: "Turns tangled multi-file indirection back into a single linear read.",
    },
    {
      name: "simplify",
      cat: "Act",
      syntax: "/clarity simplify [target]",
      desc: "Deletes speculative abstractions, single-caller wrappers, inline pass-through re-exports, dead weight, and deeply nested control flow while preserving exact behavior.",
      when: "Use after fast iteration leaves behind unnecessary layers, wrappers, or tangled branching.",
      preview: `> /clarity simplify scripts/clarity_cli/analysis/checker.mjs\n\nSimplified module indirection:\n  - Removed pass-through re-exports of file helpers\n  - Updated callers to import files.mjs directly\n  - Exact behavior preserved across test suite`,
      note: "Cuts mechanical complexity and indirection without altering behavior.",
    },
    {
      name: "extract",
      cat: "Act",
      syntax: "/clarity extract [target]",
      desc: "Consolidates copy-pasted validation, parsing, or path resolution across two or more callers into one shared helper owned by an existing component.",
      when: "Use when the same helper is duplicated and drifting across multiple modules.",
      preview: `> /clarity extract relativeCandidates\n\nExtracted shared helper into scripts/clarity_cli/analysis/files.mjs:\n  - Updated scripts/clarity_cli/analysis/checker.mjs\n  - Updated scripts/clarity_cli/viz/viz_model.mjs\n  - Verified CLI test suite`,
      note: "Eliminates silent divergence between duplicated helpers.",
    },
    {
      name: "polish",
      cat: "Act",
      syntax: "/clarity polish [target]",
      desc: "Improves human comprehension and incident diagnosability: honest names, typed signatures replacing mystery booleans/tuples, clear happy paths, stale/narrative comment cleanup, and better error context.",
      when: "Use when working code is hard to read, has misleading comments, or produces vague errors during incidents.",
      preview: `> /clarity polish scripts/clarity_cli/analysis/checker.mjs\n\nReadability pass complete:\n  - Replaced mystery boolean args with named options\n  - Deleted stale narrative comments\n  - Added file path context to error messages`,
      note: "Makes the code legible to the next engineer opening it at 2am.",
    },
    {
      name: "waive",
      cat: "Act",
      syntax: '/clarity waive <ID> "<reason>"',
      desc: "Records an explicit, user-confirmed architectural exception in git so future evaluations and hooks respect the decision transparently.",
      when: "Use when a temporary bridge or deliberate trade-off is the right engineering call.",
      preview: `> /clarity waive C4 "Temporary migration bridge until v2 cutover"\n\nRecorded explicit waiver in git.\nFuture reviews and boundary hooks will honor this decision.`,
      note: "Makes deliberate exceptions visible instead of silencing checks globally.",
    },
  ];

  function initWorkbench() {
    const stage = document.getElementById("wb-stage");
    const inspector = document.getElementById("wb-inspector");
    const dock = document.getElementById("wb-dock");
    if (!stage || !inspector || !dock) return;

    let activeIdx = COMMANDS.findIndex((c) => c.name === "review");
    if (activeIdx < 0) activeIdx = 0;

    function renderActive() {
      const cmd = COMMANDS[activeIdx];
      const prevCmd = COMMANDS[(activeIdx - 1 + COMMANDS.length) % COMMANDS.length];
      const nextCmd = COMMANDS[(activeIdx + 1) % COMMANDS.length];
      const escapedSyntax = cmd.syntax.replace(/"/g, "&quot;");

      stage.innerHTML = `
        <div class="stage-bar">
          <span>Example session output</span>
          <span>${cmd.cat}</span>
        </div>
        <pre class="stage-output">${cmd.preview.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>
        <p class="stage-note">${cmd.note}</p>
      `;

      inspector.innerHTML = `
        <div class="wb-head">
          <h3 class="wb-name">${cmd.name}</h3>
          <span class="wb-phase">${cmd.cat}</span>
        </div>
        <div class="wb-syntax-row">
          <code>${cmd.syntax.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code>
          <button type="button" class="strip-copy copy-trigger" data-copy-literal="${escapedSyntax}" data-default-label="Copy" aria-label="Copy ${cmd.name} command">
            <span class="copy-label">Copy</span>
          </button>
        </div>
        <p class="wb-desc">${cmd.desc}</p>
        <p class="wb-when"><strong>When to use it:</strong> ${cmd.when}</p>
        <div class="wb-nav">
          <button type="button" class="wb-nav-btn" data-wb-step="${prevCmd.name}">← ${prevCmd.name}</button>
          <button type="button" class="wb-nav-btn" data-wb-step="${nextCmd.name}">${nextCmd.name} →</button>
        </div>
      `;

      dock.querySelectorAll(".dock-btn").forEach((b) => {
        const isCurrent = b.dataset.cmdName === cmd.name;
        b.classList.toggle("active", isCurrent);
        b.setAttribute("aria-pressed", String(isCurrent));
      });
    }

    // Build phase-grouped dock once (in-place updates preserve focus!)
    dock.innerHTML = "";
    PHASE_ORDER.forEach((phase) => {
      const group = document.createElement("div");
      group.className = "dock-group";
      const label = document.createElement("span");
      label.className = "dock-label";
      label.textContent = phase;
      group.appendChild(label);

      const pills = document.createElement("div");
      pills.className = "dock-pills";
      COMMANDS.filter((c) => c.cat === phase).forEach((cmd) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dock-btn";
        btn.dataset.cmdName = cmd.name;
        btn.textContent = cmd.name;
        btn.addEventListener("click", () => {
          activeIdx = COMMANDS.findIndex((c) => c.name === cmd.name);
          renderActive();
        });
        pills.appendChild(btn);
      });
      group.appendChild(pills);
      dock.appendChild(group);
    });

    inspector.addEventListener("click", (ev) => {
      const stepBtn = ev.target.closest("[data-wb-step]");
      if (!stepBtn) return;
      const targetIdx = COMMANDS.findIndex((c) => c.name === stepBtn.dataset.wbStep);
      if (targetIdx >= 0) {
        activeIdx = targetIdx;
        renderActive();
      }
    });

    document.querySelectorAll("[data-jump-cmd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetIdx = COMMANDS.findIndex((c) => c.name === btn.dataset.jumpCmd);
        if (targetIdx < 0) return;
        activeIdx = targetIdx;
        renderActive();
        const section = document.getElementById("commands");
        if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
        const dockBtn = dock.querySelector(`.dock-btn[data-cmd-name="${btn.dataset.jumpCmd}"]`);
        if (dockBtn) dockBtn.focus({ preventScroll: true });
      });
    });

    renderActive();
  }

  /* ==========================================================================
     8. Install Tabs, Accordion & Preview Drawers
     ========================================================================== */
  function wirePreviewDrawer(toggleId, drawerId, fetchPath, closedLabel, openLabel) {
    const toggle = document.getElementById(toggleId);
    const drawer = document.getElementById(drawerId);
    if (!toggle || !drawer) return null;

    let fetched = false;

    function setOpen(open) {
      drawer.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? openLabel : closedLabel;
    }

    toggle.addEventListener("click", async () => {
      const nextOpen = !drawer.classList.contains("open");
      setOpen(nextOpen);

      if (nextOpen && !fetched && window.location.protocol !== "file:") {
        fetched = true;
        try {
          const res = await fetch(fetchPath);
          if (res.ok) drawer.textContent = await res.text();
        } catch (e) {}
      }
    });

    return { toggle, drawer, setOpen };
  }

  function initAccordion() {
    document.querySelectorAll("[data-accordion-item]").forEach((item) => {
      const trigger = item.querySelector(".accordion-trigger");
      const body = item.querySelector(".accordion-body");
      const chevron = item.querySelector(".step-chevron");
      if (!trigger || !body) return;

      trigger.addEventListener("click", () => {
        const nextOpen = body.hidden;
        body.hidden = !nextOpen;
        item.classList.toggle("open", nextOpen);
        trigger.setAttribute("aria-expanded", String(nextOpen));
        if (chevron) chevron.textContent = nextOpen ? "−" : "+";
      });
    });
  }

  function initInstallControls() {
    const heroCmd = document.getElementById("hero-install-cmd");
    const heroHint = document.getElementById("hero-install-hint");
    const heroTrust = document.getElementById("hero-trust-note");
    const heroCopyBtn = document.querySelector('[data-copy-target="hero-install-cmd"]');

    const heroDrawer = wirePreviewDrawer(
      "hero-preview-toggle",
      "hero-preview-drawer",
      "./prompts/agent-setup.md",
      "Inspect prompt ▾",
      "Hide prompt ▴"
    );

    const HERO_OPTIONS = {
      prompt: {
        html: `Set up Clarity for me by running this and following the steps it prints: curl -fsSL <span class="code-strip-url">${PROMPT_URL_WBR}</span>`,
        hint: "Paste into Claude Code, Antigravity, Codex, Cursor, Gemini CLI, Copilot, or Grok Build:",
        trust: "Checks Node.js 18+ · Confirms scope first · Never edits app code",
        copyLabel: "Copy prompt",
        stripPrefix: false,
        showPreview: true,
      },
      npx: {
        html: `<span class="code-strip-prefix">$</span>npx skills add ctxswitch/clarity`,
        hint: "Install Clarity into this repository with one command, or add -g for a global install:",
        trust: "Requires Node.js 18+ · Update anytime with npx skills update",
        copyLabel: "Copy",
        stripPrefix: true,
        showPreview: false,
      },
      submodule: {
        html: `<span class="code-strip-prefix">$</span>git submodule add https://github.com/ctxswitch/clarity.git vendor/clarity && node vendor/clarity/skills/clarity/scripts/clarity link --source=vendor/clarity/skills/clarity`,
        hint: "Pin a shared Clarity revision in your repo and link it into detected coding tools:",
        trust: "Requires Node.js 18+ · Recommended for team version pinning",
        copyLabel: "Copy",
        stripPrefix: true,
        showPreview: false,
      },
    };

    document.querySelectorAll("[data-install-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const opt = HERO_OPTIONS[tab.dataset.installTab];
        if (!opt || !heroCmd) return;
        const tablist = tab.closest('[role="tablist"]');
        if (tablist) syncTablistState(tablist, tab);

        heroCmd.innerHTML = opt.html;
        if (heroHint) heroHint.textContent = opt.hint;
        if (heroTrust) heroTrust.textContent = opt.trust;
        if (heroCopyBtn) {
          heroCopyBtn.dataset.stripPrefix = String(opt.stripPrefix);
          heroCopyBtn.dataset.defaultLabel = opt.copyLabel;
          resetCopyButton(heroCopyBtn);
        }
        if (heroDrawer) {
          heroDrawer.toggle.classList.toggle("hidden", !opt.showPreview);
          if (!opt.showPreview) heroDrawer.setOpen(false);
        }
      });
    });

    const termCmd = document.getElementById("term-install-cmd");
    const termHint = document.getElementById("term-install-hint");
    const termCopyBtn = document.querySelector('[data-copy-target="term-install-cmd"]');
    const TERM_OPTIONS = {
      npx: {
        html: `<span class="code-strip-prefix">$</span>npx skills add ctxswitch/clarity`,
        hint: "Auto-detects your coding agents, installs into your project or globally with -g, and tracks revisions in skills-lock.json. Update anytime with npx skills update.",
      },
      submodule: {
        html: `<span class="code-strip-prefix">$</span>git submodule add https://github.com/ctxswitch/clarity.git vendor/clarity && node vendor/clarity/skills/clarity/scripts/clarity link --source=vendor/clarity/skills/clarity`,
        hint: "Pins a shared team version in your repo and links it into detected coding tools.",
      },
    };

    document.querySelectorAll("[data-term-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const opt = TERM_OPTIONS[tab.dataset.termTab];
        if (!opt || !termCmd) return;
        const tablist = tab.closest('[role="tablist"]');
        if (tablist) syncTablistState(tablist, tab);

        termCmd.innerHTML = opt.html;
        if (termHint) termHint.textContent = opt.hint;
        if (termCopyBtn) resetCopyButton(termCopyBtn);
      });
    });

    wirePreviewDrawer(
      "toggle-prompt-preview",
      "prompt-preview-box",
      "../prompts/agent-setup.md",
      "Inspect exact instructions in agent-setup.md ▾",
      "Hide agent-setup.md instructions ▴"
    );
  }

  function initExampleCompare() {
    const lightbox = document.getElementById("ex-lightbox");
    const lbBody = document.getElementById("ex-lightbox-body");
    const lbTitle = document.getElementById("ex-lightbox-title");
    const lbClose = document.getElementById("ex-lightbox-close");
    let returnFocus = null;

    function openLightbox(shots, title) {
      if (!lightbox || !lbBody || !shots || shots.length === 0) return;
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      lbBody.innerHTML = "";
      lbBody.classList.toggle("is-split", shots.length > 1);
      for (const shot of shots) {
        const wrap = document.createElement("div");
        wrap.className = "ex-lightbox-shot";
        if (shot.badge) {
          const tag = document.createElement("span");
          tag.className = `ex-shot-badge ${shot.badgeCls || ""}`.trim();
          tag.textContent = shot.badge;
          wrap.appendChild(tag);
        }
        const img = document.createElement("img");
        img.src = shot.src;
        img.alt = shot.alt || title || "Architecture screenshot";
        wrap.appendChild(img);
        lbBody.appendChild(wrap);
      }
      if (lbTitle) lbTitle.textContent = title || shots[0].alt || "Screenshot preview";
      lightbox.hidden = false;
      requestAnimationFrame(() => lbClose?.focus());
    }

    function closeLightbox() {
      if (!lightbox || lightbox.hidden) return;
      lightbox.hidden = true;
      if (returnFocus && returnFocus.isConnected) returnFocus.focus();
      returnFocus = null;
    }

    if (lightbox) {
      lbClose?.addEventListener("click", closeLightbox);
      lightbox.addEventListener("click", (e) => {
        if (e.target === lightbox) closeLightbox();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !lightbox.hidden) {
          e.preventDefault();
          closeLightbox();
        }
      });
    }

    document.querySelectorAll("[data-compare]").forEach((fig) => {
      const stage = fig.querySelector(".ex-compare-stage");
      const caption = fig.querySelector("[data-compare-caption]");
      const titleEl = fig.querySelector(".ex-compare-title");
      const zoomBtn = fig.querySelector("[data-zoom-trigger]");
      if (!stage) return;

      fig.querySelectorAll("[data-compare-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const mode = btn.dataset.compareMode;
          const tablist = btn.closest('[role="tablist"]');
          if (tablist) syncTablistState(tablist, btn);
          stage.dataset.mode = mode;
          if (caption) {
            const nextCap = stage.getAttribute(`data-caption-${mode}`);
            if (nextCap) caption.textContent = nextCap;
          }
        });
      });

      const describeShot = (shotEl) => {
        const img = shotEl?.querySelector("img");
        if (!img) return null;
        const badgeEl = shotEl.querySelector(".ex-shot-badge");
        const isAfter = shotEl.classList.contains("ex-shot-after");
        return {
          src: img.getAttribute("src"),
          alt: img.alt,
          label: isAfter ? "After" : "Before",
          badge: badgeEl ? badgeEl.textContent.trim() : isAfter ? "After" : "Before",
          badgeCls: badgeEl ? badgeEl.className.replace(/\bex-shot-badge\b/g, "").trim() : "",
        };
      };

      const baseTitle = (titleEl?.textContent || "").trim();
      fig.querySelectorAll(".ex-shot").forEach((shotEl) => {
        const img = shotEl.querySelector("img");
        img?.addEventListener("click", () => {
          const shot = describeShot(shotEl);
          if (shot) openLightbox([shot], baseTitle ? `${baseTitle} — ${shot.label}` : shot.alt);
        });
      });

      zoomBtn?.addEventListener("click", () => {
        const mode = stage.dataset.mode || "before";
        const beforeShot = describeShot(fig.querySelector(".ex-shot-before"));
        const afterShot = describeShot(fig.querySelector(".ex-shot-after"));
        if (mode === "split" && beforeShot && afterShot) {
          openLightbox([beforeShot, afterShot], baseTitle ? `${baseTitle} — Before & After` : "Before & After");
        } else {
          const shot = mode === "after" ? afterShot : beforeShot;
          if (shot) openLightbox([shot], baseTitle ? `${baseTitle} — ${shot.label}` : shot.alt);
        }
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initMobileNav();
    initTablists();
    initCopyButtons();
    initWorkbench();
    initAccordion();
    initInstallControls();
    initExampleCompare();
  });
})();
