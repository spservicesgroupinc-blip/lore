/**
 * Lore Motion System — Single source of truth for animation tokens.
 *
 * All components consume these tokens via CSS custom properties.
 * Values are mirrored in `index.css` and guarded by prefers-reduced-motion.
 */

export const motion = {
  /** Spring configurations for physics-based motion */
  springs: {
    /** Snappy press/tap feedback — 120ms perceived */
    press: { damping: 22, stiffness: 320, mass: 0.8 },
    /** Standard UI transitions — 180ms perceived */
    ui: { damping: 24, stiffness: 280, mass: 1 },
    /** Modal/dialog entrance — 240ms perceived */
    modal: { damping: 26, stiffness: 220, mass: 1.2 },
    /** Sheet/drawer slide — 280ms perceived */
    sheet: { damping: 28, stiffness: 180, mass: 1.4 },
    /** Page/content transitions — 320ms perceived */
    page: { damping: 30, stiffness: 160, mass: 1.6 },
    /** Gentle shake for validation errors */
    shake: { damping: 12, stiffness: 400, mass: 0.6 },
    /** Icon pop/state sync */
    pop: { damping: 18, stiffness: 360, mass: 0.7 },
    /** Staggered list item entrance */
    stagger: { damping: 26, stiffness: 200, mass: 1.1 },
  } as const,

  /** Duration tokens (ms) — fallback for non-spring animations */
  durations: {
    instant: 0,
    fast: 100,
    press: 120,
    ui: 180,
    modal: 240,
    sheet: 280,
    page: 320,
    slow: 400,
  } as const,

  /** Easing curves — CSS cubic-bezier strings */
  easings: {
    /** Standard ease-out for most UI */
    easeOut: 'cubic-bezier(0.22, 0.75, 0.27, 1)',
    /** Spring-like ease for modals/sheets */
    springOut: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
    /** Quick press feedback */
    press: 'cubic-bezier(0.4, 0, 0.2, 1)',
    /** Gentle shake oscillation */
    shake: 'cubic-bezier(0.4, 0, 0.6, 1)',
    /** Linear for continuous motion */
    linear: 'linear',
  } as const,

  /** Transform scales for press/tap states */
  scales: {
    press: 0.97,
    pressCard: 0.98,
    pressIcon: 0.92,
    modalBackdrop: 0.94, // background scale when modal opens
    pop: 1.15, // icon pop on state change
  } as const,

  /** Opacity values for dimming */
  opacity: {
    press: 0.85,
    disabled: 0.55,
    backdrop: 0.48,
    overlay: 0.6,
  } as const,

  /** Stagger delays for list entrances (ms) */
  stagger: {
    item: 35, // delay between items
    max: 300, // max total stagger duration
  } as const,

  /** Z-index layers for spatial continuity */
  zIndex: {
    toast: 60,
    modal: 50,
    sheet: 45,
    dropdown: 40,
    header: 35,
    fab: 30,
  } as const,

  /** Border radius for modal backdrop scaling */
  radius: {
    modalBackdrop: '16px',
    sheet: '18px 18px 0 0',
  } as const,
} as const;

/** Type exports for consumers */
export type SpringConfig = typeof motion.springs.ui;
export type DurationToken = keyof typeof motion.durations;
export type EasingToken = keyof typeof motion.easings;
export type ScaleToken = keyof typeof motion.scales;

/** Convert spring config to CSS transition string for simple cases */
export function springToTransition(spring: SpringConfig, property = 'transform') {
  // Approximate spring as cubic-bezier with duration
  const duration = spring === motion.springs.press ? motion.durations.press
    : spring === motion.springs.ui ? motion.durations.ui
    : spring === motion.springs.modal ? motion.durations.modal
    : spring === motion.springs.sheet ? motion.durations.sheet
    : spring === motion.springs.page ? motion.durations.page
    : spring === motion.springs.shake ? 80
    : spring === motion.springs.pop ? 160
    : motion.durations.ui;
  return `${property} ${duration}ms ${motion.easings.easeOut}`;
}

/** Generate CSS custom property name from token path */
export function cssVar(path: string): string {
  return `--lore-motion-${path.replace(/\./g, '-')}`;
}

/** All motion CSS custom properties as a record for injection */
export const motionCssVars: Record<string, string> = {
  // Springs (exposed as individual values for potential JS use)
  '--lore-motion-spring-press-damping': String(motion.springs.press.damping),
  '--lore-motion-spring-press-stiffness': String(motion.springs.press.stiffness),
  '--lore-motion-spring-press-mass': String(motion.springs.press.mass),
  '--lore-motion-spring-ui-damping': String(motion.springs.ui.damping),
  '--lore-motion-spring-ui-stiffness': String(motion.springs.ui.stiffness),
  '--lore-motion-spring-ui-mass': String(motion.springs.ui.mass),
  '--lore-motion-spring-modal-damping': String(motion.springs.modal.damping),
  '--lore-motion-spring-modal-stiffness': String(motion.springs.modal.stiffness),
  '--lore-motion-spring-modal-mass': String(motion.springs.modal.mass),
  '--lore-motion-spring-sheet-damping': String(motion.springs.sheet.damping),
  '--lore-motion-spring-sheet-stiffness': String(motion.springs.sheet.stiffness),
  '--lore-motion-spring-sheet-mass': String(motion.springs.sheet.mass),
  '--lore-motion-spring-page-damping': String(motion.springs.page.damping),
  '--lore-motion-spring-page-stiffness': String(motion.springs.page.stiffness),
  '--lore-motion-spring-page-mass': String(motion.springs.page.mass),
  '--lore-motion-spring-shake-damping': String(motion.springs.shake.damping),
  '--lore-motion-spring-shake-stiffness': String(motion.springs.shake.stiffness),
  '--lore-motion-spring-shake-mass': String(motion.springs.shake.mass),
  '--lore-motion-spring-pop-damping': String(motion.springs.pop.damping),
  '--lore-motion-spring-pop-stiffness': String(motion.springs.pop.stiffness),
  '--lore-motion-spring-pop-mass': String(motion.springs.pop.mass),
  '--lore-motion-spring-stagger-damping': String(motion.springs.stagger.damping),
  '--lore-motion-spring-stagger-stiffness': String(motion.springs.stagger.stiffness),
  '--lore-motion-spring-stagger-mass': String(motion.springs.stagger.mass),

  // Durations
  '--lore-motion-duration-instant': `${motion.durations.instant}ms`,
  '--lore-motion-duration-fast': `${motion.durations.fast}ms`,
  '--lore-motion-duration-press': `${motion.durations.press}ms`,
  '--lore-motion-duration-ui': `${motion.durations.ui}ms`,
  '--lore-motion-duration-modal': `${motion.durations.modal}ms`,
  '--lore-motion-duration-sheet': `${motion.durations.sheet}ms`,
  '--lore-motion-duration-page': `${motion.durations.page}ms`,
  '--lore-motion-duration-slow': `${motion.durations.slow}ms`,

  // Easings
  '--lore-motion-easing-ease-out': motion.easings.easeOut,
  '--lore-motion-easing-spring-out': motion.easings.springOut,
  '--lore-motion-easing-press': motion.easings.press,
  '--lore-motion-easing-shake': motion.easings.shake,
  '--lore-motion-easing-linear': motion.easings.linear,

  // Scales
  '--lore-motion-scale-press': String(motion.scales.press),
  '--lore-motion-scale-press-card': String(motion.scales.pressCard),
  '--lore-motion-scale-press-icon': String(motion.scales.pressIcon),
  '--lore-motion-scale-modal-backdrop': String(motion.scales.modalBackdrop),
  '--lore-motion-scale-pop': String(motion.scales.pop),

  // Opacity
  '--lore-motion-opacity-press': String(motion.opacity.press),
  '--lore-motion-opacity-disabled': String(motion.opacity.disabled),
  '--lore-motion-opacity-backdrop': String(motion.opacity.backdrop),
  '--lore-motion-opacity-overlay': String(motion.opacity.overlay),

  // Stagger
  '--lore-motion-stagger-item': `${motion.stagger.item}ms`,
  '--lore-motion-stagger-max': `${motion.stagger.max}ms`,

  // Z-index
  '--lore-motion-z-toast': String(motion.zIndex.toast),
  '--lore-motion-z-modal': String(motion.zIndex.modal),
  '--lore-motion-z-sheet': String(motion.zIndex.sheet),
  '--lore-motion-z-dropdown': String(motion.zIndex.dropdown),
  '--lore-motion-z-header': String(motion.zIndex.header),
  '--lore-motion-z-fab': String(motion.zIndex.fab),

  // Radius
  '--lore-motion-radius-modal-backdrop': motion.radius.modalBackdrop,
  '--lore-motion-radius-sheet': motion.radius.sheet,
};