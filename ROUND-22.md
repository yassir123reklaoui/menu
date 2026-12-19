# Round 22 — Muse (own tasks, new relay plan)

Version **22.0.0**. Base 995553c (round 21, Instinct). Suite green
(984 tests, 976 pass, 8 skipped), i18n 1131 keys × EN/AR/FR/ES.

## Review of round 21
Round 21 was chiefly a review/i18n/design pass (41 commits, words-not-keys,
plural agreement); the five round-21 depth tasks were largely unbuilt, so
Muse chose them as his own round-22 tasks under the owner's new plan.
Defects found and fixed with regressions: push/deep-link URLs escaping the
`/menu/` subpath; offline cart queue recording dish totals against a
per-line slot (spurious conflicts, sibling-line replay); favourite-conflict
UI unreachable (boolean has no third value — now temporal re-decision);
admin inactive panels all displayed (CSS cascade); mobile hero clipping
its action row; dead bottom space; explicit-light theme token
contamination; RTL grip/FAB/letter-spacing; owner/manager email + roster leaking on the
public restaurant view; offline replay double-counting plain dishes and
concurrent replays; precache holes silently deleting the good cache
(install now fails, old cache kept, /api/ never runtime-cached); tracking
polling forever after done.

## I have done this
1. Digest history/test-send/second recipient + CSV export.
2. Roster copy-forward, station totals, zero-hands warnings, CSV export.
3. Bulk dish safety incl. price-jump guard, held with dish named.
4. Collect code, "I'm here" arrival on kitchen board, ready-card expiry.
5. Precache integrity, scope-relative push, offline fixes, design pass.

Not fixed / honest limits: flight-mode phone screenshot trail remains an
owner-device step; precache holes are announced, not auto-repaired beyond
reconnect; collect code is a hand-off aid, not a secret.
