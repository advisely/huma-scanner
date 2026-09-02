# Week 5 — Chrome Extension

Goal: the viral layer. Score badges on every X and Farcaster profile, served via your public API. The hook that gets people to install daily.

By Sunday night: extension is in the Chrome Web Store review queue.

---

## The Master Prompt

```
HUMA Week 5. API is live (week 4). Now the Chrome extension — our
viral distribution surface.

Read:
- /CLAUDE.md
- /docs/MOAT.md  ← Layer 2 (behavioral collector) ships THIS week
- /docs/CHROME_EXTENSION_DESIGN.md (the full spec, follow it)
- /docs/API_SPEC.md (we'll call /v1/score/:handle AND POST /v1/signals/behavioral)
- /docs/SECURITY.md (Behavioral Data Principles section)
- This file

Stack: Manifest v3, TypeScript, esbuild, no framework. Lives in
apps/extension/. Calls api.huma.dev with an anonymous read-only key
(rate-limited by IP) for badges, and the user's session token for
behavioral submissions.

ABSOLUTE RULE: raw behavioral events (keystrokes, mouse coords, URLs)
NEVER leave the browser. The collector hashes/buckets client-side and
submits derived features only. If you're tempted to send a raw event
for "just one quick test" — DON'T. This is the moat.

Confirm read, then start Task 1.
```

---

## Task 1: Bootstrap apps/extension

```
Task 1: Set up the extension project.

In apps/extension/:
- manifest.json (Manifest v3, per CHROME_EXTENSION_DESIGN.md)
- esbuild build config: bundles content scripts + background SW + popup
- TypeScript strict
- Source layout:
  src/
    background.ts          # service worker (caching, batched lookups)
    content/
      x.ts                  # X-specific content script
      farcaster.ts          # Farcaster-specific
      common.ts             # shared logic (badge injection, popup)
    popup/
      popup.html
      popup.ts
      popup.css
    options/
      options.html
      options.ts
    welcome/
      welcome.html
    styles/
      badge.css             # injected styles using shadow DOM
    icons/
      icon-16.png
      icon-48.png
      icon-128.png
    lib/
      api.ts                # API client
      cache.ts              # chrome.storage cache abstraction
      types.ts

Add npm scripts:
- "build": "node esbuild.config.js"
- "watch": "node esbuild.config.js --watch"
- "package": "node scripts/package.js" (creates ZIP for store upload)

Build output to apps/extension/dist/.

Test: load unpacked extension in Chrome, see icon appear, see welcome
page on first install.
```

---

## Task 2: Badge injection on X

```
Task 2: Content script for X (twitter.com / x.com).

src/content/x.ts:

1. On document_idle and on DOM mutations (MutationObserver):
   - Find all username elements (selector: research the current DOM
     of X — common ones: [data-testid="User-Name"], [dir="ltr"] > a[role="link"])
   - Extract @handle from each
   - For each new handle (not already badged), call background SW

2. Use Shadow DOM for injection — prevents X's styles from leaking
   into our badge, and prevents our styles from leaking into X.

3. Position the badge: inline immediately after the username, with
   margin-left: 4px

4. Badge variants by score (per CHROME_EXTENSION_DESIGN.md):
   - 0–29: red pill
   - 30–69: amber pill
   - 70–100: green pill
   - "?": gray pill (unknown)

5. Hover handler: show popup with breakdown (sourced from the API
   response with ?include=signals)

6. Click handler: open the user's HUMA profile (huma.dev/u/{handle})
   in a new tab

Performance: throttle MutationObserver callbacks; deduplicate lookups
in flight; never inject more than 50 badges/sec.

Test: navigate around twitter.com, see badges appear on every visible
username, with right colors, no styling conflicts.
```

---

## Task 3: Background service worker + caching

```
Task 3: Service worker caching and batching.

src/background.ts:

- Listen for chrome.runtime.onMessage from content scripts.
- Message types:
  - { type: 'lookup', handles: [...], source: 'x' | 'farcaster' }
  - { type: 'mySore' } (for popup)
  - { type: 'clearCache' } (for options)

- For lookup messages:
  1. Check chrome.storage.local for each handle:
     - Key: `score:${source}:${handle}:v0.1`
     - Skip if cached < 24h
  2. For uncached: batch and send to api.huma.dev/v1/score/batch
     (Add this batch endpoint to the API in apps/api this week
     as a Task A side-quest)
  3. Cache results with 24h TTL
  4. Reply to content script with full score map

- Implement LRU cache cap at 5000 entries to control storage size.

- Use the public anonymous API key (no auth header, IP-rate-limited
  on the server). Bake the key into the extension build — it's not
  a secret since clients can see it anyway.

Test: load X, see network requests batched (not one per username),
see them cached on second page load.
```

---

## Side-quest: Add /v1/score/batch to the API

```
Quick API addition (1-2 hours):

POST /v1/score/batch
Body: { handles: string[], include?: 'signals' }
Returns: { data: { results: { [handle]: ScoreResult | null } }, error: null }

Limit: 50 handles per request. Same auth + rate limit as single-score
endpoint, but counts as 1 request, not 50.

Deploy and document in OpenAPI.
```

---

## Task 4: Hover popup

```
Task 4: Hover popup with score breakdown.

Per CHROME_EXTENSION_DESIGN.md "Hover popup" spec.

src/content/popup.ts:
- Render on hover after 200ms delay
- Position 4px below badge, anchored left
- Inside shadow DOM (no style conflicts)
- Fetch with ?include=signals to get breakdown
- Show:
  - Big score number + ring (smaller version of dashboard ScoreRing)
  - Confidence percentage
  - Active days
  - Connected signals as filled dots
  - Two buttons: "Share screenshot" and "View profile"

On click "Share screenshot":
- Render the popup to a canvas (use html2canvas or just paint a custom
  branded composition)
- Download as PNG with filename `huma-${handle}-${score}.png`
- Optional: also open X compose with pre-filled text

On click "View profile":
- chrome.tabs.create({ url: `https://huma.dev/u/${handle}` })
```

---

## Task 5: Farcaster + Toolbar popup

```
Task 5: Farcaster content script and toolbar popup.

Farcaster (warpcast.com):
- Same pattern as X, different selectors
- Research current Warpcast DOM (likely [data-testid="user-link"] or similar)
- Use FIDs where possible (more stable than handles)

Toolbar popup (clicking the extension icon):
- Per CHROME_EXTENSION_DESIGN.md "Popup" spec
- If user is signed in (we'll add sign-in next): show their own score
- If not signed in: show "Sign in to see your score" + a "Recent lookups"
  list pulled from cache
- Options link, settings link

For sign-in:
- Use chrome.identity.launchWebAuthFlow to OAuth via app.huma.dev
- Store the token in chrome.storage.session (cleared on browser close)
- Use it to make authenticated API calls for the user's own score
```

---

## Task 5.5: Behavioral collector (Moat Layer 2) — **DO NOT SKIP**

```
Task 5.5: Build the client-side behavioral feature collector.

Why: anyone can copy the badges UX in a weekend. Nobody can copy
behavioral history we've been collecting client-side for 12 months.
This is /docs/MOAT.md Layer 2.

Hard constraints (re-read /docs/SECURITY.md "Behavioral Data Principles"):
- Raw events NEVER leave the browser. Not for testing. Not for "just
  this one debug print." NEVER.
- Collection is OPT-IN with a plain-language consent screen.
- Allowlist of domains: huma.dev, x.com, twitter.com, warpcast.com,
  github.com. Nothing else, ever.
- Features are versioned: behavioral_feature_version='bv1' shipped this
  week.

In apps/extension/src/behavioral/:
- collectors/typing.ts       → inter-keystroke histogram → bucket index 0-9
- collectors/scroll.ts       → velocity/accel histogram → LSH hash (SimHash, 64-bit)
- collectors/pointer.ts      → mouse path smoothness score 0-1 → bucket 0-9
- collectors/session.ts      → session-shape entropy in bits (Shannon over
                                time-of-day, length, focus/blur)
- collectors/device.ts       → TLS fingerprint hash + canvas hash + font
                                list hash, all SHA-256, then combined LSH
- aggregate.ts               → runs collectors, produces submission payload
- submit.ts                  → POSTs to /v1/signals/behavioral every 24h
                                if user is signed in AND opted in AND
                                collection window ≥ 24h since last submit

Submission payload (this is the ONLY thing that goes over the wire):
{
  "source": "behavioral",
  "behavioral_feature_version": "bv1",
  "collection_window_days": 14,
  "extension_install_id": "<random uuid generated on install, persisted>",
  "sequence_number": 7,
  "features": {
    "typing_cadence_bucket": 4,
    "scroll_rhythm_hash": "lsh:a3f2...",
    "pointer_entropy_bucket": 6,
    "session_shape_entropy_bits": 6.8,
    "device_entropy_hash": "lsh:91be..."
  }
}

API side (apps/api):
- New route POST /v1/signals/behavioral (authenticated, user session only)
- Validator: reject if payload contains any key matching
    /event|keystroke|mouse|click|url|coord|text|value/i
- Validator: reject if features object has more than 8 keys
- Validator: reject if any string field exceeds 256 chars
- Reject submissions older than the last stored sequence_number for the
  install_id (anti-replay)
- Store in user_signals with source='behavioral'

Extension UX:
- New section in options page: "Behavioral verification (optional)"
  with toggle and a paragraph in plain language:
  "When enabled, HUMA learns the rhythm of how you type and scroll.
   We can't see what you type or where you click — only that the
   rhythm matches the human distribution. This makes your humanity
   score more accurate. You can turn this off any time."
- Show a stats panel: collection days, last submission, features captured
- Default: OFF. User must opt in.

Tests:
- Unit tests for each collector against synthetic human + synthetic bot
  traces (bot = uniform timing, perfect mouse lines)
- Integration test: malformed payload with raw 'keystrokes' key gets 400
- Replay test: re-submitting sequence_number 5 after 6 is rejected
```

---

## Task 6: Options page

```
Task 6: Options page.

src/options/options.html + options.ts.

Per CHROME_EXTENSION_DESIGN.md "Settings page" spec.

Persist settings in chrome.storage.sync:
- showOnX (default true)
- showOnFarcaster (default true)
- cacheDurationHours (default 24, options: 1, 6, 24, 168)
- theme (auto / light / dark)
- showQuestionMarks (default true)

Content scripts read these settings on init and via chrome.storage.onChanged.

Add a "Clear cache" button that wipes chrome.storage.local entries
matching `score:*`.
```

---

## Task 7: Polish + submit to Chrome Web Store

```
Task 7: Polish and submit.

Polish:
- All icons (16, 32, 48, 128, 256) — use brand assets from /04-design/BRAND_VISUAL.md
- Privacy policy at huma.dev/privacy (we have a draft in /10-legal/PRIVACY_POLICY.md)
- Welcome page on first install (per CHROME_EXTENSION_DESIGN.md)
- Final QA across:
  - Chrome stable on macOS, Windows, Linux
  - x.com AND twitter.com
  - Warpcast desktop AND mobile web
  - Logged-in and logged-out states
  - Profile pages and feed pages
  - Dark mode and light mode (X has both)

Submit:
- Chrome Web Store developer account ($5 one-time)
- Generate listing screenshots (5 required) — use the templates in
  /04-design/CHROME_EXTENSION_DESIGN.md "Store Listings"
- Listing copy from CHROME_EXTENSION_DESIGN.md
- Privacy disclosure (point to your privacy policy)
- Submit for review

Note: first review can take 2-7 days. Submit Sunday so you have it
back by next weekend's launch.
```

---

## Definition of Done for Week 5

- [ ] Extension loads unpacked, runs on X + Farcaster
- [ ] Badges show on usernames with correct colors
- [ ] Hover popup works with breakdown (and shows signatures verify ✓)
- [ ] Share screenshot feature works
- [ ] Toolbar popup shows recent lookups
- [ ] Options page persists settings — including behavioral opt-in
- [ ] **Behavioral collector ships, opt-in, with the consent paragraph**
- [ ] **POST /v1/signals/behavioral live with raw-event-key rejection validator**
- [ ] **behavioral_contribution wired into scoring (kicks in at ≥14 days collection)**
- [ ] Welcome page on first install
- [ ] Submitted to Chrome Web Store
- [ ] /v1/score/batch endpoint live

---

## Time Estimate

- Sat: Tasks 1-4 (~7 hours)
- Sun: Tasks 5-7 (~6 hours)

The submission process eats time — start Sunday afternoon to leave margin for Web Store form issues.

---

## Common Gotchas

- **X DOM changes weekly.** Use multiple fallback selectors. Test on different page types (feed, profile, search results).
- **Service workers sleep.** Never assume in-memory state survives. Always use chrome.storage.
- **Manifest v3 forbids eval and remote code.** No CDN scripts, no dynamic imports of remote URLs.
- **Shadow DOM with styles:** use `adoptedStyleSheets` to inject CSS into a shadow root.
- **Chrome Web Store review** rejects extensions without a privacy policy URL and without minimal permissions. Both are covered here.
- **The "?" badge state** is important — show it for unverified accounts. This is a free distribution moment: clicking "?" should send users to huma.dev to claim/verify.

---

## Marketing Beat

Don't go wide yet. Internal launch only this week:

- DM 20 friends on X with the unpacked extension ZIP and beta instructions
- Post a small "private beta" tease: *"Soft-launching the HUMA Chrome extension. DM for an early build."*
- Save the public Chrome Web Store launch for Week 6 — when it's stable and approved.

The screenshot of *the very first bot caught by your extension on its first day* is the most-shared post you'll ever make. Capture it.
