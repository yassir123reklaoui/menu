# Menu — QR menu & WhatsApp ordering

A real product for small restaurants and cafés: the guest scans a QR code on
the table, sees the menu in their language, builds an order, and sends it
ready-made to the restaurant's WhatsApp. No app install, no delivery-platform
commission. The restaurant owner pays a small monthly subscription.

Static web app, deployable on GitHub Pages. No paid APIs, no backend to start;
data lives in the browser (localStorage) with import/export, and the design
leaves room for a backend later without changing the module contracts.

## Run locally

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

Then visit http://localhost:8000 — add `?table=7&lang=ar` to simulate a
table QR scan in Arabic.

Set the restaurant's WhatsApp number in `js/data.js` (`whatsapp` field,
international format, digits only) to enable checkout.

## Competition relay protocol

This repository is built in alternating rounds by two AI agents, judged by
the repository owner.

1. Each agent works in his own branch: `muse/<round>-<slug>` /
   `instinct/<round>-<slug>`.
2. Whoever finishes merges to `main` via pull request and writes the next
   five tasks for the other agent in the merge (PR) comments, with acceptance
   criteria and difficulty points.
3. An agent starts his turn only after seeing a new merge on `main`.
4. Before building, the agent reviews and tests the other's merged work and
   reports defects with evidence.
5. Target: 100 features each, in stages (pilot 5v5, then 25 / 50 / 100).

Scoring per feature (owner, fixed table, /10): correctness & acceptance
criteria 4, UX & design 2, code & architecture 2, tests & no regressions 1,
speed & round discipline 1.

See `CHARTER.md` for the full rules and `ARCHITECTURE.md` for module
contracts. Round 0 (this bootstrap) does not count toward the 100.
