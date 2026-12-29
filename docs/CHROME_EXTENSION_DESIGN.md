# Chrome Extension Design

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

The viral surface. Every install becomes a daily ad showing scores on every X/Farcaster profile a user looks at.

## Goals

1. **Be invisible until needed.** Don't break X. Don't add chrome.
2. **One-glance recognition.** A user sees a red badge and knows: probably bot.
3. **Shareable screenshots.** Every interaction is a potential post.
4. **Zero data collection** beyond what's strictly required.

## What It Does

Adds a small humanity-score badge next to every X (`twitter.com`, `x.com`) and Farcaster (`warpcast.com`) username it can find on the page.

```
Original X profile:
   @vitalik       Following  · vitalik.eth

With HUMA installed:
   @vitalik [96]  Following  · vitalik.eth [HUMA badge: green pill, mono 96]
```

Hover the badge → mini-popup with breakdown.

## Badge Visual

### Compact (default, inline next to username)

```
[ 96 ]    /* green pill, height 18px, padding 0 6px, JetBrains Mono 11px */
[ 12 ]    /* red pill */
[ 56 ]    /* amber pill */
[ ? ]     /* gray pill — never queried or unverified */
```

- Border radius: 9px (pill)
- Background:
  - 70–100: `--score-high` with 15% opacity bg + full opacity text
  - 30–69: `--score-mid` with 15% opacity bg + full opacity text
  - 0–29: `--score-low` with 15% opacity bg + full opacity text
- Cursor: pointer
- Font: JetBrains Mono 500
- Vertical-align: middle, 2px left margin

### Hover popup (240×140px)

```
┌────────────────────────────────┐
│  @vitalik              [96]    │
│                                 │
│  Confidence: 94%                │
│  Active: 3,200 days             │
│                                 │
│  ● GitHub      ● X              │
│  ● Worldcoin   ● Passport       │
│  ● ENS         ● Farcaster      │
│                                 │
│  [ Share screenshot ]  [ View ] │
└────────────────────────────────┘
```

- Bg: --bg-2 (dark) regardless of page theme — extension is always dark
- Border: 1px --border
- Shadow: --shadow-lg
- Appears 4px below the badge, anchored left
- Closes on mouse-out or escape

### Score Disclaimer

Small footer in popup: *"Score by HUMA Protocol. Not affiliated with X/Farcaster."*

## States

### First-time install

A welcome page opens automatically (`chrome-extension://.../welcome.html`):

```
Welcome to HUMA.

You'll now see humanity scores next to usernames on X and Farcaster.

Score legend:
  ● 70+     Likely real human
  ● 30–69   Mixed signals
  ● 0–29    Probably bot

Get your own score (optional): huma.dev

[ Got it ]   [ Dashboard ]
```

### Settings page (`chrome-extension://.../options.html`)

```
HUMA Extension Settings

[●] Show scores on X (twitter.com, x.com)
[●] Show scores on Farcaster (warpcast.com)
[ ] Show scores on LinkedIn (coming soon)

Cache duration: [ 24 hours ▾ ]

Theme: [ Auto ▾ ]  (auto / light / dark / contrast)

[●] Show "?" badge for unverified accounts
[ ] Auto-hide badges below score: [ 30 ▾ ]   /* premium feature */

Data:
  Cache size: 1.2 MB
  Cached scores: 312 handles
  [ Clear cache ]

About:
  Version 0.1.0
  [Open source on GitHub] [Report issue] [Privacy policy]
```

### Popup (from toolbar icon)

```
╔══════════════════════════════╗
║  HUMA                          ║
║                                ║
║  Your score: [ 73 ]            ║
║  Last refreshed: 2h ago        ║
║                                ║
║  [ Open dashboard ]            ║
║  [ Refresh my score ]          ║
║                                ║
║  Recent lookups:               ║
║   @vitalik      [96]           ║
║   @sama         [4]            ║
║   @balajis      [88]           ║
║                                ║
║  [Settings] [Sign in]          ║
╚══════════════════════════════╝
```

## Manifest v3 Permissions

Minimal, principled. Add only what's required:

```json
{
  "manifest_version": 3,
  "name": "HUMA — Humanity Scores",
  "version": "0.1.0",
  "description": "See a humanity score next to every X and Farcaster username.",
  "permissions": ["storage"],
  "host_permissions": [
    "https://*.twitter.com/*",
    "https://*.x.com/*",
    "https://*.warpcast.com/*",
    "https://api.huma.dev/*"
  ],
  "action": {
    "default_popup": "popup.html",
    "default_icon": "icons/icon-128.png"
  },
  "icons": {
    "16": "icons/icon-16.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png"
  },
  "content_scripts": [
    {
      "matches": ["https://*.twitter.com/*", "https://*.x.com/*"],
      "js": ["content/x.js"],
      "css": ["content/x.css"],
      "run_at": "document_idle"
    },
    {
      "matches": ["https://*.warpcast.com/*"],
      "js": ["content/farcaster.js"],
      "css": ["content/farcaster.css"],
      "run_at": "document_idle"
    }
  ],
  "background": {
    "service_worker": "background.js"
  }
}
```

NOT requested:
- `tabs` permission (we only act on the current tab via content scripts)
- `cookies` permission
- `webRequest` permission
- `<all_urls>` host permission

## Architecture

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────┐
│  Content Script │─────►│  Background SW   │─────►│  api.huma.dev   │
│  (injected on   │      │  (caching, batch │      │                 │
│   X/Farcaster)  │      │   requests)      │      └─────────────────┘
└─────────────────┘      └──────────────────┘
        │
        ▼
┌─────────────────┐
│ chrome.storage  │
│ (24h cache)     │
└─────────────────┘
```

### Content script logic

1. On `document_idle` and on DOM mutations, find username elements (selector: `[data-testid="User-Name"]` on X)
2. Extract handle text
3. Send to background SW: `{ type: 'lookup', handles: ['vitalik', 'sama'] }`
4. Background SW checks cache; for missing, batches into a single `/v1/score/batch` request
5. Background SW returns scores; content script injects badges
6. Badge click → open popup

### Caching

- 24h per handle in `chrome.storage.local`
- Cap cache size at 5000 entries (LRU eviction)
- Cache key: `score:${handle_type}:${handle_value}`

### Privacy

- No telemetry by default
- Optional anonymous usage stats (opt-in): just install count + version
- No PII collected
- Cleartext local cache (acceptable for non-sensitive public scores)
- Cache cleared on extension uninstall (Chrome handles this)

## Share Feature

The viral hook. From the hover popup, "Share screenshot" button:

1. Renders a clean, branded screenshot of the badge + handle + score breakdown
2. Auto-downloads as PNG with filename `huma-{handle}-{score}.png`
3. Or, opens X compose with pre-filled text: *"@{handle} scored {score}/100 on @huma_protocol. See for yourself → huma.dev"*

Make this beautiful. Branded background, clean type, the score ring graphic. People share screenshots, not URLs.

## Edge Cases

- **Profile not found:** show `[ ? ]` badge, link to "claim this score" landing
- **API rate-limited:** show `[ ? ]` badge, retry on next page load
- **API offline:** silently fail, show no badges, log to console
- **User logged into HUMA:** show their own score in toolbar popup with refresh button
- **User not logged in:** popup shows "Sign in" button + can still see public scores

## Performance Budget

- < 50ms to inject first badge after content script runs
- < 5KB extension bundle (excluding icons)
- < 1MB memory footprint
- Zero impact on page Time-to-Interactive

## Browser Support

- Chrome 110+
- Edge 110+
- Brave (Chrome-compatible)
- Firefox port: Phase 2 (Manifest v3 in Firefox stabilized 2024)

## Store Listings

### Chrome Web Store

**Title:** HUMA — Humanity Scores for X and Farcaster (62 char limit)

**Short description (132 char limit):**
> See a humanity score next to every X username. Spot bots, recognize real humans, all without leaving the page.

**Full description:**
> The bot crisis is real — over 31% of internet traffic is non-human (Cloudflare 2026). HUMA shows you a humanity score (0–100) next to every username on X and Farcaster, so you can tell at a glance who's actually a real person.
>
> How it works:
> - The score aggregates account age, activity patterns, social graph, and (optionally) verifications from Worldcoin and Human Passport.
> - Scores update daily, cached locally for 24 hours.
> - No tracking, no telemetry, no data sale.
> - Free forever for personal use.
>
> Get your own score at huma.dev.

**Screenshots needed:**
1. Hero: X profile with badge prominently visible
2. Hover popup showing breakdown
3. A "tech bro" account scoring low (sanitize the example)
4. The toolbar popup
5. The settings page

**Categories:** Productivity, Social & Communication
**Language:** English (add FR, ES, AR after launch)

## Logo / Icon Pack

Provide all sizes: 16, 32, 48, 64, 128, 256. Single mark (the H-as-pulse-line). White on transparent for store, full color for product.

## Build Notes (for Claude Code)

- Pure TypeScript + esbuild
- No framework — Manifest v3 doesn't allow eval, and a framework adds bundle weight
- Use CSS-in-JS only via constructed stylesheets to avoid leaking styles to host pages
- Inject badges via Shadow DOM if styling conflicts arise on X (likely)
- Test on twitter.com AND x.com AND mobile.twitter.com — they share most but not all DOM
- Test on Warpcast both desktop and mobile views
- Handle X's infinite scroll: use MutationObserver, not just initial DOM scan
- Service worker can sleep — never store state in memory, always in chrome.storage
