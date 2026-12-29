# Design System

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Brand-aligned, technical, calm. Closer to Linear / Vercel than crypto maximalism.

## Design Principles

1. **Confidence through quietness.** Whitespace, restraint, no shouting.
2. **Information density at second glance.** Glance: one number. Stare: full breakdown.
3. **Dark mode as default.** Most devs live in dark mode. Light mode is a respectful afterthought.
4. **Speed is a design value.** No skeleton states longer than 300ms. No animations longer than 200ms.
5. **The score is always the hero.** Every screen makes the user's humanity score easy to find.

## Color Tokens

### Brand

```css
--pulse-green-50:  #ECFDF5;
--pulse-green-100: #D1FAE5;
--pulse-green-300: #6EE7B7;
--pulse-green-500: #0FA46E;  /* primary brand */
--pulse-green-600: #0B8C5E;
--pulse-green-700: #07734C;
--pulse-green-900: #064E3B;
```

### Signal scoring (used for score visualizations)

```css
--score-low:    #DC2626;  /* 0-29: red */
--score-mid:    #F59E0B;  /* 30-69: amber */
--score-high:   #0FA46E;  /* 70-100: pulse green */
```

Score gradient when shown on a slider: linear gradient from red → amber → green.

### Neutrals (dark mode primary)

```css
--bg-0:    #0A0A0B;  /* deepest background */
--bg-1:    #111114;  /* surface */
--bg-2:    #18181C;  /* elevated surface */
--bg-3:    #1F1F24;  /* card */
--border:  #27272A;
--text-1:  #FAFAFA;  /* primary text */
--text-2:  #A1A1AA;  /* secondary text */
--text-3:  #71717A;  /* tertiary text */
--text-disabled: #52525B;
```

### Neutrals (light mode)

```css
--bg-0:    #FFFFFF;
--bg-1:    #FAFAFA;
--bg-2:    #F4F4F5;
--bg-3:    #E4E4E7;
--border:  #D4D4D8;
--text-1:  #18181B;
--text-2:  #52525B;
--text-3:  #71717A;
```

### Semantic

```css
--success: var(--pulse-green-500);
--warning: #F59E0B;
--danger:  #DC2626;
--info:    #3B82F6;
```

## Typography

### Fonts

- **Display + body:** Inter Variable (https://rsms.me/inter/) — free, weights 400/500/600/700
- **Monospace:** JetBrains Mono — free, weights 400/500/700

Load via Google Fonts with `font-display: swap`. Self-host in production for privacy.

### Type scale

```css
--text-xs:   0.75rem;  /* 12px - small labels */
--text-sm:   0.875rem; /* 14px - body small */
--text-base: 1rem;     /* 16px - body */
--text-lg:   1.125rem; /* 18px - subhead */
--text-xl:   1.25rem;  /* 20px - section heading */
--text-2xl:  1.5rem;   /* 24px - page heading */
--text-3xl:  1.875rem; /* 30px - hero subhead */
--text-4xl:  2.25rem;  /* 36px - hero heading mobile */
--text-5xl:  3rem;     /* 48px - hero heading desktop */
--text-6xl:  3.75rem;  /* 60px - score display */
```

### Weight scale

- `400` — body text
- `500` — emphasis
- `600` — subheadings, button labels
- `700` — display headings (sparingly)

### Line heights

- Tight (`1.1`) for display + score numbers
- Snug (`1.3`) for headings
- Normal (`1.5`) for body
- Loose (`1.7`) for long-form docs

## Spacing Scale

Use Tailwind's default (4px base) but stay disciplined:

- `1` (4px) — icon padding
- `2` (8px) — small gaps
- `3` (12px) — tight gaps
- `4` (16px) — default
- `6` (24px) — section gaps
- `8` (32px) — major gaps
- `12` (48px) — between sections
- `16` (64px) — between page regions
- `24` (96px) — above and below hero

## Radii

```css
--radius-sm:  4px;   /* inputs, small chips */
--radius-md:  8px;   /* buttons, cards */
--radius-lg:  12px;  /* large cards, modals */
--radius-xl:  16px;  /* hero panels */
--radius-full: 9999px;  /* pills, score circles */
```

## Shadows (subtle, almost invisible)

```css
--shadow-sm: 0 1px 2px rgba(0,0,0,0.08);
--shadow-md: 0 4px 12px rgba(0,0,0,0.12);
--shadow-lg: 0 10px 30px rgba(0,0,0,0.16);

/* In dark mode, use slight glow instead of shadow */
--shadow-glow-sm: 0 0 0 1px rgba(255,255,255,0.04);
--shadow-glow-md: 0 0 24px rgba(15, 164, 110, 0.08);  /* pulse-green ambient */
```

## Component Patterns

### Score Display (the hero element)

```
┌─────────────────────────────┐
│                             │
│         ╭───────╮            │
│        │   73   │           │
│         ╰───────╯            │
│      You're verified         │
│      Confidence: 81%         │
│      Active: 412 days        │
│                             │
└─────────────────────────────┘
```

- 73 is rendered in JetBrains Mono, 60–80px depending on context
- Color of number = score color (red/amber/green)
- Ring around the number animates clockwise on load (0 → score, over 800ms)

### Score Badge (compact, used in Chrome extension)

```
[ 73 · HUMA ]      → green pill, mono number
[ 12 · HUMA ]      → red pill (likely bot)
[ ? · HUMA ]       → gray pill (unverified)
```

Max width 60px. Inline. Always next to username, never floating.

### Buttons

Three variants: `primary`, `secondary`, `ghost`.

```
[ Verify Now ]          /* primary: pulse-green bg, white text */
[ Cancel ]              /* secondary: bg-2 bg, text-1 */
[ Disconnect ]          /* ghost: transparent, text-2 */
```

Sizes: `sm` (32px), `md` (40px), `lg` (48px).

### Cards

- Background: `--bg-2` in dark, `--bg-0` with border in light
- Border: `1px solid var(--border)` always
- Padding: `--space-6`
- Radius: `--radius-lg`

### Input fields

- Background: `--bg-1`
- Border: `1px solid var(--border)`
- Focus: `2px solid var(--pulse-green-500)`, no glow
- Height: `40px`
- Padding: `0 --space-3`

### Code blocks

- Background: `#0E0F12` (slightly cooler than body bg, even in dark mode)
- Font: JetBrains Mono, 14px
- Padding: `--space-4`
- Line-height: 1.5
- Syntax highlighting: Vesper or One Hunter (minimal, low contrast)

## Iconography

- **Library:** Lucide React only. No mixing libraries.
- **Size:** match text size (`size-4` for `text-sm`, `size-5` for `text-base`).
- **Weight:** `stroke-width: 1.5` for body, `2` for emphasis.
- **Color:** inherits from text. Never standalone colored icons.

## Motion

### Durations

```css
--motion-instant: 100ms;   /* hover, focus */
--motion-fast: 150ms;      /* button press, small transitions */
--motion-medium: 250ms;    /* modal in/out */
--motion-slow: 400ms;      /* page transitions */
--motion-deliberate: 800ms; /* score ring animation only */
```

### Easings

```css
--ease-out: cubic-bezier(0.16, 1, 0.3, 1);  /* most things */
--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1); /* symmetric transitions */
```

### Rules

- No bouncing
- No flashy entrances on page load
- Respect `prefers-reduced-motion`
- Animate transform and opacity, never width/height/top/left

## Imagery

- **No stock photos.** None. Period.
- **No "happy diverse team" illustrations.** They're a cliché.
- **No 3D crypto coins.** No floating gold orbs.
- **Yes to:** screenshots of the actual product, abstract geometric patterns (sparse), code snippets as decoration, real user testimonials with avatars when we have them.

## Tone in Microcopy

| Bad | Good |
|---|---|
| "Awesome! Welcome!" | "You're in." |
| "Oops! Something went wrong." | "That didn't work. Try again or reach out." |
| "Connect your accounts to unlock..." | "Connect at least two signals to get a score." |
| "Loading... 🚀" | "Computing your score…" |
| "Sign up for free today!" | "Get your score." |

## Accessibility (Non-Negotiable)

- WCAG 2.1 AA minimum
- All interactive elements reachable via keyboard
- Focus states visible (2px outline, never just color change)
- Color is never the only differentiator (icons + text always)
- All images have alt text (auto-generate for screenshots)
- Color contrast: body text ≥ 7:1, large text ≥ 4.5:1 (these are AAA, we exceed AA on purpose)
- Forms have proper `<label>` association, error states announced via aria-live

## Implementation Notes (for Claude Code)

When generating components:

1. Use Tailwind utility classes only — no custom CSS modules unless absolutely necessary
2. Use shadcn/ui base components as foundation; customize via Tailwind variants
3. Use Lucide icons; never mix with Heroicons or others
4. Use CSS variables for tokens (defined in `globals.css`) so theme switching just works
5. Build mobile-first, scale up; minimum viewport 360px
6. Build for dark mode primary; test light mode after

## Mood Board References (External Inspiration)

- **Linear.app** — calm interactions, perfect typography, dark mode done right
- **Vercel.com** — minimal, technical, confident
- **Stripe.com docs** — best technical documentation aesthetic
- **Resend.com** — clean dashboard, fast UX
- **Pirsch.io** — privacy-first product design

NOT inspirations:
- Anything from crypto with neon green-on-black "matrix" aesthetic
- Web3 sites with floating 3D objects
- Anything that uses Comic Sans ironically
