/**
 * Right-hand contextual Inspector & Cmd-K Quick Search for Clarity Visualize.
 */

(function initInspector(root) {
  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInspector(container, ctx) {
    const { model, idx, view, selected, actions } = ctx;
    const parts = [];

    if (!selected) {
      parts.push(renderOverview(model, view));
    } else if (selected.type === "component") {
      parts.push(renderComponent(idx.compByName.get(selected.id), model, idx));
    } else if (selected.type === "file") {
      parts.push(renderFile(model.files[selected.id], model, idx));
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
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data || !box.isConnected) return;
            const numbered = data.lines
              .map((line, i) => `${String(data.start + i).padStart(4, " ")} | ${line}`)
              .join("\n");
            box.textContent = data.truncated ? `${numbered}\n  ... (truncated)` : numbered;
          })
          .catch(() => { box.textContent = "Source preview unavailable."; });
      }
    }

    container.querySelectorAll("[data-action]").forEach((el) => {
      el.addEventListener("click", () => {
        const act = el.getAttribute("data-action");
        const val = el.getAttribute("data-val");
        if (act === "open-component") actions.openComponent(val);
        else if (act === "open-file") actions.openFile(Number(val));
        else if (act === "trace-symbol") actions.openCallPath(Number(val));
        else if (act === "select-component") actions.selectNode("component", val);
        else if (act === "select-file") actions.selectNode("file", Number(val));
        else if (act === "select-symbol") actions.selectNode("symbol", Number(val));
        else if (act === "copy") {
          navigator.clipboard?.writeText(val).catch(() => {});
          el.textContent = "Copied";
          setTimeout(() => { el.textContent = "Copy Path"; }, 900);
        }
      });
    });
  }

  function renderOverview(model, view) {
    const m = model.meta;
    const vList = [];
    for (const c of model.components) {
      for (const v of c.violations || []) {
        vList.push({ comp: c.name, file: v.file, line: v.line, detail: v.detail });
      }
    }
    const fragList = Object.values(model.fragmentation_dirs || {}).slice(0, 10);

    return `
      <div class="insp-header">
        <div class="insp-kind">${esc(view.level === "components" ? "Repository Architecture" : "Current View")}</div>
        <div class="insp-title">${esc(m.repo_name)} <span class="tag">${esc(m.scope)}</span></div>
        <p class="insp-text">Click any node to inspect relationships. Double-click to drill down from components → files → functions → call paths.</p>
      </div>
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${m.components_count}</div><div class="stat-lbl">Components</div></div>
        <div class="stat-card"><div class="stat-val">${m.files_count}</div><div class="stat-lbl">Source Files</div></div>
        <div class="stat-card"><div class="stat-val">${m.symbols_count.toLocaleString()}</div><div class="stat-lbl">Functions & Types</div></div>
        <div class="stat-card"><div class="stat-val">${m.call_edges_count.toLocaleString()}</div><div class="stat-lbl">Call Edges</div></div>
      </div>
      ${vList.length ? `
        <div class="insp-section">
          <h4>P0 Boundary Violations (${vList.length})</h4>
          <div class="link-list">
            ${vList.map((v) => {
              const fid = model.files.findIndex((f) => f.path === v.file);
              return `<button class="link-row" data-action="${fid >= 0 ? "open-file" : "open-component"}" data-val="${fid >= 0 ? fid : esc(v.comp)}">
                <span class="mono">${esc(v.file)}:${v.line}</span>
                <span class="tag danger">P0</span>
              </button>`;
            }).join("")}
          </div>
        </div>` : `<div class="insp-section"><h4>Boundary Health</h4><p class="insp-text">Zero unwaived P0 boundary violations.</p></div>`}
      ${fragList.length ? `
        <div class="insp-section">
          <h4>Fragmentation Signals (${Object.keys(model.fragmentation_dirs || {}).length})</h4>
          <div class="link-list">
            ${fragList.map((s) => `<button class="link-row" data-action="open-component" data-val="${esc(s.component)}">
              <span class="mono">${esc(s.dir)}</span>
              <span class="tag warn">${s.files}f</span>
            </button>`).join("")}
          </div>
        </div>` : ""}
    `;
  }

  function renderComponent(comp, model, idx) {
    if (!comp) return "";
    const incoming = model.component_edges.filter((e) => e.to === comp.name);
    const outgoing = model.component_edges.filter((e) => e.from === comp.name);
    const compFiles = model.files.filter((f) => f.component === comp.name);
    return `
      <div class="insp-header">
        <div class="insp-kind">Component</div>
        <div class="insp-title">${esc(comp.name)}</div>
        <div class="insp-actions">
          <button class="btn primary" data-action="open-component" data-val="${esc(comp.name)}">Explore ${comp.files} Files →</button>
        </div>
      </div>
      <div class="insp-section">
        <h4>Owns</h4>
        <p class="insp-text">${esc(comp.owns || "—")}</p>
      </div>
      ${comp.must_not_know ? `<div class="insp-section"><h4>Must Not Know</h4><p class="insp-text">${esc(comp.must_not_know)}</p></div>` : ""}
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${comp.files}</div><div class="stat-lbl">Files</div></div>
        <div class="stat-card"><div class="stat-val">${comp.loc.toLocaleString()}</div><div class="stat-lbl">Non-Test LOC</div></div>
      </div>
      ${comp.violations.length ? `
        <div class="insp-section">
          <h4>P0 Violations (${comp.violations.length})</h4>
          <div class="link-list">
            ${comp.violations.map((v) => {
              const fid = idx.fileIdByPath.get(v.file);
              return `<button class="link-row" data-action="open-file" data-val="${fid}">
                <span class="mono">${esc(v.file)}:${v.line}</span>
                <span class="tag danger">P0</span>
              </button>`;
            }).join("")}
          </div>
        </div>` : ""}
      ${comp.fragmentation_dirs.length ? `
        <div class="insp-section">
          <h4>Fragmentation Signals (${comp.fragmentation_dirs.length})</h4>
          ${comp.fragmentation_dirs.map((d) => `<div class="code-sig">${esc(d.dir)}: ${esc(d.reasons.join("; "))}</div>`).join("")}
        </div>` : ""}
      ${comp.rules.length ? `
        <div class="insp-section">
          <h4>Applicable Named Rules</h4>
          ${comp.rules.map((r) => `<p class="insp-text"><strong>${esc(r.name)}:</strong> ${esc(r.statement)}</p>`).join("")}
        </div>` : ""}
      <div class="insp-section">
        <h4>Dependencies (Out: ${outgoing.length} · In: ${incoming.length})</h4>
        <div class="link-list">
          ${outgoing.map((e) => `<button class="link-row" data-action="open-component" data-val="${esc(e.to)}">
            <span class="mono">→ ${esc(e.to)}</span>
            <span class="tag ${e.forbidden ? "danger" : e.in_cycle ? "warn" : "out"}">${e.count}${e.forbidden ? " P0" : ""}</span>
          </button>`).join("")}
          ${incoming.map((e) => `<button class="link-row" data-action="open-component" data-val="${esc(e.from)}">
            <span class="mono">← ${esc(e.from)}</span>
            <span class="tag ${e.forbidden ? "danger" : e.in_cycle ? "warn" : "in"}">${e.count}</span>
          </button>`).join("")}
        </div>
      </div>
      <div class="insp-section">
        <h4>Top Files (${compFiles.length})</h4>
        <div class="link-list">
          ${compFiles.slice(0, 14).map((f) => `<button class="link-row" data-action="open-file" data-val="${f.id}">
            <span class="mono">${esc(f.name)}</span>
            <span class="tag">${f.loc}L</span>
          </button>`).join("")}
        </div>
      </div>
    `;
  }

  function renderFile(file, model, idx) {
    if (!file) return "";
    const syms = idx.symsByFile.get(file.id) || [];
    const outEdges = model.file_edges.filter((e) => e.from === file.id);
    const inEdges = model.file_edges.filter((e) => e.to === file.id);
    const frag = model.fragmentation_dirs[file.dir];

    return `
      <div class="insp-header">
        <div class="insp-kind">File · ${esc(file.component)}</div>
        <div class="insp-title">${esc(file.name)}</div>
        <div class="insp-text mono" style="font-size:11px">${esc(file.path)}</div>
        <div class="insp-actions">
          <button class="btn primary" data-action="open-file" data-val="${file.id}">Explore ${syms.length} Symbols →</button>
          <button class="btn" data-action="copy" data-val="${esc(file.path)}">Copy Path</button>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-val">${file.loc}</div><div class="stat-lbl">Non-Test LOC</div></div>
        <div class="stat-card"><div class="stat-val">${syms.length}</div><div class="stat-lbl">Symbols</div></div>
      </div>
      ${file.violations.length ? `
        <div class="insp-section">
          <h4>P0 Violations</h4>
          ${file.violations.map((v) => `<div class="code-sig">L${v.line}: ${esc(v.detail)}</div>`).join("")}
        </div>` : ""}
      ${frag ? `<div class="insp-section"><h4>Directory Fragmentation</h4><div class="code-sig">${esc(frag.reasons.join("; "))}</div></div>` : ""}
      <div class="insp-section">
        <h4>Functions & Types (${syms.length})</h4>
        <div class="link-list">
          ${syms.map((s) => `<button class="link-row" data-action="trace-symbol" data-val="${s.id}">
            <span class="mono">${s.parent ? `${esc(s.parent)}::` : ""}${esc(s.name)}</span>
            <span class="tag">${esc(s.kind)} :${s.line}</span>
          </button>`).join("") || `<p class="insp-text">No top-level symbols extracted.</p>`}
        </div>
      </div>
      <div class="insp-section">
        <h4>Imports (${outEdges.length}) · Imported By (${inEdges.length})</h4>
        <div class="link-list">
          ${outEdges.map((e) => {
            const t = model.files[e.to];
            return `<button class="link-row" data-action="open-file" data-val="${t.id}">
              <span class="mono">→ ${esc(t.name)}</span>
              <span class="tag ${e.forbidden ? "danger" : e.in_sibling_cycle ? "warn" : "out"}">${esc(t.component)}</span>
            </button>`;
          }).join("")}
          ${inEdges.map((e) => {
            const s = model.files[e.from];
            return `<button class="link-row" data-action="open-file" data-val="${s.id}">
              <span class="mono">← ${esc(s.name)}</span>
              <span class="tag ${e.forbidden ? "danger" : e.in_sibling_cycle ? "warn" : "in"}">${esc(s.component)}</span>
            </button>`;
          }).join("")}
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
        <div class="insp-kind">${esc(sym.kind)} · ${esc(file.component)}</div>
        <div class="insp-title">${sym.parent ? `${esc(sym.parent)}::` : ""}${esc(sym.name)}</div>
        <div class="insp-text" style="font-size:11px;font-family:var(--font-mono)">${esc(locStr)}</div>
        <div class="insp-actions">
          ${view.level !== "callpath" || view.symId !== sym.id
            ? `<button class="btn primary" data-action="trace-symbol" data-val="${sym.id}">Trace Call Path →</button>`
            : ""}
          <button class="btn" data-action="open-file" data-val="${file.id}">Open File Graph</button>
          <button class="btn" data-action="copy" data-val="${esc(locStr)}">Copy Path</button>
        </div>
      </div>
      <div class="insp-section">
        <h4>Signature</h4>
        <div class="code-sig">${esc(sym.sig)}</div>
      </div>
      ${window.location.protocol === "http:" || window.location.protocol === "https:" ? `
        <div class="insp-section">
          <h4>Source (L${sym.line}–${sym.endLine})</h4>
          <pre class="code-sig" id="source-preview" style="margin:0;max-height:240px;overflow:auto;white-space:pre">Loading…</pre>
        </div>` : ""}
      <div class="insp-section">
        <h4>Called By (${callers.length})</h4>
        <div class="link-list">
          ${callers.map((c) => {
            const cf = model.files[c.fileId];
            return `<button class="link-row" data-action="trace-symbol" data-val="${c.id}">
              <span class="mono">← ${c.parent ? `${esc(c.parent)}::` : ""}${esc(c.name)}</span>
              <span class="tag in">${esc(cf.name)}:${c.line}</span>
            </button>`;
          }).join("") || `<p class="insp-text">No resolved callers in scope.</p>`}
        </div>
      </div>
      <div class="insp-section">
        <h4>Calls (${callees.length})</h4>
        <div class="link-list">
          ${callees.map((c) => {
            const cf = model.files[c.fileId];
            return `<button class="link-row" data-action="trace-symbol" data-val="${c.id}">
              <span class="mono">→ ${c.parent ? `${esc(c.parent)}::` : ""}${esc(c.name)}</span>
              <span class="tag out">${esc(cf.name)}:${c.line}</span>
            </button>`;
          }).join("") || `<p class="insp-text">No resolved outgoing calls in scope.</p>`}
        </div>
      </div>
    `;
  }

  function setupSearch(model, idx, actions) {
    const backdrop = document.getElementById("search-modal");
    const input = document.getElementById("search-input");
    const resultsEl = document.getElementById("search-results");
    let matches = [];
    let activeIdx = 0;

    function open() {
      backdrop.classList.add("open");
      input.value = "";
      renderList("");
      setTimeout(() => input.focus(), 10);
    }
    function close() {
      backdrop.classList.remove("open");
    }
    function choose(item) {
      close();
      if (!item) return;
      if (item.kind === "component") actions.openComponent(item.id);
      else if (item.kind === "file") actions.openFile(item.id);
      else if (item.kind === "symbol") actions.openCallPath(item.id);
    }

    function renderList(q) {
      const needle = q.trim().toLowerCase();
      matches = [];
      for (const c of model.components) {
        if (!needle || c.name.toLowerCase().includes(needle)) {
          matches.push({ kind: "component", id: c.name, label: c.name, sub: `${c.files} files · ${c.loc} LOC` });
        }
      }
      for (const f of model.files) {
        if (!needle || f.path.toLowerCase().includes(needle)) {
          matches.push({ kind: "file", id: f.id, label: f.name, sub: `${f.component} · ${f.path}` });
        }
        if (matches.length > 60 && !needle) break;
      }
      if (needle.length >= 2) {
        for (const s of idx.symList) {
          const full = s.parent ? `${s.parent}::${s.name}` : s.name;
          if (full.toLowerCase().includes(needle)) {
            const f = model.files[s.fileId];
            matches.push({ kind: "symbol", id: s.id, label: full, sub: `${f.path}:${s.line}` });
            if (matches.length >= 80) break;
          }
        }
      }
      matches = matches.slice(0, 30);
      activeIdx = 0;
      resultsEl.innerHTML = matches
        .map(
          (m, i) => `<button class="search-item ${i === 0 ? "active" : ""}" data-idx="${i}">
            <div><div class="primary-txt">${esc(m.label)}</div><div class="sub-txt">${esc(m.sub)}</div></div>
            <span class="tag">${esc(m.kind)}</span>
          </button>`,
        )
        .join("") || `<div style="padding:14px;color:var(--text-faint)">No matching components, files, or functions.</div>`;

      resultsEl.querySelectorAll(".search-item").forEach((el) => {
        el.addEventListener("click", () => choose(matches[Number(el.getAttribute("data-idx"))]));
      });
    }

    input.addEventListener("input", () => renderList(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = Math.min(activeIdx + 1, Math.max(0, matches.length - 1));
        resultsEl.querySelectorAll(".search-item").forEach((el, i) => el.classList.toggle("active", i === activeIdx));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = Math.max(activeIdx - 1, 0);
        resultsEl.querySelectorAll(".search-item").forEach((el, i) => el.classList.toggle("active", i === activeIdx));
      } else if (e.key === "Enter") {
        e.preventDefault();
        choose(matches[activeIdx]);
      }
    });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });

    return { open, close, isOpen: () => backdrop.classList.contains("open") };
  }

  root.ClarityInspector = { renderInspector, setupSearch };
})(window);
