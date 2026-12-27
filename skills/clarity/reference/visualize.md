# Clarity Visualize

Start a lightweight local loopback HTTP server (`127.0.0.1`) serving the static viewer inside `<skill-dir>/viewer/` with live repository graph data, one-click refresh, and on-demand source previews—no HTML regeneration and zero external dependencies.

## Step 1: Start the local viewer server

Emit a short one-line progress note, then launch `clarity visualize` as a background process (note that binding a local loopback port on `127.0.0.1` requires local loopback access if running inside a strict network sandbox):

```bash
# Whole repository (default port 4173, falls back to an available port automatically):
<skill-dir>/scripts/clarity visualize

# Scoped to specific component(s) or path(s):
<skill-dir>/scripts/clarity visualize <target>...

# Optional: specify port or auto-open browser:
<skill-dir>/scripts/clarity visualize --port 4173 --open

# Optional: export a static .clarity/graph.js snapshot without starting a server:
<skill-dir>/scripts/clarity visualize --no-serve
```

## Step 2: Share the local URL and interaction guide

Return:
1. The live local URL (e.g. `http://127.0.0.1:4173/`).
2. Compact summary (`components`, `files`, `symbols`, `call edges`, `P0 violations`, `cycles`, `fragmentation signals`).
3. Brief interaction guide:
   - **Click** any component, file, or function to highlight incoming/outgoing edges and inspect ownership, violations, source preview, and links in the right panel.
   - **Double-click** to drill down: **Components → Files (with external boundary pills) → File Symbols → Multi-hop Call Path Trace** (`1`/`2`/`3` hop depth toggle).
   - Use the **Languages** menu in the top bar to filter multi-language repos down to one or more languages (persisted in the URL hash as `lang=`).
   - Press **`/`** or **`⌘K`** to jump to any component, file, or function; click **Refresh** in the top bar after editing code to re-scan live.
