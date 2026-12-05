/**
 * NO GREEN COLORS DO NOT USE GREEN IN UI
 *
 * Lore color system — single source of truth.
 *
 * Tier 1: `palette`    raw calibrated steps, never consumed by components.
 * Tier 2: `semantic`   surfaces, text, borders, accent and status roles.
 * Tier 3: `readerChrome` / `dataViz` specialised palettes.
 *
 * CSS mirrors these values in `index.css` (light) and `appearance.css` (dark).
 * `tests/theme.test.ts` fails if the two drift apart.
 */

export const palette = {
  /** Warm paper — light-mode surfaces. */
  paper: {
    0: '#fffefb',
    1: '#fdfbf6',
    2: '#f8f5ee',
    3: '#f4f1ea',
    4: '#ece8df',
    5: '#e3ded4',
    6: '#cfc8ba',
    7: '#a8a091',
  },
  /** Cool ink — light-mode text. */
  ink: {
    4: '#636c7a',
    5: '#56606f',
    6: '#3b4451',
    7: '#242b35',
    8: '#14181f',
  },
  /** Cool navy — dark-mode surfaces. */
  navy: {
    0: '#050a14',
    1: '#08101d',
    2: '#101a2c',
    3: '#1a2740',
    4: '#243350',
    5: '#2e3f5e',
    6: '#3a4d6b',
    7: '#5c7292',
  },
  blue: {
    600: '#2454a5',
    700: '#1b4185',
  },
  gold: {
    300: '#ead6ae',
    700: '#855f22',
  },
} as const;

export const semantic = {
  light: {
    surface: {
      canvas: palette.paper[3],
      sunken: palette.paper[4],
      1: palette.paper[1],
      2: palette.paper[0],
      3: palette.paper[0],
      /** Neutral chip / secondary-control fill — recessed below surface-1. */
      subtle: palette.paper[4],
    },
    text: {
      primary: palette.ink[8],
      secondary: palette.ink[5],
      tertiary: palette.ink[4],
      deep: '#0b0f15',
      onAccent: palette.paper[0],
    },
    border: {
      subtle: palette.paper[5],
      control: '#8a8373',
      strong: palette.paper[7],
    },
    accent: {
      DEFAULT: palette.blue[600],
      hover: palette.blue[700],
      soft: '#e4edfb',
    },
    status: {
      success: { fg: '#1c6b47', bg: '#e6f2ea', border: '#bcd9c7' },
      warning: { fg: '#8a5a12', bg: '#fbf0dc', border: '#e8d3ac' },
      danger: { fg: '#973c36', bg: '#faeae5', border: '#ebc4bd' },
      info: { fg: '#1f5f9e', bg: '#e6f0f9', border: '#c2d8ea' },
    },
    editorial: {
      gold: palette.gold[700],
      goldSoft: palette.gold[300],
      art: palette.blue[600],
      artSoft: '#e7effc',
      voice: '#875007',
      voiceSoft: '#fdf1dc',
      character: '#6c3fc0',
      characterSoft: '#f0e9fc',
    },
    storyPaper: '#fffaf0',
  },
  dark: {
    surface: {
      canvas: palette.navy[1],
      sunken: palette.navy[0],
      1: palette.navy[3],
      2: palette.navy[4],
      3: palette.navy[5],
      subtle: palette.navy[2],
    },
    text: {
      primary: '#e8eef8',
      secondary: '#a9b7cc',
      tertiary: '#8fa0b8',
      deep: '#f4f8ff',
      onAccent: '#0e1a2c',
    },
    border: {
      subtle: '#2a3a55',
      control: palette.navy[7],
      strong: palette.navy[6],
    },
    accent: {
      DEFAULT: '#a5c6f2',
      hover: '#c2d9f8',
      soft: '#1c2f49',
    },
    status: {
      success: { fg: '#8ed3ab', bg: '#16291f', border: '#2f4a3a' },
      warning: { fg: '#ecc98c', bg: '#2b2417', border: '#4a3d28' },
      danger: { fg: '#f6b3ab', bg: '#331e1d', border: '#5c3835' },
      info: { fg: '#a4c8ec', bg: '#16263a', border: '#2f4460' },
    },
    editorial: {
      gold: '#d9b877',
      goldSoft: '#4a3b22',
      art: '#a5c6f2',
      artSoft: '#1c2f49',
      voice: '#ecc98c',
      voiceSoft: '#2b2417',
      character: '#c9b8ec',
      characterSoft: '#2a2438',
    },
    storyPaper: '#fffaf0',
  },
} as const;

/** Immersive media chrome — intentionally dark in every theme. */
export const readerChrome = {
  background: '#0b0e14',
  surface: '#161b24',
  text: '#f2f5f9',
  muted: '#b9c2d0',
} as const;

/**
 * Categorical data-viz ramps with matched OKLCH lightness
 * (light L 0.52–0.57, dark L 0.75–0.79) so no series dominates.
 */
export const dataViz = {
  light: ['#3d6fbf', '#1f7a72', '#3f7a3a', '#a06a12', '#a85a2e', '#6b5bb5'],
  dark: ['#8fb4ea', '#6fc7bd', '#93c98c', '#e0b26a', '#e59a72', '#b3a6e8'],
} as const;

/** Browser chrome / PWA colors. Keep `index.html` and `vite.config.ts` in sync. */
export const themeColor = {
  light: semantic.light.surface.canvas,
  dark: semantic.dark.surface.canvas,
} as const;

export type ThemeName = keyof typeof semantic;
export type StatusRole = keyof typeof semantic.light.status;
