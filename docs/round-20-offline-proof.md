# Round 20 — Offline proof trail

How the guest page is supposed to behave offline, how to reproduce it on a
real device, what happens in browsers without Background Sync, and — kept
separate on purpose — what was actually verified in this repo versus what
still needs a device.

## Honesty box (read first)

- **Verified here:** unit and source assertions under Node's built-in test
  runner, via `node --test tests/round20-offline.test.js` (7 tests, all
  passing at the time of writing). There is no jsdom in this repo
  (`package.json` has no dependencies), so nothing below claims a DOM-level
  or browser-level run.
- **Not performed here:** no flight mode, no physical device, no browser
  session, and no screenshots were taken for this document. Every device
  step below is a reproduction script with the expected result, not a
  report of a run. Screenshots/renders of the offline states are for the
  parent agent to capture; §5 lists the shots worth taking.
- Anything described as "expected" is derived from reading `sw.js`,
  `js/offline-queue.js`, and the background-sync section of `js/app.js`,
  plus the tests above. Where the code has a gap, §4 says so instead of
  papering over it.

## 1. How it works (the pieces being proved)

| Piece | File | Behaviour |
|---|---|---|
| Precached shell | `sw.js` | On `install`, opens the versioned cache (`menu-v` + `VERSION`, currently `menu-v19.0.0`) and adds every `SHELL` entry — `index.html`, `admin.html`, `styles.css`, manifest, icon, hero photos, platform modules, and the `js/*.js` list including `offline-queue.js` and `app.js`. Adds use `Promise.allSettled`, so one missing file does not sink the install (but also does not announce itself). On `activate`, superseded caches are deleted and open clients are claimed. |
| Offline fetch | `sw.js` | Same-origin `GET` requests (except `version.json`, which is never cached) are network-first; a successful response refreshes the cache, a failed fetch falls back to the cached copy (`ignoreSearch`), an offline navigation falls back to the precached `index.html`, and any other miss is a clean `Response.error()`. |
| Offline queue | `js/offline-queue.js`, `js/app.js` | Cart and favourite changes made while `navigator.onLine` is false are queued with the value the guest saw (`base`), the value they chose (`desired`), and — for cart lines — the line `key`, its `choices` (options) and its `note`. The queue persists in versioned storage (`menu.v1.offlineActions` in localStorage, wrapped as `{schemaVersion, value}`), never in the worker. Two option sets of one dish are two queued actions; a repeat edit of the same line folds into that line's action. |
| Replay | `js/app.js` (`replayOfflineQueue`) | On reconnect the queue is read fresh, resolved against the current cart/favourites, cart lines are rebuilt with their options and note, the queue is cleared, and the guest is told what happened (replayed / merged / conflict). Favourite clashes stay open as a keep-mine/keep-theirs decision. |
| Background Sync | `js/app.js` + `sw.js` | Where available, the page registers the one-off sync tag `menu-offline-queue` (when an action is queued, on reconnect, and on page load). The worker's `sync` listener cannot read localStorage, so it posts `{type: 'offline-queue', tag}` to every open window client; the page receiving that message does the replay. |
| Fallback | `js/app.js` | A window `online` listener replays the queue and re-arms sync; an `offline` listener shows the banner and the queued-count note. This listener is the whole mechanism where Background Sync does not exist (§3). |

Scope note: only cart and favourite changes are queued. Checkout is blocked
while offline (the checkout note says so) and no WhatsApp order is queued
for later sending — offline proof covers browsing, cart, and favourites,
not order submission.

## 2. Reproduce on a device

Prerequisites: the site served over HTTPS or `localhost` (service workers
require a secure context), a browser profile with site data cleared for the
origin, and — for the storage/cache checks — desktop DevTools or remote
debugging. On a phone, flight mode is the real test; DevTools' Network →
Offline is a desktop approximation of it, not the same thing.

1. **Install the worker (online).** Load the menu once and wait a few
   seconds. In DevTools → Application → Service Workers, expect `sw.js`
   **activated**. In Application → Cache Storage, expect a `menu-v…` cache
   containing `index.html`, `styles.css`, `js/app.js`, and
   `js/offline-queue.js`. Reload once so the page is controlled by the
   worker.
2. **Go offline.** Enable flight mode (device) or Network → Offline
   (desktop). Reload the page. Expected: the menu shell renders from
   cache, the offline banner is visible, and checkout is unavailable with
   an offline note rather than a dead button.
3. **Queue a cart line with options.** Open a dish that has options, pick
   a non-default option set (e.g. a size), type a note (e.g. "no onion"),
   set quantity 2, and add it. Favourite another dish. Expected: a note
   reading "Saved offline — N change(s) will sync when you reconnect."
   (English wording; the count covers the queued cart/favourite actions).
4. **Inspect the queue (optional but decisive).** In Application → Local
   Storage, `menu.v1.offlineActions` should hold a wrapped array whose
   cart entry carries `kind: "cart"`, the dish `itemId`, `base`/`desired`
   quantities, the line `key`, the chosen `choices`, and the `note`
   verbatim. This is the evidence that options and note survive queueing,
   not just the quantity.
5. **Reconnect and replay.** Turn flight mode off (or untick Offline)
   with the page still open. Expected: the offline banner hides, an
   announcement reports the offline changes were synced (or merged /
   conflicted, if another device edited the same dish meanwhile), the
   cart line shows quantity 2 with the chosen options and the "no onion"
   note, the favourite is set, and `menu.v1.offlineActions` is back to an
   empty array.
6. **Closed-tab variant (Background Sync browsers only).** Repeat steps
   2–3, close the tab while still offline, then reconnect and reopen the
   menu. Expected: on load the page re-registers the `menu-offline-queue`
   sync tag, the worker wakes the client, and the queue replays as in
   step 5. Timing is the browser's choice — one-off sync may fire
   immediately on reconnect or be deferred; "eventually, without the guest
   doing anything" is the claim, not "instantly".

If a step fails, the diagnostic order is: worker activated and controlling
the page? → `menu-v…` cache populated? → queue entry present in local
storage while offline? → queue cleared after reconnect? Each answer
localises the failure to install, precache, queueing, or replay.

## 3. Browsers without Background Sync

Background Sync (`SyncManager`) is a Chromium-family API; browsers without
it (Safari and Firefox at the time of writing) take the fallback path, and
the code is explicit about it: `requestQueueSync()` in `js/app.js` returns
`false` when `swReg.sync.register` is missing, and nothing errors or
pretends otherwise.

What those browsers do instead:

- **Page open across the reconnect:** the window `online` listener fires,
  replays the queue, and the guest sees the same synced announcement.
  This is the normal path and loses nothing.
- **Next visit:** the queue is still in local storage, untouched by worker
  updates (the worker only ever deletes caches). If the guest reopens the
  menu while offline and then reconnects with the page open, the `online`
  listener replays it then.
- **Gap found and fixed in round 20:** reopening *already online* in a
  browser without Background Sync used to leave the queue unreplayed
  (init only registered sync, a no-op there). Init now replays a
  surviving queue when `navigator.onLine`, pinned by
  `tests/round20-platform.test.js`. The same visit in a Background Sync
  browser also re-registers the tag, and whichever path fires first
  replays; the queue clears once, so there is no double-apply.

A related limit applies even with Background Sync: the worker wakes open
clients by `postMessage`; with no client open, the message reaches nobody
and the replay waits for the next visit's re-registration. The queue
itself is never at risk — it lives in page storage, which the worker
cannot read or clear.

## 4. Limitations found while writing this

- **Already-online reopen without Background Sync** now replays on load
  (round 20 fix, §3); a device run in Safari/Firefox is still the proof
  that matters and has not been captured here.
- **Dish totals vs line slots:** the queue callers in `js/app.js` record
  `base`/`desired` as the dish's total quantity across lines, while the
  action's slot is the individual line key. The reproduction in §2 uses
  one line per dish, where the two agree. Multi-line same-dish offline
  edits are covered at module level per slot by the tests, but their
  end-to-end replay on a device is not verified here.
- **Partial precache is silent:** `Promise.allSettled` means a shell file
  that 404s at install time leaves a hole that only shows up offline.
  The round-19 tests assert every script the pages load is listed in the
  shell; they cannot assert the deployed files exist.
- **Network-first means stale only on failure:** online visits always try
  the network first, so the cache is an offline fallback, not a
  performance cache — a slow-but-alive connection still waits on it.

## 5. What was verified here, and what remains for capture

Verified by `node --test tests/round20-offline.test.js` (run only that
file; the rest of the suite was not run for this doc):

| Claim | How it is pinned |
|---|---|
| `sw.js` has a `sync` listener for exactly the `menu-offline-queue` tag, wakes window clients with `{type: 'offline-queue'}`, and never touches localStorage | Source assertions on `sw.js` |
| Install precaches the shell (pages, styles, manifest, icon, `offline-queue`/`app`/`cart`/`options`/`store` modules); activate deletes old caches and claims clients | Source assertions on the `SHELL` list and install/activate handlers |
| Fetch is network-first, `version.json` bypasses cache, offline navigation falls back to `index.html`, other misses are `Response.error()` | Source assertions on the fetch handler |
| The queue module preserves `choices` and `note` per line; two option sets stay two actions; a repeat edit folds into its own line only | Direct `enqueue` calls on `js/offline-queue.js` |
| `resolve` replays each line into its slot with choices/note intact on the result rows; additive edits report `merged` | Direct `resolve` call against a post-reconnect cart |
| `js/app.js` registers sync only where `swReg.sync.register` exists, shares the tag with the worker, replays on the worker message, and keeps the `online` listener as fallback | Source assertions on `js/app.js` |
| This doc states its own limits | The test suite reads this file and asserts the honesty wording stays |

Not verified here, for the parent agent / a device session to capture:

- Renders/screenshots: offline banner + queued-count note, dish sheet with
  options and note while offline, cart after replay, synced announcement.
  No screenshots accompany this document.
- A real flight-mode run (install → offline queue → reconnect replay) on
  a phone, including the closed-tab Background Sync variant.
- The no-Background-Sync path in an actual Safari/Firefox session,
  including the already-online-reopen gap in §3.
- Multi-line same-dish offline edits end to end (see §4).
