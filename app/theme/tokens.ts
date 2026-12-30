// Design tokens — single source of truth. Color values here MUST stay in sync
// with tailwind.config.js `theme.extend.colors` (className usage like `bg-accent`
// reads from tailwind; direct RN styles read from here).
//
// Dark-only. Palette: the app should read as premium BLACK first — near-flat,
// almost no visible gradient, with only a whisper of wine warmth near the very
// bottom of the screen (see `gradient`). Glass surfaces are intentionally
// colorless (low-opacity white + hairline white border) so the background is
// what supplies any color, never the glass itself. Accent (powder pink) is
// reserved for active/selected states, primary CTAs, and small highlights —
// never a default/always-on fill. See colors.ts usage audit before adding a
// new always-on `bg-accent`.
export const colors = {
  bg: '#0D0D0D',
  surface: '#121012', // barely lifted off bg — non-glass raised fills (e.g. ScreenHeader)
  surface2: '#1A1517', // raised — inputs, skeleton, unselected chips
  text: '#EDEDED',
  muted: '#9A9298',
  accent: '#F7A6C1', // selection, focus, active icons, live states — sparing use only
  accentCta: '#E87BA5', // deeper pink — primary buttons only
  accentSoft: '#F7A6C133', // ~20% — glows for legitimate active states (radar, tab pill)
  success: '#3DDC84',
  danger: '#FF5C5C',
  // Glass surface fills (see components/Glass). Colorless (bg-tinted, not
  // pink) but genuinely DARK/opaque — this sits over live map content, and a
  // too-faint fill lets the map dominate and fights the legibility of
  // whatever's on the glass. Android has no real blur in its faux path, so
  // this opacity IS the Android equivalent of "blur amount." A thin white
  // hairline border still defines the edge. Target mix across any screen:
  // ~95% black, ~4% glass, ~1% accent — achieved by glass covering a small
  // fraction of the screen, not by the glass itself being faint.
  glassTint: '#0D0D0DB3', // bg-black at ~70% — darkens/obscures what's behind it
  // Tint for the REAL-blur path. glassTint's ~70% exists to stand in FOR blur
  // on the faux path; layering that much black over an actual backdrop blur
  // just buries it and you get a dark panel instead of glass. ~45% lets the
  // blurred content read through while keeping text legible.
  glassTintBlur: '#0D0D0D73',
  // ~24% white. Was 15%, which read as timid — on a dark surface the edge is
  // what actually defines the glass, so it needs to be seen. Kept below ~30%
  // deliberately: past that it stops reading as a lit edge and starts looking
  // like a drawn outline around a box.
  glassBorder: '#FFFFFF3D',
  // Darker/more-opaque translucent fill for the always-floating-over-map dock
  // chrome (tab bar, search/post card, driver header, recenter button) — these
  // sit over a MOVING map, so glassTint's ~70% opacity let raw map detail
  // bleed through unevenly (read as a "gradient"/dirty-window look). ~90%
  // opacity keeps that from happening while staying translucent enough (with
  // DarkGlass's sheen highlight) to still read as glass, not a flat panel.
  // Dock chrome tint, layered OVER a real backdrop blur. Two changes from the
  // old '#1A1517E6': neutral instead of magenta-tinted (surface2 is warm, and
  // at 90% across the whole dock that cast was very visible), and less opaque —
  // the blur is what hides the map now, so the fill no longer has to brute-force
  // it. A 90% fill over blur is just a dark bar; this keeps it reading as glass.
  // Over-map chrome. Neutral (the old #1A1517E6 was surface2, magenta-tinted,
  // and that cast was very visible at this coverage). ~82%: on Android there is
  // no real blur over the map (see DarkGlass), so opacity is the ONLY thing
  // keeping sharp map detail from punching through. Lower and it reads as a
  // dirty window; much higher and it stops being glass at all.
  dockGlassTint: '#18181AD1',
} as const;

// Background gradient stops + stop positions (expo-linear-gradient, top →
// bottom). Near-flat black for most of the screen — the transition should
// barely be noticeable, never a visible "pink screen."
export const gradient = ['#090909', '#0D0D0D', '#141113'] as const;
export const gradientLocations = [0, 0.7, 1] as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

// Card radii bumped for the glass language (glass corners 20–28px).
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, pill: 999 } as const;

export const fontSize = { xs: 12, sm: 14, base: 16, lg: 20, xl: 28, xxl: 34 } as const;

// Motion — subtle, professional, 150–300ms. `spring` is tuned to be
// critically/slightly-over damped (no overshoot) for premium, Apple/Arc-like
// settle: for stiffness 220 + mass 1, critical damping ≈ 29.7, so damping 30
// stops precisely with no bounce. `pressScale`/`pressLift` drive the shared
// Pressable micro-interaction. All motion is gated by useReducedMotion at the
// call site.
export const motion = {
  fast: 150,
  base: 220,
  slow: 300,
  spring: { damping: 30, stiffness: 220, mass: 1 },
  pressScale: 0.97,
  // The match moment only (picked by feel: bounce 45%, 0.40s, 1.0s pause).
  // Too lively for everyday UI, which stays on `spring`. The ride card gets
  // half the bounce so it never covers the driver's name.
  match: {
    spring: { mass: 1, stiffness: 247, damping: 17.3 },
    cardSpring: { mass: 1, stiffness: 247, damping: 24.4 },
    tickSpring: { mass: 1, stiffness: 504, damping: 24.7 },
    hold: 1000,
  },
} as const;

// Superseded by components/DarkGlass.tsx (a real translucent fill + sheen
// highlight, not a flat opaque style object — see that file for why).
