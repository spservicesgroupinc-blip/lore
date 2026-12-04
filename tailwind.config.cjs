/** @type {import('tailwindcss').Config} */

// Tier 1 — real green ramp. `emerald` is aliased to it so existing
// success usages resolve to green instead of blue.
const green = {
  50: '#eef7f1',
  100: '#d7ecdf',
  200: '#b3dcc4',
  300: '#86c5a4',
  400: '#55a97f',
  500: '#2f8a5f',
  600: '#1c6b47',
  700: '#175438',
  800: '#123f2b',
  900: '#0e3122',
  950: '#072015',
};

module.exports = {
  content: ['./index.html', './{App,index}.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // ---- Legacy palettes (migrate to semantic names, then delete) ----
        blue: {
          50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa',
          500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8', 800: '#1e40af', 900: '#1e3a8a', 950: '#172554',
        },
        slate: {
          50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 300: '#cbd5e1', 400: '#94a3b8',
          500: '#64748b', 600: '#475569', 700: '#334155', 800: '#1e293b', 900: '#0f172a', 950: '#020617',
        },
        emerald: green,

        // ---- Tier 2: semantic aliases (channel triplets enable /opacity) ----
        canvas: 'rgb(var(--surface-canvas-rgb, 244 241 234) / <alpha-value>)',
        surface: {
          1: 'rgb(var(--surface-1-rgb, 253 251 246) / <alpha-value>)',
          2: 'rgb(var(--surface-2-rgb, 255 254 251) / <alpha-value>)',
          3: 'rgb(var(--surface-3-rgb, 255 254 251) / <alpha-value>)',
          sunken: 'rgb(var(--surface-sunken-rgb, 236 232 223) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--text-primary-rgb, 20 24 31) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary-rgb, 86 96 111) / <alpha-value>)',
          tertiary: 'rgb(var(--text-tertiary-rgb, 104 113 127) / <alpha-value>)',
          inverse: 'rgb(var(--text-inverse-rgb, 253 251 246) / <alpha-value>)',
        },
        hairline: 'rgb(var(--border-subtle-rgb, 227 222 212) / <alpha-value>)',
        control: 'rgb(var(--border-control-rgb, 138 131 115) / <alpha-value>)',
        accent: {
          DEFAULT: 'rgb(var(--accent-rgb, 36 84 165) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover-rgb, 27 65 133) / <alpha-value>)',
          soft: 'rgb(var(--accent-soft-rgb, 228 237 251) / <alpha-value>)',
          contrast: 'rgb(var(--accent-contrast-rgb, 255 254 251) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'rgb(var(--success-rgb, 28 107 71) / <alpha-value>)',
          soft: 'rgb(var(--success-soft-rgb, 230 242 234) / <alpha-value>)',
          line: 'rgb(var(--success-border-rgb, 188 217 199) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'rgb(var(--warning-rgb, 138 90 18) / <alpha-value>)',
          soft: 'rgb(var(--warning-soft-rgb, 251 240 220) / <alpha-value>)',
          line: 'rgb(var(--warning-border-rgb, 232 211 172) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'rgb(var(--danger-rgb, 151 60 54) / <alpha-value>)',
          soft: 'rgb(var(--danger-soft-rgb, 250 234 229) / <alpha-value>)',
          line: 'rgb(var(--danger-border-rgb, 235 196 189) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'rgb(var(--info-rgb, 31 95 158) / <alpha-value>)',
          soft: 'rgb(var(--info-soft-rgb, 230 240 249) / <alpha-value>)',
          line: 'rgb(var(--info-border-rgb, 194 216 234) / <alpha-value>)',
        },
        story: 'rgb(var(--story-paper-rgb, 255 250 240) / <alpha-value>)',
      },
      borderColor: {
        DEFAULT: 'rgb(var(--border-subtle-rgb, 227 222 212) / <alpha-value>)',
      },
      ringColor: {
        DEFAULT: 'rgb(var(--accent-rgb, 36 84 165) / <alpha-value>)',
      },
      boxShadow: {
        soft: 'var(--lore-shadow-soft)',
        lift: 'var(--lore-shadow-lift)',
        overlay: 'var(--lore-shadow-overlay)',
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};
