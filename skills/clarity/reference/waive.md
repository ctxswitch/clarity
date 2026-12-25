# Clarity Waive

Record an intentional, user-confirmed architectural exception in `.clarity/boundaries.json` so future `clarity check`, `clarity review`, `clarity audit`, and `clarity dissect` runs stop re-flagging it.

## When a waiver is appropriate

- The user explicitly confirmed a deliberate trade-off (e.g., tolerating a temporary cross-boundary edge until a planned migration, or keeping a deliberate exception to a named rule).
- A concrete external constraint prevents the ideal boundary right now.

Never add a waiver on your own to bypass a real `P0`/`P1` finding or silence a failing check.

## How to record a waiver

Run:

```bash
<skill-dir>/scripts/clarity waive \
  --rule "<rule or category, e.g. forbid_imports | ownership>" \
  --target "<file path or glob>" \
  --reason "<who/why: concrete rationale>" \
  [--match "<optional substring filter>"] \
  [--revisit "<condition for revisiting>"] \
  [--finding "<ledger ID, e.g. C4>"]
```

This adds a `W<n>` entry to `waivers` in `.clarity/boundaries.json` and, when `--finding` is supplied, transitions that finding to `waived` in `.clarity/ledger.json` with the same reason.

Keep waivers narrow: scope `--target` to the specific file or path, never `"**"`, and prefer a specific rule over `"*"`. Run `clarity doctor` periodically to prune waivers that are no longer needed.
