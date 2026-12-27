/**
 * Right-hand contextual Inspector & Cmd-K Quick Search for Clarity Visualize.
 */

(function initInspector(root) {
  let showAllCompFiles = false;
  let lastCompName = null;

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function closeBtnHtml() {
    return `<button class="btn icon-btn insp-close-btn" type="button" data-action="close-inspector" aria-label="Close inspector">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
      </svg>
    </button>`;
  }

  function renderFindingsList(findings, model, idx) {
    if (!findings || findings.length === 0) return "";
    return `
      <div class="insp-section">
        <h3>Open Ledger Findings (${findings.length})</h3>
        <div class="link-list">
          ${findings.map((f) => {
            const firstRef = Array.isArray(f.files) && f.files.length > 0 ? String(f.files[0]).split(":")[0] : null;
            const fid = firstRef !== null ? idx.fileIdByPath.get(firstRef) : undefined;
            const sevCls = f.severity === "P0" || f.severity === "P1" ? "danger" : f.severity === "P2" ? "warn" : "accent";
            if (fid !== undefined) {
              return `<button class="link-row" type="button" data-action="open-file" data-val="${fid}" title="${esc(f.title)}">
                <span class="mono">${esc(f.id)}: ${esc(f.title)}</span>
                <span class="tag ${sevCls}">${esc(f.severity || "open")}</span>
              </button>`;
            }
            return `<div class="code-sig"><strong>${esc(f.id)}</strong> [${esc(f.severity || "open")}] ${esc(f.title)}</div>`;
          }).join("")}
        </div>
      </div>`;
  }

  function renderInspector(container, ctx) {
    const { model, idx, view, selected, actions } = ctx;
    if (selected?.type === "component" && selected.id !== lastCompName) {
      lastCompName = selected.id;
      showAllCompFiles = false;
    }

    const parts = [];
    if (!selected) {
      parts.push(renderOverview(model, view, idx));
    } else if (selected.type === "group") {
      parts.push(renderGroupFocus(selected.group, model, idx, view));
    } else if (selected.type === "component") {
      parts.push(renderComponent(idx.compByName.get(selected.id), model, idx, view));
    } else if (selected.type === "file") {
      parts.push(renderFile(model.files[selected.id], model, idx, view));
    } else if (selected.type === "symbol") {
      parts.push(renderSymbol(idx.symById.get(selected.id), model, idx, view));
    }

    container.innerHTML = parts.join("");

    if (selected?.type === "symbol" && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
      const sym = idx.symById.get(selected.id);
      const file = sym ? model.files[sym.fileId] : null;
      const box = container.querySelector("#source-preview");
      if (sym && file && box) {
        const q = new URLSearchParams({ file: file.path, start: String(sym.line), end: String(sym.endLine) });
        fetch(`/api/source?${q}`)
          .then(async (r) => {
            if (!r.ok) {
              let detail = `HTTP ${r.status}`;
              try {
                const body = await r.json();
                if (body?.error) detail = `${detail} — ${body.error}`;
              } catch { /* ignore parse errors */ }
              throw new Error(detail);
            }
            return r.json();
          })
          .then((data) => {
            if (!box.isConnected) return;
            if (!data || !Array.isArray(data.lines)) {
              box.textContent = "Source preview unavailable.";
              return;
            }
            const numbered = data.lines
              .map((line, i) => `${String(data.start + i).padStart(4, " ")} | ${line}`)
              .join("\n");
            box.textContent = data.truncated ? `${numbered}\n  ... (truncated)` : numbered;
          })
          .catch((err) => {
            if (!box.isConnected) return;
            box.textContent = `Source preview unavailable (${err.message}).`;
          });
      }
    }

    container.querySelectorAll("[data-action]").forEach((el) => {
      el.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const act = el.getAttribute("data-action");
        const val = el.getAttribute("data-val");
        if (act === "open-component") actions.openComponent(val);
        else if (act === "open-file") actions.openFile(Number(val));
        else if (act === "trace-symbol") actions.openCallPath(Number(val));
        else if (act === "select-component") actions.selectNode("component", val);
        else if (act === "select-file") actions.selectNode("file", Number(val));
        else if (act === "select-symbol") actions.selectNode("symbol", Number(val));
        else if (act === "close-inspector") actions.closeInspector?.();
        else if (act === "clear-focus") actions.clearGroupFocus?.();
        else if (act === "toggle-all-files") {
          showAllCompFiles = !showAllCompFiles;
          renderInspector(container, ctx);
        } else if (act === "copy") {
          const origLabel = el.getAttribute("data-orig-label") || el.textContent;
          el.setAttribute("data-orig-label", origLabel);
          try {
            if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
              throw new Error("Clipboard unavailable");
            }
            await navigator.clipboard.writeText(val);
            el.textContent = "Copied";
          } catch {
            el.textContent = "Copy failed";
          }
          setTimeout(() => {
            if (el.isConnected) el.textContent = origLabel;
          }, 1100);
        }
      });
    });
  }

  function renderGroupFocus(group, model, idx, view) {
    const memberIds = group?.memberIds || [];
    const kindLabel = group?.kind === "lane" ? (group.standalone ? "Standalone Modules" : "Subsystem") : "Group";
    let totalFiles = 0;
    let totalLoc = 0;
    const rows = [];

    if (view.level === "components") {
      const comps = memberIds
        .map((id) => idx.compByName.get(id))
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const c of comps) {
        totalFiles += c.files || 0;
        totalLoc += c.loc || 0;
        rows.push(`
          <div class="link-row">
            <button class="btn-link mono" type="button" data-action="select-component" data-val="${esc(c.name)}">${esc(c.name)}</button>
            <span class="muted">${c.files} files · ${c.loc.toLocaleString()} LOC</span>
            <button class="btn btn-sm" type="button" data-action="open-component" data-val="${esc(c.name)}">Open</button>
          </div>
        `);
      }
    } else if (view.level === "component") {
      const files = memberIds
        .map((id) => (String(id).startsWith("f:") ? model.files[Number(String(id).slice(2))] : null))
        .filter(Boolean)
        .sort((a, b) => a.path.localeCompare(b.path));
      totalFiles = files.length;
      for (const f of files) {
        totalLoc += f.loc || 0;
        rows.push(`
          <div class="link-row">
            <button class="btn-link mono" type="button" data-action="select-file" data-val="${f.id}">${esc(f.path)}</button>
            <span class="muted">${f.loc} LOC</span>
            <button class="btn btn-sm" type="button" data-action="open-file" data-val="${f.id}">Open</button>
          </div>
        `);
      }
    }

    return `
      <div class="insp-header">
        <div class="insp-header-top">
          <div class="insp-kind">${esc(kindLabel)}</div>
          ${closeBtnHtml()}
        </div>
        <h2 class="insp-title">${esc(group?.label || "Group")}</h2>
        <div class="insp-actions">
          <button class="btn primary" type="button" data-action="clear-focus">Show Full Graph (Esc)</button>
        </div>
      </div>

      <div class="metric-grid">
        <div class="metric-card">
          <div class="metric-val">${memberIds.length}</div>
          <div class="metric-lbl">${view.level === "components" ? "Components" : "Items"}</div>
        </div>
        <div class="metric-card">
          <div class="metric-val">${totalFiles.toLocaleString()}</div>
          <div class="metric-lbl">Source Files</div>
        </div>
        <div class="metric-card">
          <div class="metric-val">${totalLoc.toLocaleString()}</div>
          <div class="metric-lbl">Non-Test LOC</div>
        </div>
      </div>

      ${rows.length > 0 ? `
        <div class="insp-section">
          <h3>Members (${rows.length})</h3>
          <div class="link-list">${rows.join("")}</div>
        </div>
      ` : ""}
    `;
  }

  function renderOverview(model, view, idx) {
    const m = model.meta;
    const vList = [];
    const allOpenFindings = [];
    const seenFindingIds = new Set();

    for (const c of model.components) {
      for (const v of c.violations || []) {
        vList.push({ comp: c.name, file: v.file, line: v.line, detail: v.detail });
      }
      for (const f of c.open_findings || []) {
        if (!seenFindingIds.has(f.id)) {
          seenFindingIds.add(f.id);
          allOpenFindings.push(f);
        }
      }
    }
    const fragEntries = Object.values(model.fragmentation_dirs || {});
    const fragList = fragEntries.slice(0, 10);
    const scopeTitle =
      view.level === "components"
        ? "Repository Architecture"
        : view.level === "component"
          ? `Component View · ${view.compName}`
          : view.level === "file"
            ? "File Symbols View"
            : "Call Path Trace";

    return `
      <div class="insp-header">
        <div class="insp-header-top">
          <div class="insp-kind">${esc(scopeTitle)}</div>
          ${closeBtnHtml()}
        </div>
        <h2 class="insp-title">${esc(m.repo_name)} <span class="tag">${esc(m.scope)}</span></h2>
        <p class="insp-text">Select a node to inspect dependencies, or drill down from components → files → functions → call paths.</p>
      </div>
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${m.components_count}</div><div class="stat-lbl">Components</div></div>
        <div class="stat-card"><div class="stat-val">${m.files_count}</div><div class="stat-lbl">Source Files</div></div>
        <div class="stat-card"><div class="stat-val">${m.symbols_count.toLocaleString()}</div><div class="stat-lbl">Functions &amp; Types</div></div>
        <div class="stat-card"><div class="stat-val">${m.call_edges_count.toLocaleString()}</div><div class="stat-lbl">Call Edges</div></div>
      </div>
      <div class="insp-section">
        <h3>Components (${model.components.length})</h3>
        <div class="link-list">
          ${model.components.map((c) => `<button class="link-row" type="button" data-action="open-component" data-val="${esc(c.name)}">
            <span class="mono">${esc(c.name)}</span>
            <span class="tag ${c.violations.length ? "danger" : c.fragmentation_dirs.length ? "warn" : ""}" title="${c.files} source files, ${c.loc.toLocaleString()} non-test lines of code">${c.files} files · ${c.loc.toLocaleString()} LOC</span>
          </button>`).join("")}
        </div>
      </div>
      ${vList.length ? `
        <div class="insp-section">
          <h3>P0 Violations (${vList.length})</h3>
          <div class="link-list">
            ${vList.map((v) => {
              const fid = idx.fileIdByPath.get(v.file);
              return `<button class="link-row" type="button" data-action="${fid !== undefined ? "open-file" : "open-component"}" data-val="${fid !== undefined ? fid : esc(v.comp)}">
                <span class="mono">${esc(v.file)}:${v.line}</span>
                <span class="tag danger">P0</span>
              </button>`;
            }).join("")}
          </div>
        </div>` : `<div class="insp-section"><h3>Boundary Health</h3><p class="insp-text">Zero unwaived P0 violations in scope.</p></div>`}
      ${renderFindingsList(allOpenFindings, model, idx)}
      ${fragList.length ? `
        <div class="insp-section">
          <h3>Fragmentation Signals (${fragEntries.length})</h3>
          <div class="link-list">
            ${fragList.map((s) => `<button class="link-row" type="button" data-action="open-component" data-val="${esc(s.component)}">
              <span class="mono">${esc(s.dir)}</span>
              <span class="tag warn" title="${s.files} files in fragmented directory">${s.files} files</span>
            </button>`).join("")}
          </div>
        </div>` : ""}
    `;
  }

  function matchImportedSymbol(specifier, targetFileId, idx) {
    if (!specifier || targetFileId === undefined || targetFileId === null) return null;
    const syms = idx.symsByFile.get(targetFileId) || [];
    if (syms.length === 0) return null;
    const clean = String(specifier).trim().replace(/^cargo:/, "");
    const parts = clean.split(/::|\.|\\|\//).filter(Boolean);
    const tail = parts[parts.length - 1];
    if (!tail || tail === "*" || tail === "self") return null;
    return syms.find((s) => s.name === tail) || null;
  }

  function findFilePairCalls(fromFileId, toFileId, idx) {
    const fromSyms = idx.symsByFile.get(fromFileId) || [];
    const pairs = [];
    const seen = new Set();
    for (const s of fromSyms) {
      for (const calleeId of idx.calleesBySym.get(s.id) || []) {
        const callee = idx.symById.get(calleeId);
        if (!callee || callee.fileId !== toFileId) continue;
        const key = `${s.id}=>${callee.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ caller: s, callee });
      }
    }
    return pairs;
  }

  function renderImportTuples(imports, targetFileId, idx) {
    if (!Array.isArray(imports) || imports.length === 0) return "";
    return imports
      .map(([line, spec]) => {
        const sym = matchImportedSymbol(spec, targetFileId, idx);
        const linePrefix = line ? `L${line}` : "imp";
        if (sym) {
          return `<button class="dep-import-row" type="button" data-action="trace-symbol" data-val="${sym.id}" title="${esc(sym.sig || spec)}">
            <span class="dep-line">${esc(linePrefix)}</span>
            <span class="dep-spec">${esc(spec)}</span>
            <span class="tag">${esc(sym.kind)}</span>
          </button>`;
        }
        return `<div class="dep-import-row static" title="${esc(spec)}">
          <span class="dep-line">${esc(linePrefix)}</span>
          <span class="dep-spec">${esc(spec)}</span>
        </div>`;
      })
      .join("");
  }

  function renderFilePairCallRows(fromFileId, toFileId, idx) {
    const calls = findFilePairCalls(fromFileId, toFileId, idx);
    if (calls.length === 0) return "";
    return `<div class="dep-calls-head">Used symbols (${calls.length})</div>
      ${calls
        .map(({ caller, callee }) => {
          const fromLbl = caller.parent ? `${caller.parent}::${caller.name}` : caller.name;
          const toLbl = callee.parent ? `${callee.parent}::${callee.name}` : callee.name;
          return `<button class="dep-import-row" type="button" data-action="trace-symbol" data-val="${callee.id}" title="${esc(callee.sig || toLbl)}">
            <span class="dep-line">call</span>
            <span class="dep-spec">${esc(fromLbl)} → ${esc(toLbl)}</span>
            <span class="tag">${esc(callee.kind)} :${callee.line}</span>
          </button>`;
        })
        .join("")}`;
  }

  function renderComponentEdgeGroup(edge, direction, model, idx) {
    const isOut = direction === "out";
    const peerName = isOut ? edge.to : edge.from;
    const tagCls = edge.forbidden ? "danger" : edge.in_cycle ? "warn" : isOut ? "out" : "in";
    const filePairs = model.file_edges.filter((fe) => {
      const sf = model.files[fe.from];
      const tf = model.files[fe.to];
      return sf && tf && sf.component === edge.from && tf.component === edge.to;
    });
    const unmatched = Array.isArray(edge.unmatched_imports) ? edge.unmatched_imports : [];

    const pairBlocks = filePairs
      .map((fe) => {
        const sf = model.files[fe.from];
        const tf = model.files[fe.to];
        const impHtml = renderImportTuples(fe.imports, tf.id, idx);
        const callHtml = renderFilePairCallRows(sf.id, tf.id, idx);
        return `<div class="dep-edge-block">
          <div class="dep-edge-files">
            <button class="dep-file-link" type="button" data-action="open-file" data-val="${sf.id}" title="${esc(sf.path)}">${esc(sf.path)}</button>
            <span class="dep-arrow">→</span>
            <button class="dep-file-link" type="button" data-action="open-file" data-val="${tf.id}" title="${esc(tf.path)}">${esc(tf.path)}</button>
          </div>
          ${impHtml || `<div class="dep-empty">(${fe.count} import${fe.count === 1 ? "" : "s"})</div>`}
          ${callHtml}
        </div>`;
      })
      .join("");

    const unmatchedByFile = new Map();
    for (const [fid, line, spec] of unmatched) {
      const list = unmatchedByFile.get(fid) || [];
      list.push([line, spec]);
      unmatchedByFile.set(fid, list);
    }
    const unmatchedBlocks = [...unmatchedByFile.entries()]
      .map(([fid, imps]) => {
        const sf = model.files[fid];
        if (!sf) return "";
        return `<div class="dep-edge-block">
          <div class="dep-edge-files">
            <button class="dep-file-link" type="button" data-action="open-file" data-val="${sf.id}" title="${esc(sf.path)}">${esc(sf.path)}</button>
            <span class="dep-arrow">→</span>
            <span class="dep-file-static">${esc(edge.to)}</span>
          </div>
          ${renderImportTuples(imps, null, idx)}
        </div>`;
      })
      .join("");

    return `<details class="dep-group">
      <summary class="dep-summary">
        <span class="dep-summary-left">
          <span class="dep-chevron" aria-hidden="true">▸</span>
          <span class="mono">${isOut ? "→" : "←"} ${esc(peerName)}</span>
        </span>
        <span class="dep-summary-right">
          <span class="tag ${tagCls}">${edge.count} import${edge.count === 1 ? "" : "s"}${edge.forbidden ? " · P0" : edge.in_cycle ? " · cycle" : ""}</span>
          <button class="dep-open-btn" type="button" data-action="open-component" data-val="${esc(peerName)}" title="Open ${esc(peerName)}">Open</button>
        </span>
      </summary>
      <div class="dep-body">
        ${pairBlocks}${unmatchedBlocks || (!pairBlocks ? `<div class="dep-empty">No detailed imports recorded.</div>` : "")}
      </div>
    </details>`;
  }

  function renderFileEdgeGroup(edge, direction, model, idx) {
    const isOut = direction === "out";
    const peer = isOut ? model.files[edge.to] : model.files[edge.from];
    if (!peer) return "";
    const tagCls = edge.forbidden ? "danger" : edge.in_sibling_cycle ? "warn" : isOut ? "out" : "in";
    const impHtml = renderImportTuples(edge.imports, edge.to, idx);
    const callHtml = renderFilePairCallRows(edge.from, edge.to, idx);

    return `<details class="dep-group">
      <summary class="dep-summary">
        <span class="dep-summary-left">
          <span class="dep-chevron" aria-hidden="true">▸</span>
          <span class="dep-title-stack">
            <span class="mono">${isOut ? "→" : "←"} ${esc(peer.name)}</span>
            <span class="link-sub" title="${esc(peer.path)}">${esc(peer.path)}</span>
          </span>
        </span>
        <span class="dep-summary-right">
          <span class="tag ${tagCls}">${edge.count} · ${esc(peer.component)}</span>
          <button class="dep-open-btn" type="button" data-action="open-file" data-val="${peer.id}" title="Open ${esc(peer.path)}">Open</button>
        </span>
      </summary>
      <div class="dep-body">
        ${impHtml || `<div class="dep-empty">(${edge.count} import${edge.count === 1 ? "" : "s"})</div>`}
        ${callHtml}
      </div>
    </details>`;
  }

  function renderComponent(comp, model, idx, view) {
    if (!comp) return "";
    const incoming = model.component_edges.filter((e) => e.to === comp.name);
    const outgoing = model.component_edges.filter((e) => e.from === comp.name);
    const compFiles = model.files
      .filter((f) => f.component === comp.name)
      .sort((a, b) => (b.violations.length - a.violations.length) || (b.loc - a.loc) || a.name.localeCompare(b.name));
    const isCurrentComponent = view.level === "component" && view.compName === comp.name;
    const visibleFiles = showAllCompFiles ? compFiles : compFiles.slice(0, 14);
    const hiddenCount = Math.max(0, compFiles.length - visibleFiles.length);

    const formatLang = window.ClarityGraphModel?.formatLanguageLabel || ((l) => l);
    const compLangs = [...new Set(compFiles.map((f) => f.lang).filter(Boolean))].sort();

    return `
      <div class="insp-header">
        <div class="insp-header-top">
          <div class="insp-kind">Component${compLangs.length ? ` · ${esc(compLangs.map(formatLang).join(", "))}` : ""}</div>
          ${closeBtnHtml()}
        </div>
        <h2 class="insp-title">${esc(comp.name)}</h2>
        ${!isCurrentComponent ? `
          <div class="insp-actions">
            <button class="btn primary" type="button" data-action="open-component" data-val="${esc(comp.name)}">Explore ${comp.files} Files →</button>
          </div>` : ""}
      </div>
      <div class="insp-section">
        <h3>Owns</h3>
        <p class="insp-text">${esc(comp.owns || "—")}</p>
      </div>
      ${comp.must_not_know ? `<div class="insp-section"><h3>Must Not Know</h3><p class="insp-text">${esc(comp.must_not_know)}</p></div>` : ""}
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${comp.files}</div><div class="stat-lbl">Files</div></div>
        <div class="stat-card"><div class="stat-val">${comp.loc.toLocaleString()}</div><div class="stat-lbl">Non-Test LOC</div></div>
      </div>
      ${comp.violations.length ? `
        <div class="insp-section">
          <h3>P0 Violations (${comp.violations.length})</h3>
          <div class="link-list">
            ${comp.violations.map((v) => {
              const fid = idx.fileIdByPath.get(v.file);
              return `<button class="link-row" type="button" data-action="open-file" data-val="${fid}">
                <span class="mono">${esc(v.file)}:${v.line}</span>
                <span class="tag danger">P0</span>
              </button>`;
            }).join("")}
          </div>
        </div>` : ""}
      ${renderFindingsList(comp.open_findings, model, idx)}
      ${comp.fragmentation_dirs.length ? `
        <div class="insp-section">
          <h3>Fragmentation Signals (${comp.fragmentation_dirs.length})</h3>
          ${comp.fragmentation_dirs.map((d) => `<div class="code-sig">${esc(d.dir)}: ${esc(d.reasons.join("; "))}</div>`).join("")}
        </div>` : ""}
      ${comp.rules.length ? `
        <div class="insp-section">
          <h3>Applicable Named Rules</h3>
          ${comp.rules.map((r) => `<p class="insp-text"><strong>${esc(r.name)}:</strong> ${esc(r.statement)}</p>`).join("")}
        </div>` : ""}
      <div class="insp-section">
        <h3>Dependencies (Out: ${outgoing.length} · In: ${incoming.length})</h3>
        <div class="link-list link-list-tall">
          ${outgoing.map((e) => renderComponentEdgeGroup(e, "out", model, idx)).join("")}
          ${incoming.map((e) => renderComponentEdgeGroup(e, "in", model, idx)).join("")}
          ${outgoing.length === 0 && incoming.length === 0 ? `<p class="insp-text">No inter-component imports in scope.</p>` : ""}
        </div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head">
          <h3>Files by Impact (${compFiles.length})</h3>
          ${compFiles.length > 14 ? `<button class="btn-link" type="button" data-action="toggle-all-files">${showAllCompFiles ? "Show top 14" : `Show all (+${hiddenCount} more)`}</button>` : ""}
        </div>
        <div class="link-list">
          ${visibleFiles.map((f) => `<button class="link-row" type="button" data-action="open-file" data-val="${f.id}" title="${esc(f.path)}">
            <span class="link-main">
              <span class="mono">${esc(f.name)}</span>
              <span class="link-sub">${esc(f.path)}</span>
            </span>
            <span class="tag ${f.violations.length ? "danger" : f.in_sibling_cycle ? "warn" : ""}" title="${f.loc} non-test lines of code">${f.violations.length ? `${f.violations.length} P0 · ` : f.in_sibling_cycle ? "cycle · " : ""}${f.loc} LOC</span>
          </button>`).join("")}
        </div>
      </div>
    `;
  }

  function renderFile(file, model, idx, view) {
    if (!file) return "";
    const syms = idx.symsByFile.get(file.id) || [];
    const outEdges = model.file_edges.filter((e) => e.from === file.id);
    const inEdges = model.file_edges.filter((e) => e.to === file.id);
    const frag = model.fragmentation_dirs[file.dir];
    const isCurrentFile = view.level === "file" && view.fileId === file.id;

    const formatLang = window.ClarityGraphModel?.formatLanguageLabel || ((l) => l);

    return `
      <div class="insp-header">
        <div class="insp-header-top">
          <div class="insp-kind">File · ${esc(file.component)}${file.lang ? ` · ${esc(formatLang(file.lang))}` : ""}</div>
          ${closeBtnHtml()}
        </div>
        <h2 class="insp-title">${esc(file.name)}</h2>
        <div class="insp-path">${esc(file.path)}</div>
        <div class="insp-actions">
          ${!isCurrentFile ? `<button class="btn primary" type="button" data-action="open-file" data-val="${file.id}">Explore ${syms.length} Symbols →</button>` : ""}
          <button class="btn" type="button" data-action="copy" data-val="${esc(file.path)}">Copy Path</button>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${file.loc}</div><div class="stat-lbl">Non-Test LOC</div></div>
        <div class="stat-card"><div class="stat-val">${syms.length}</div><div class="stat-lbl">Symbols</div></div>
      </div>
      ${file.violations.length ? `
        <div class="insp-section">
          <h3>P0 Violations (${file.violations.length})</h3>
          ${file.violations.map((v) => `<div class="code-sig">L${v.line}: ${esc(v.detail)}</div>`).join("")}
        </div>` : ""}
      ${renderFindingsList(file.open_findings, model, idx)}
      ${frag ? `<div class="insp-section"><h3>Directory Fragmentation</h3><div class="code-sig">${esc(frag.reasons.join("; "))}</div></div>` : ""}
      <div class="insp-section">
        <h3>Functions &amp; Types (${syms.length})</h3>
        <div class="link-list">
          ${syms.map((s) => {
            const inCount = (idx.callersBySym.get(s.id) || []).length;
            const outCount = (idx.calleesBySym.get(s.id) || []).length;
            const usage = inCount || outCount ? `${inCount} in · ${outCount} out` : "";
            return `<button class="link-row" type="button" data-action="trace-symbol" data-val="${s.id}" title="${esc(s.sig || s.name)}">
              <span class="link-main">
                <span class="mono">${s.parent ? `${esc(s.parent)}::` : ""}${esc(s.name)}</span>
                ${usage ? `<span class="link-sub">${esc(usage)}</span>` : ""}
              </span>
              <span class="tag">${esc(s.kind)} :${s.line}</span>
            </button>`;
          }).join("") || `<p class="insp-text">No top-level symbols extracted.</p>`}
        </div>
      </div>
      <div class="insp-section">
        <h3>Imports (${outEdges.length}) · Imported By (${inEdges.length})</h3>
        <div class="link-list link-list-tall">
          ${outEdges.map((e) => renderFileEdgeGroup(e, "out", model, idx)).join("")}
          ${inEdges.map((e) => renderFileEdgeGroup(e, "in", model, idx)).join("")}
          ${outEdges.length === 0 && inEdges.length === 0 ? `<p class="insp-text">No resolved file imports in scope.</p>` : ""}
        </div>
      </div>
    `;
  }

  function renderSymbol(sym, model, idx, view) {
    if (!sym) return "";
    const file = model.files[sym.fileId];
    const callers = (idx.callersBySym.get(sym.id) || []).map((id) => idx.symById.get(id)).filter(Boolean);
    const callees = (idx.calleesBySym.get(sym.id) || []).map((id) => idx.symById.get(id)).filter(Boolean);
    const locStr = `${file.path}:${sym.line}-${sym.endLine}`;

    return `
      <div class="insp-header">
        <div class="insp-header-top">
          <div class="insp-kind">${esc(sym.kind)} · ${esc(file.component)}</div>
          ${closeBtnHtml()}
        </div>
        <h2 class="insp-title">${sym.parent ? `${esc(sym.parent)}::` : ""}${esc(sym.name)}</h2>
        <div class="insp-path">${esc(locStr)}</div>
        <div class="insp-actions">
          ${view.level !== "callpath" || view.symId !== sym.id
            ? `<button class="btn primary" type="button" data-action="trace-symbol" data-val="${sym.id}">Trace Call Path →</button>`
            : ""}
          ${view.level !== "file" || view.fileId !== file.id
            ? `<button class="btn" type="button" data-action="open-file" data-val="${file.id}">Open File Graph</button>`
            : ""}
          <button class="btn" type="button" data-action="copy" data-val="${esc(locStr)}">Copy Location</button>
        </div>
      </div>
      <div class="insp-section">
        <h3>Signature</h3>
        <div class="code-sig">${esc(sym.sig)}</div>
      </div>
      ${window.location.protocol === "http:" || window.location.protocol === "https:" ? `
        <div class="insp-section">
          <h3>Source (L${sym.line}–${sym.endLine})</h3>
          <pre class="code-sig" id="source-preview" style="margin:0;max-height:240px;overflow:auto;white-space:pre">Loading…</pre>
        </div>` : ""}
      <div class="insp-section">
        <h3>Called By (${callers.length})</h3>
        <div class="link-list">
          ${callers.map((c) => {
            const cf = model.files[c.fileId];
            return `<button class="link-row" type="button" data-action="trace-symbol" data-val="${c.id}" title="${esc(cf.path)}:${c.line}">
              <span class="link-main">
                <span class="mono">← ${c.parent ? `${esc(c.parent)}::` : ""}${esc(c.name)}</span>
                <span class="link-sub">${esc(cf.path)}:${c.line}</span>
              </span>
              <span class="tag in">${esc(c.kind)}</span>
            </button>`;
          }).join("") || `<p class="insp-text">No resolved callers in scope.</p>`}
        </div>
      </div>
      <div class="insp-section">
        <h3>Calls (${callees.length})</h3>
        <div class="link-list">
          ${callees.map((c) => {
            const cf = model.files[c.fileId];
            return `<button class="link-row" type="button" data-action="trace-symbol" data-val="${c.id}" title="${esc(cf.path)}:${c.line}">
              <span class="link-main">
                <span class="mono">→ ${c.parent ? `${esc(c.parent)}::` : ""}${esc(c.name)}</span>
                <span class="link-sub">${esc(cf.path)}:${c.line}</span>
              </span>
              <span class="tag out">${esc(c.kind)}</span>
            </button>`;
          }).join("") || `<p class="insp-text">No resolved outgoing calls in scope.</p>`}
        </div>
      </div>
    `;
  }

  let searchBound = false;
  let searchState = { model: null, idx: null, actions: null };

  function setupSearch(model, idx, actions) {
    searchState = { model, idx, actions };
    const backdrop = document.getElementById("search-modal");
    const input = document.getElementById("search-input");
    const resultsEl = document.getElementById("search-results");
    const statusEl = document.getElementById("search-status");
    let matches = [];
    let activeIdx = 0;
    let returnFocusEl = null;

    function updateActiveVisual() {
      const items = resultsEl.querySelectorAll(".search-item");
      let activeEl = null;
      items.forEach((el, i) => {
        const isAct = i === activeIdx;
        el.classList.toggle("active", isAct);
        el.setAttribute("aria-selected", String(isAct));
        if (isAct) activeEl = el;
      });
      input.setAttribute("aria-activedescendant", activeEl ? activeEl.id : "");
      if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
    }

    function open() {
      returnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      backdrop.hidden = false;
      input.value = "";
      renderList("");
      requestAnimationFrame(() => input.focus());
    }

    function close() {
      if (backdrop.hidden) return;
      backdrop.hidden = true;
      if (returnFocusEl && returnFocusEl.isConnected) {
        returnFocusEl.focus();
      }
      returnFocusEl = null;
    }

    function choose(item) {
      close();
      if (!item || !searchState.actions) return;
      if (item.kind === "component") searchState.actions.openComponent(item.id);
      else if (item.kind === "file") searchState.actions.openFile(item.id);
      else if (item.kind === "symbol") searchState.actions.openCallPath(item.id);
    }

    function renderList(q) {
      const m = searchState.model;
      const iMap = searchState.idx;
      if (!m || !iMap) return;
      const needle = q.trim().toLowerCase();
      matches = [];
      let totalFound = 0;

      for (const c of m.components) {
        if (!needle || c.name.toLowerCase().includes(needle)) {
          totalFound += 1;
          if (matches.length < 30) {
            matches.push({ kind: "component", id: c.name, label: c.name, sub: `${c.files} files · ${c.loc.toLocaleString()} LOC` });
          }
        }
      }
      for (const f of m.files) {
        if (!needle || f.path.toLowerCase().includes(needle) || f.name.toLowerCase().includes(needle)) {
          totalFound += 1;
          if (matches.length < 30) {
            matches.push({ kind: "file", id: f.id, label: f.name, sub: `${f.component} · ${f.path}` });
          }
        }
      }
      if (needle.length >= 2) {
        for (const s of iMap.symList) {
          const full = s.parent ? `${s.parent}::${s.name}` : s.name;
          if (full.toLowerCase().includes(needle)) {
            totalFound += 1;
            if (matches.length < 30) {
              const f = m.files[s.fileId];
              matches.push({ kind: "symbol", id: s.id, label: full, sub: `${f.path}:${s.line}` });
            }
          }
        }
      }

      activeIdx = 0;
      resultsEl.innerHTML =
        matches
          .map(
            (item, i) => `<button class="search-item ${i === 0 ? "active" : ""}" id="search-opt-${i}" type="button" role="option" aria-selected="${i === 0 ? "true" : "false"}" data-idx="${i}">
              <div style="min-width:0"><div class="primary-txt">${esc(item.label)}</div><div class="sub-txt">${esc(item.sub)}</div></div>
              <span class="tag">${esc(item.kind)}</span>
            </button>`,
          )
          .join("") || `<div style="padding:14px;color:var(--text-faint)">No matching components, files, or functions.</div>`;

      if (statusEl) {
        if (needle.length === 1) {
          statusEl.textContent = `${matches.length} shown · type 2+ chars to include functions`;
        } else if (totalFound > matches.length) {
          statusEl.textContent = `Showing ${matches.length} of ${totalFound} matches`;
        } else {
          statusEl.textContent = `${matches.length} ${matches.length === 1 ? "result" : "results"}${!needle ? " · type 2+ chars for functions" : ""}`;
        }
      }

      input.setAttribute("aria-activedescendant", matches.length ? "search-opt-0" : "");

      resultsEl.querySelectorAll(".search-item").forEach((el) => {
        el.addEventListener("click", () => choose(matches[Number(el.getAttribute("data-idx"))]));
      });
    }

    if (!searchBound) {
      searchBound = true;
      input.addEventListener("input", () => renderList(input.value));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          activeIdx = Math.min(activeIdx + 1, Math.max(0, matches.length - 1));
          updateActiveVisual();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          activeIdx = Math.max(activeIdx - 1, 0);
          updateActiveVisual();
        } else if (e.key === "Enter") {
          e.preventDefault();
          choose(matches[activeIdx]);
        }
      });
      backdrop.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "Tab") {
          // Keep keyboard focus trapped inside search modal
          const focusables = [input, ...resultsEl.querySelectorAll(".search-item")];
          const idxNow = focusables.indexOf(document.activeElement);
          if (e.shiftKey && idxNow <= 0) {
            e.preventDefault();
            focusables[focusables.length - 1]?.focus();
          } else if (!e.shiftKey && idxNow === focusables.length - 1) {
            e.preventDefault();
            focusables[0]?.focus();
          }
        }
      });
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) close();
      });
    }

    return { open, close, isOpen: () => !backdrop.hidden };
  }

  root.ClarityInspector = { renderInspector, setupSearch };
})(window);
