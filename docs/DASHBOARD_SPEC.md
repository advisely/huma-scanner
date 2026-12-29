# Dashboard Spec — app.huma.dev

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

The authenticated experience. Three jobs: show me my score, let me manage signals, let me manage API keys.

## Layout

```
┌─────────────────────────────────────────────────────────────────┐
│  [HUMA]                          [Search] [Docs] [👤 yassine]    │
├──────────┬──────────────────────────────────────────────────────┤
│          │                                                       │
│  Score   │                  Main content area                    │
│  Signals │                                                       │
│  Keys    │                                                       │
│  Webhooks│                                                       │
│  Usage   │                                                       │
│  ─────── │                                                       │
│  Billing │                                                       │
│  Settings│                                                       │
│  Logout  │                                                       │
│          │                                                       │
└──────────┴──────────────────────────────────────────────────────┘
```

Left sidebar 240px wide. Collapsible on mobile.

## Pages

### `/dashboard` (My Score)

The default landing. Three regions stacked:

```
┌─────────────────────────────────────────────────────────────────┐
│                                                                  │
│              ╭───────╮                                            │
│             │   73   │     You're verified.                      │
│              ╰───────╯     Confidence: 81% · 412 days active     │
│                            [ Recompute → ]                        │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│  Signal Breakdown                                                 │
│                                                                  │
│  GitHub          ████████░░░░  18.5 / 20                          │
│  X               ███████░░░░░  15.3 / 20                          │
│  Phone           ███████████░  5.0  / 5                           │
│  Passport        ████████░░░░  14.7 / 15                          │
│  ENS             ████████████  6.3  / 5                           │
│  Farcaster       █████░░░░░░░  5.0  / 10                          │
│                                                                  │
│  + Connect more signals (Worldcoin, Google) for a higher score   │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│  Score History (last 90 days)                                    │
│                                                                  │
│  [Line chart: score over time, gentle area fill]                  │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

Score ring: 200px circle, animated 0 → current on first load (800ms ease-out).
Breakdown bars use the score-color gradient.
Time chart: minimal — no gridlines, just a line + area fill, tooltip on hover.

### `/dashboard/signals`

Card grid, one per source.

```
┌─────────────────────────┐  ┌─────────────────────────┐
│  ● GitHub                │  │  ● X (Twitter)           │
│                          │  │                          │
│  Connected as            │  │  Connected as            │
│  @yassine_xyz            │  │  @yassine_xyz            │
│                          │  │                          │
│  Account age: 7.9 years  │  │  Account age: 5.1 years  │
│  412 commits/year        │  │  1,247 posts             │
│                          │  │                          │
│  Last refreshed: 2h ago  │  │  Last refreshed: 6h ago  │
│  [Refresh] [Disconnect]  │  │  [Refresh] [Disconnect]  │
└─────────────────────────┘  └─────────────────────────┘

┌─────────────────────────┐  ┌─────────────────────────┐
│  ○ Worldcoin             │  │  ○ Phone                 │
│                          │  │                          │
│  Big score boost.        │  │  Quick win — 5 points.   │
│  Requires Orb scan.      │  │  SMS verification.       │
│                          │  │                          │
│  [Connect →]             │  │  [Verify number →]       │
└─────────────────────────┘  └─────────────────────────┘
```

Filled circle = connected. Hollow = available.

### `/dashboard/api-keys`

```
┌─────────────────────────────────────────────────────────────────┐
│  API Keys                                       [+ New API key]  │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │  Production                                                 │  │
│  │  huma_sk_a1b2c3...                              [Copy] [⋯] │  │
│  │  Tier: Free · 47 / 100 today · Last used 12 min ago         │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │  Local dev                                                  │  │
│  │  huma_sk_d4e5f6...                              [Copy] [⋯] │  │
│  │  Tier: Free · 2 / 100 today · Last used 3h ago              │  │
│  └────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

On creation, modal shows full key once with copy button + warning that it won't be shown again.

### `/dashboard/usage`

```
   ┌─────────────────────────────────────────────────┐
   │  Queries today                                    │
   │  47 / 100                                         │
   │  [█████░░░░░]                                     │
   └─────────────────────────────────────────────────┘

   Queries last 30 days

   [Bar chart: daily queries]

   Top queried handles
   1. vitalik.eth      247 queries
   2. balajis.eth      189 queries
   3. dwr.eth          156 queries
   ...
```

### `/dashboard/webhooks` (Pro+)

Card per webhook + create button. Status indicator: green dot = healthy, yellow = recent failures, red = inactive.

### `/dashboard/billing` (when payments turn on Month 4)

Stripe Customer Portal embed.

### `/dashboard/settings`

- Primary handle
- Display name
- Email (read-only, change requires re-verification)
- Delete account button (with extensive confirmation)
- Export my data button

## Onboarding Flow (First Login)

```
Step 1: Welcome
    "Let's get you a humanity score in under a minute."
    [ Continue ]

Step 2: Connect your first signal
    Three cards: [GitHub] [X] [Google]
    Pick one to start. (You'll add more later.)

Step 3: Connect a second
    Same three cards minus the one chosen.
    "Most users connect 3+ for a meaningful score."

Step 4: Your score
    [Animated score ring] [Confidence] [Next steps]
    [ Get my API key ]
```

Drop-off triggers a follow-up email next day: "You're 1 signal away from a score."

## Empty States

| Screen | Empty state |
|---|---|
| Signals page (none connected) | "Connect your first signal to compute a score." + connect buttons |
| API Keys (none) | "Create a key to start using the API." + create button |
| Webhooks (none, Pro+) | "Get notified when scores change." + create button |
| Webhooks (Free tier) | Locked card: "Upgrade to Pro for webhooks. $19/mo." |

## Error States

- API down: full-page banner top of dashboard, gentle wording, link to status page
- Score recompute failed: inline error in score card, "Try again" button
- Signal refresh failed: inline on signal card, last successful timestamp shown
- Rate limited: friendly explanation + upgrade CTA

## Build Notes (for Claude Code)

- All authenticated routes server-render with user data
- Use Suspense boundaries for slow data (signal refresh)
- Optimistic UI for actions like "Disconnect signal" — assume success, roll back on error
- Toast notifications via `sonner` (small, top-right, auto-dismiss)
- Modal/Dialog from shadcn/ui
- All forms use react-hook-form + zod; submit handlers always show loading state
- Mobile: drawer-based nav instead of sidebar
