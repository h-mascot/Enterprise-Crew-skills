# 2026 UI Hill-Climb Design & UX Rubric (0–10)

Canonical 10-dimension scoring standard for [`../SKILL.md`](../SKILL.md), combining visual design evaluation, Laws of UX heuristics, and 2026 web craft standards.

---

## Calibration Anchors (Anti-Inflation)

- **0–3 (Broken):** Unusable layout, broken flows, severe visual collisions, or pervasive P0 failures.
- **4–5 (Prototype / Capped):** Generic AI-slop defaults, missing core states, unreadable contrast, or hard-capped by an unresolved P0 defect.
- **6 (Functional Baseline):** Works and reads clearly, yet shows clear hierarchy, rhythm, dark-mode, mobile, or originality debt.
- **7 (Solid Shipped):** Cohesive interface with dependable states; minor cross-viewport or polish gaps remain.
- **8 (Strong 2026 Craft):** Intentional typography, color temperature, responsive choreography, zero P0s, and clean light/dark parity; small refinements remain.
- **9 (Exceptional):** Unmistakably crafted, authoritative visual identity, razor-sharp 10-second comprehension, and seamless across desktop/tablet/mobile and light/dark.
- **10 (Rare Benchmark Perfection):** Zero cited defects across every viewport, theme, state, and original composition check. **Never award a courtesy 10/10.**

---

## P0 Hard-Cap Rules (Blocks Convergence)

Any single unresolved P0 item caps its dimension(s) at **`<= 5/10`** and blocks completion regardless of overall score:

1. **Dead interactive control:** Links to `#`, dead chevrons, unmapped buttons, or controls that perform an action without visible feedback or state change.
2. **Horizontal overflow:** `scrollWidth > innerWidth` at `1440px`, `768px`, or `390px` (and `320px` when tested).
3. **Fixed/sticky collision or clipping:** Sticky headers, footers, players, floating pills, or mobile nav bars overlapping interactive content or clipping lifecycle labels/buttons.
4. **WCAG AA contrast failure:** Measured contrast `< 4.5:1` for body/meta text or `< 3:1` for large text/UI controls in either light or dark theme (never exempt "muted" timestamps or captions).
5. **Runtime errors:** Non-zero JS console errors, uncaught page exceptions, HTTP 5xx, or failed API calls during normal flow traversal.
6. **Dishonest UI or copy contradiction:** Fake metrics, simulated waveforms, or copy promising capabilities/integrations the real app does not execute.

---

## The 10 Core 2026 Design Dimensions

### 1. Visual Hierarchy & 10-Second Clarity
- **Standard:** One unmistakable primary focal point per view; a cold user understands what the product/screen does and what action to take next within 10 seconds (`Selective Attention`, `Von Restorff Effect`, `Occam's Razor`).
- **Fail signals:** Multiple competing primary CTAs, repeated safety/chrome banners crowding the workspace, buried primary action, decorative boxes that obscure structure.

### 2. Typography & Editorial Craft
- **Standard:** Intentional typeface choice (never browser defaults or unstyled Inter everywhere); tight negative tracking and controlled leading on display headings; intermediate weights (`500` Medium / `600` SemiBold) rather than only `400`/`700`; `font-variant-numeric: tabular-nums` on numbers, timestamps, counters, and tables; `text-wrap: balance` on headings and `text-wrap: pretty` on prose to prevent widows/orphans; `~65ch` prose reading width; sentence-case headers.
- **Fail signals:** Unstyled system fonts, wall-to-wall 120ch prose, jumping numeric columns, orphaned single words on headlines, all-caps subheaders everywhere, Title Case On Every Heading.

### 3. Color System, Surfaces & Light/Dark Parity
- **Standard:** Maximum **one** purposeful accent color (desaturated `< 80%` saturation); strictly consistent gray temperature (all warm OR all cool neutrals — never mixed); off-black or deeply tinted dark surfaces (`#0a0a0a`, `#121212`, or brand-tinted dark — never pure `#000000` void); background-tinted shadows sharing one light source; intentional light and dark theme parity including transparent/dark-safe icons and badges.
- **Fail signals:** Purple/blue "AI gradient" wallpaper, multiple clashing accents, sudden dark band pasted inside a light page, white-boxed logos/icons in dark mode, low-contrast muted meta text.

### 4. Layout Rhythm, Composition & Responsive Integrity
- **Standard:** Intentional CSS Grid proportions and spacing rhythm; `min-height: 100dvh` (never `100vh` mobile jump); varied border radii (tighter inside, softer outside); bottom-aligned card CTAs and synchronized feature baselines; crisp transitions across `1440px`, `768px`, and `390px` (and `320px` stress check); zero fixed-bar overlap/clipping; full-bleed mobile grid utilization without narrow unused gutters.
- **Fail signals:** Generic 3-equal-card feature row with border + shadow + white box on everything, identical top/bottom padding everywhere, awkward tablet wraps, squished mobile headers/bars.

### 5. Contrast & Accessibility (WCAG AA+)
- **Standard:** Verified `>= 4.5:1` body text and `>= 3:1` large/UI contrast in both light and dark modes (check calculated hex ratios, do not eyeball); visible, shape-matched `:focus-visible` rings on every interactive element (including round buttons); semantic HTML landmarks (`<nav>`, `<main>`, `<article>`, `<aside>`, `<section>`); `aria-live` / `role="log"` for dynamic updates; `aria-checked`/`aria-selected` on toggles/segments; focus-trap + `inert` + `Escape` close on overlays; meaningful `alt` text and "skip to content" link on content sites.
- **Fail signals:** Color-only status cues, invisible keyboard focus, generic `div` soup, arbitrary `z-index: 9999`, focus ring mismatched to button radius.

### 6. Touch Ergonomics & Interaction Mechanics
- **Standard:** Every interactive target `>= 44×44px` (mobile/touch) with adequate separation; zero dead controls or `#` links; clear `:hover`, `:active` (`scale(0.98)` / `translateY(1px)`), and current-page active nav styling; `< 400ms` visual acknowledgement (`Doherty Threshold`); on phone/tablet master-detail views, row selection visibly opens the detail view and Back preserves filters and pagination (`Fitts's Law`, `Zeigarnik Effect`).
- **Fail signals:** Tiny `28px`/`38px` mobile icon targets, silent clicks, stale audio/selection state across rapid item switches, Back button dropping pagination/search state.

### 7. Motion & Micro-Interactions
- **Standard:** Purposeful transitions (`180–300ms` or spring curve) strictly on GPU-composited properties (`transform`, `opacity`); subtle tactile press feedback; smooth disclosure transitions; complete `prefers-reduced-motion: reduce` override disabling non-essential motion.
- **Fail signals:** Instant jarring snaps, slow layout-thrashing `top`/`left`/`width`/`height` animations, gratuitous decorative bounce/parallax blocking interaction, missing reduced-motion support.

### 8. System States & Truthful UX
- **Standard:** Shape-matched loading skeletons (not bare spinners), composed "getting started" empty states, actionable inline error recovery with retry (never `window.alert()`), truthful fallback states when optional data/audio is absent, and recoverable interrupted flows (`Peak-End Rule`, `Postel's Law`, `Zeigarnik Effect`). Remember the `Aesthetic-Usability Effect`: visual polish never excuses a broken task path.
- **Fail signals:** Blank screens on empty lists, silent hangs, generic "Oops!" errors, optimistic UI faking unsaved mutations, fake round numbers (`99.99%`, `50%`).

### 9. Copy Craft & Zero AI-Slop
- **Standard:** Direct, plain, active voice; consistent second-person `"you"` framing where user-empowering; concise scannable labels (icons paired with text labels outside universal icons); zero AI writing clichés ("Elevate", "Seamless", "Unleash", "Next-Gen", "Game-changer", "Delve", "Tapestry", "In the world of..."); realistic domain examples; calm confirmations without exclamation-mark hype.
- **Fail signals:** Lorem Ipsum, "John Doe" / "Acme Corp" / "Nexus", contradictory claims across pages, raw markdown markers rendered literally in UI, verbose onboarding walls (`Paradox of the Active User`).

### 10. Navigation Coherence, Originality & Cross-View Polish
- **Standard:** Coherent top/side/mobile navigation across all views (including detail panels, drawers, 404, and settings); zero orphan surfaces or buttons linking to their own current route; consistent icon stroke weights and brand assets across every page; visible product identity that avoids literally cloning a reference site's section order, menu layout, or visual tropes (`Jakob's Law`, `Hick's Law`, `Tesler's Law`, `Serial Position Effect`).
- **Fail signals:** Two different logo sets on home vs. directory pages, broken relative assets, identical copy/section rhythm lifted wholesale from a reference competitor, unlabelled icon-only navigation.

---

## Optional Domain-Specific Dimensions

When the project warrants it, `BRIEF.md` may append 1–2 project-specific dimensions scored on the same 0–10 `new (prev)` scale — for example:
- **Originality vs. Named Reference** (how decisively the candidate breaks from a reference template while keeping clarity)
- **Motif Restraint & Semantic Role** (ensuring illustrations, orbs, diagrams, or cards earn their space rather than reading as wallpaper)
- **Domain Workflow Truthfulness** (accuracy of product-specific artifacts such as profile pages, transcripts, or staged approval receipts)
