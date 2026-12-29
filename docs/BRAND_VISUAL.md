# Brand Visual Identity

> Used by the [scanner README](../scanner/README.md) and the `demo/` pages. Addresses under `huma.dev` in the mock-ups are placeholders.

The wordmark, the symbol, and how to use them. Pair this with `DESIGN_SYSTEM.md` for the full picture.

## Logo

### Wordmark

`HUMA` set in Inter SemiBold, custom-tracked at -2%, with the `H` vertical stroke rendered as a pulse line (subtle vertical EKG-style spike).

```
   ▌
   ▌▁  HUMA
   ▌
```

The pulse spike is part of the H, not a decorative element. Width of the pulse stroke = stem of H × 1.

### Mark (icon-only)

Just the modified H, framed in a square. Used for:
- Favicon (32×32, 16×16)
- App icons (iOS, Android, Chrome extension)
- Social avatars

### Construction

- Wordmark height: 32px reference
- Letter spacing: -0.02em
- Color: solid `--text-1` on dark, solid `--bg-1` on light
- Pulse spike: `--pulse-green-500` accent (only color allowed in the wordmark)

### Lockup

When pairing with sub-text (sub-brand or tagline):

```
HUMA
P R O T O C O L
```

Subtext is uppercase, tracked +200, half the size of the wordmark, --text-2 color.

## Don'ts

- ❌ Don't outline the wordmark
- ❌ Don't add drop shadow
- ❌ Don't gradient-fill
- ❌ Don't tilt, rotate, or skew
- ❌ Don't change the pulse spike color to anything other than `--pulse-green-500`
- ❌ Don't combine with another logo without 32px clear space minimum
- ❌ Don't render below 16px height (use the mark instead)

## Colors in Marketing Imagery

Beyond the design system palette, marketing imagery (social cards, screenshots, blog hero images) may use:

- **Pulse Green** (`#0FA46E`) for the signature accent
- **Black** (`#0A0A0B`) backgrounds
- **White** (`#FFFFFF`) backgrounds for light variant
- **Score gradient** for any data visualization

Avoid: purple, blue (cliché crypto colors), neon green (cliché matrix aesthetic).

## Photography Style

When we need imagery beyond UI screenshots and abstract:

- Real, plain photography. People at desks, not staged.
- High-contrast black-and-white preferred for portraits
- No stock photography. Ever.
- If you can't find real, use abstract geometric pattern or just type.

## Illustration Style

Avoid most illustration. When unavoidable:

- Geometric, line-based
- Single accent color (pulse green) on monochrome
- Heavy whitespace
- No "tech bro doodles" — no rocket ships, gears, lightbulbs

References: Linear's blog graphics, Stripe's pictograms (technical, sparse).

## Social Card Templates

OG image template (1200×630):

```
┌────────────────────────────────────────────────────┐
│                                                     │
│   HUMA                                              │
│                                                     │
│   Proof you're real.                                │
│   ─────────────────────────────                     │
│   A reputation API for the AI era.                  │
│                                                     │
│   huma.dev                                          │
│                                                     │
└────────────────────────────────────────────────────┘
```

Generate per-page OG images via `@vercel/og` (free, runs on edge).

Article share template (also 1200×630):

```
┌────────────────────────────────────────────────────┐
│                                                     │
│   [Article title in 60px, max 3 lines]              │
│                                                     │
│   ─────────────────────                             │
│                                                     │
│   HUMA · huma.dev/blog                              │
│                                                     │
└────────────────────────────────────────────────────┘
```

## Score Visualization Style

When showing scores in marketing or screenshots:

- The score ring is the visual signature — use it in hero imagery
- Render at 200–400px depending on context
- Score number in JetBrains Mono, large, weight 500
- Animation: 0 → score on first view, 800ms ease-out

Don't show fake scores in marketing. Always use real scores from real handles (with permission for high-profile examples).

## Logo Asset Files Needed

Generate and store in `apps/web/public/brand/`:

```
brand/
├── logo-wordmark-dark.svg
├── logo-wordmark-light.svg
├── logo-mark-dark.svg
├── logo-mark-light.svg
├── favicon.ico  (multi-size)
├── apple-touch-icon.png (180×180)
├── icon-192.png  (PWA)
├── icon-512.png  (PWA)
├── og-default.png  (1200×630)
└── README.md  (usage guidelines, this doc)
```

## Brand Voice in Visual Form

The brand says:
- Quiet confidence over hype
- Substance over decoration
- One color, used well
- Mono numbers because numbers matter

The brand does not say:
- "Web3 cool"
- "Crypto bro"
- "AI hype"
- "Move fast and break things"

If a design choice feels like it's trying too hard, it's probably wrong.
