# Component Library

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Catalog of reusable components. Build once, use everywhere. All live in `packages/ui/`.

## Foundation Components (shadcn/ui base, customized)

Take these from shadcn unchanged unless noted:

- `Button` — variants: `primary`, `secondary`, `ghost`, `destructive`. Sizes: `sm`, `md`, `lg`. Loading state with spinner.
- `Input` — text input with optional left/right icon slots
- `Textarea`
- `Select` — Radix-based
- `Checkbox`, `Switch`, `Radio`
- `Dialog` — modal
- `Sheet` — slide-out drawer (mobile nav)
- `DropdownMenu`
- `Tooltip`
- `Toast` (via sonner)
- `Tabs`
- `Accordion`
- `Card` — base container; we extend for product-specific cards
- `Skeleton` — loading placeholder
- `Badge` — labels (NOT the score badge; that's custom)
- `Avatar`
- `Separator`
- `Progress`

## HUMA-Specific Components

### `<ScoreRing>`

The hero element. A circular score visualization.

**Props:**
- `score: number` (0–100)
- `confidence?: number` (0–1) — optional inner ring
- `size?: 'sm' | 'md' | 'lg' | 'xl'` (40/80/160/240 px)
- `animate?: boolean` (default true)
- `label?: string`

**Visual:**
- Outer ring stroke = score, colored by score range
- Inner content = score number (mono font)
- Optional inner ring for confidence (thinner stroke, muted color)
- On mount, animates from 0 to current score over 800ms

**Where used:** Dashboard hero, profile pages, share screenshots

### `<ScoreBadge>`

Compact pill version. Used inline in lists, in the Chrome extension, in code examples.

**Props:**
- `score: number` (0–100) or `'?'` for unknown
- `size?: 'sm' | 'md'` (16px/22px height)
- `showLabel?: boolean` (default false; if true, shows "HUMA: 73")

**Visual:** see CHROME_EXTENSION_DESIGN.md

### `<SignalCard>`

Used on signals dashboard. Shows one source's status.

**Props:**
- `source: 'github' | 'x' | 'google' | 'phone' | 'worldcoin' | 'passport' | 'ens' | 'fid'`
- `connected: boolean`
- `metadata?: { displayName, lastRefreshed, signals }`
- `onConnect: () => void`
- `onDisconnect: () => void`
- `onRefresh: () => void`

**Visual:**
- Hollow circle icon + grayed appearance when not connected
- Filled circle + full color when connected
- Metadata block in mono font
- Action buttons in card footer

### `<SignalBreakdown>`

Horizontal bar showing one signal's contribution.

**Props:**
- `source: SignalSource`
- `contribution: number` (e.g., 18.5)
- `maxContribution: number` (e.g., 20)
- `details?: string` (tooltip)

**Visual:**
- Label left, bar middle, "contribution / max" right
- Bar fill = pulse-green
- Bar background = bg-3
- Height: 8px
- Hover: tooltip with breakdown formula

### `<ApiKeyCard>`

Display for one API key.

**Props:**
- `keyPrefix: string`
- `name: string`
- `tier: 'free' | 'pro' | 'team' | 'enterprise'`
- `usageToday: { used: number, limit: number }`
- `lastUsedAt: Date | null`
- `onCopy: () => void`
- `onRevoke: () => void`

### `<CodeBlock>`

Pre-styled code with syntax highlighting and copy button.

**Props:**
- `code: string`
- `language: 'js' | 'ts' | 'python' | 'bash' | 'go' | 'json'`
- `filename?: string`
- `showLineNumbers?: boolean`

**Visual:**
- shiki for syntax highlighting (build-time, no runtime JS)
- Copy button top-right, appears on hover
- Filename pill at top if provided

### `<LiveScoreLookup>`

The interactive widget on the landing page.

**Props:** none (self-contained)

**Behavior:**
- Input field with placeholder "Try a handle (e.g. vitalik.eth)"
- Submit → calls `/v1/score/{handle}`
- Shows result inline (ScoreBadge + age + signals count)
- Loading state with skeleton
- Error state for invalid handles
- Rate-limited to 5 lookups per visitor (track in localStorage)
- Demo handle suggestions if user lingers (vitalik.eth, balajis.eth, dwr.eth)

### `<Onboarding>`

Multi-step wizard for first-time users.

**Props:**
- `steps: OnboardingStep[]`
- `onComplete: () => void`

### `<EmptyState>`

Generic empty state with optional CTA.

**Props:**
- `title: string`
- `description: string`
- `icon?: ReactNode`
- `cta?: { label: string, onClick: () => void }`

### `<Stat>`

Display one metric, used on landing stats strip and dashboard.

**Props:**
- `value: string | number`
- `label: string`
- `trend?: { value: number, direction: 'up' | 'down' | 'flat' }`

### `<PageHeader>`

Consistent page-top component.

**Props:**
- `title: string`
- `description?: string`
- `actions?: ReactNode`

### `<DataTable>`

Generic table for usage logs, API key lists, leaderboards.

**Props:**
- `columns: ColumnDef<T>[]` (using tanstack/react-table)
- `data: T[]`
- `pagination?: boolean`
- `sorting?: boolean`

## Composition Examples

### Dashboard "My Score" hero

```tsx
<Card className="p-8 flex flex-col items-center">
  <ScoreRing score={73} confidence={0.81} size="xl" />
  <div className="mt-6 text-center space-y-1">
    <p className="text-text-2">Confidence: 81% · Active: 412 days</p>
    <Button variant="ghost" size="sm">Recompute →</Button>
  </div>
</Card>
```

### Landing page hero with live lookup

```tsx
<section className="py-24 text-center">
  <h1 className="text-5xl font-bold tracking-tight">Proof you're real.</h1>
  <p className="mt-6 text-lg text-text-2 max-w-xl mx-auto">
    A reputation API for the AI era...
  </p>
  <div className="mt-8 flex gap-4 justify-center">
    <Button size="lg">Get your score</Button>
    <Button size="lg" variant="ghost">Read docs</Button>
  </div>
  <div className="mt-12 max-w-2xl mx-auto">
    <LiveScoreLookup />
  </div>
</section>
```

## Build Order (Week 6, polish week)

Build the components in this order:
1. ScoreRing (used everywhere)
2. ScoreBadge (used in extension + lists)
3. SignalCard (dashboard primary)
4. CodeBlock (landing + docs)
5. LiveScoreLookup (landing only)
6. SignalBreakdown (dashboard)
7. ApiKeyCard (dashboard)
8. Stat, PageHeader, EmptyState, DataTable (utility)
9. Onboarding (last — only needed for first-time UX polish)

## Storybook?

**No.** Storybook adds maintenance overhead. Instead:
- Build a `/_internal/showcase` route in the dashboard app, dev-only
- Show every component with all variants
- Use this to visually QA changes

## Build Notes (for Claude Code)

- All components are React Server Components by default
- Mark `'use client'` only when the component needs state, effects, or browser APIs
- Use `clsx` (or `class-variance-authority`) for variant classes
- Strict types — never `any`
- Tests: render snapshots via Vitest + happy-dom for stable behavior tests; visual tests via Playwright screenshots
- Story-like: one component, one file, named exports, no default exports
