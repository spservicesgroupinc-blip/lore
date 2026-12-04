import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { dataViz, palette, semantic, themeColor } from '../theme';

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function oklch(hex: string): { l: number; c: number } {
  const [r, g, b] = channels(hex).map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B) };
}

function rgbTriplet(hex: string): string {
  return channels(hex).join(' ');
}

test('semantic text pairs meet WCAG AA in both themes', () => {
  for (const [name, theme] of Object.entries(semantic)) {
    const surfaces = [theme.surface.canvas, theme.surface[1], theme.surface[2]];
    for (const surface of surfaces) {
      assert.ok(
        contrast(theme.text.primary, surface) >= 4.5,
        `${name}: text.primary on ${surface} is ${contrast(theme.text.primary, surface).toFixed(2)}:1`,
      );
      assert.ok(
        contrast(theme.text.secondary, surface) >= 4.5,
        `${name}: text.secondary on ${surface} is ${contrast(theme.text.secondary, surface).toFixed(2)}:1`,
      );
      assert.ok(
        contrast(theme.text.tertiary, surface) >= 4.5,
        `${name}: text.tertiary on ${surface} is ${contrast(theme.text.tertiary, surface).toFixed(2)}:1`,
      );
    }
    assert.ok(
      contrast(theme.text.onAccent, theme.accent.DEFAULT) >= 4.5,
      `${name}: onAccent/accent is ${contrast(theme.text.onAccent, theme.accent.DEFAULT).toFixed(2)}:1`,
    );
    assert.ok(
      contrast(theme.accent.DEFAULT, theme.surface[1]) >= 4.5,
      `${name}: accent on surface-1 is ${contrast(theme.accent.DEFAULT, theme.surface[1]).toFixed(2)}:1`,
    );
  }
});

test('semantic status pairs meet WCAG AA in both themes', () => {
  for (const [name, theme] of Object.entries(semantic)) {
    for (const [role, value] of Object.entries(theme.status)) {
      const ratio = contrast(value.fg, value.bg);
      assert.ok(ratio >= 4.5, `${name}: ${role} fg/bg is ${ratio.toFixed(2)}:1`);
    }
  }
});

test('interactive control borders meet the 3:1 non-text threshold', () => {
  for (const [name, theme] of Object.entries(semantic)) {
    const ratio = contrast(theme.border.control, theme.surface.canvas);
    assert.ok(ratio >= 3, `${name}: border.control on canvas is ${ratio.toFixed(2)}:1`);
  }
});

test('dark elevation roughly doubles the light tonal distance', () => {
  const lightDelta = oklch(semantic.light.surface[1]).l - oklch(semantic.light.surface.canvas).l;
  const darkDelta = oklch(semantic.dark.surface[1]).l - oklch(semantic.dark.surface.canvas).l;
  assert.ok(darkDelta >= 0.08, `dark canvas→surface-1 ΔL is ${(darkDelta * 100).toFixed(1)} points, expected ≥ 8`);
  assert.ok(
    darkDelta >= lightDelta * 2,
    `dark ΔL ${(darkDelta * 100).toFixed(1)} should be at least 2× light ${(lightDelta * 100).toFixed(1)}`,
  );
  assert.ok(
    oklch(semantic.dark.surface[2]).l > oklch(semantic.dark.surface[1]).l,
    'surface-2 must sit above surface-1 in dark mode',
  );
});

test('dark accents are lighter and less chromatic than light accents', () => {
  for (const role of ['success', 'warning', 'danger', 'info'] as const) {
    const light = oklch(semantic.light.status[role].fg);
    const dark = oklch(semantic.dark.status[role].fg);
    assert.ok(dark.l > light.l, `${role}: dark accent must be lighter`);
    assert.ok(dark.c <= light.c, `${role}: dark accent must not be more saturated`);
  }
  assert.ok(oklch(semantic.dark.accent.DEFAULT).c < oklch(semantic.light.accent.DEFAULT).c);
});

test('data-viz ramps hold a consistent perceived lightness', () => {
  for (const [name, ramp] of Object.entries(dataViz)) {
    const values = ramp.map((hex) => oklch(hex).l);
    const spread = Math.max(...values) - Math.min(...values);
    assert.ok(spread <= 0.06, `${name} data-viz lightness spread is ${spread.toFixed(3)}`);
  }
});

test('CSS tokens mirror theme.ts', () => {
  const lightCss = read('index.css');
  const darkCss = read('appearance.css');

  assert.ok(lightCss.includes(`--lore-paper-1: ${palette.paper[1]};`), 'light paper-1 drifted');
  assert.ok(lightCss.includes(`--lore-surface-1: var(--lore-paper-1);`), 'light surface-1 alias drifted');
  assert.ok(lightCss.includes(`--lore-surface-2: var(--lore-paper-0);`), 'light surface-2 alias drifted');
  assert.ok(lightCss.includes(`--lore-ink: var(--lore-ink-8);`), 'light ink alias drifted');
  assert.ok(lightCss.includes(`--lore-success: ${semantic.light.status.success.fg};`), 'light success drifted');
  assert.ok(lightCss.includes(`--lore-border-control: ${semantic.light.border.control};`), 'light control border drifted');

  assert.ok(darkCss.includes(`--lore-surface-canvas: ${semantic.dark.surface.canvas};`), 'dark canvas drifted');
  assert.ok(darkCss.includes(`--lore-surface-1: ${semantic.dark.surface[1]};`), 'dark surface-1 drifted');
  assert.ok(darkCss.includes(`--lore-surface-2: ${semantic.dark.surface[2]};`), 'dark surface-2 drifted');
  assert.ok(darkCss.includes(`--lore-ink: ${semantic.dark.text.primary};`), 'dark ink drifted');
  assert.ok(darkCss.includes(`--lore-muted: ${semantic.dark.text.secondary};`), 'dark muted drifted');
  assert.ok(darkCss.includes(`--lore-success: ${semantic.dark.status.success.fg};`), 'dark success drifted');
});

test('Tailwind RGB channels mirror the hex tokens', () => {
  const lightCss = read('index.css');
  const darkCss = read('appearance.css');
  const pairs: Array<[string, string, string]> = [
    ['--surface-canvas-rgb', semantic.light.surface.canvas, semantic.dark.surface.canvas],
    ['--surface-1-rgb', semantic.light.surface[1], semantic.dark.surface[1]],
    ['--text-primary-rgb', semantic.light.text.primary, semantic.dark.text.primary],
    ['--accent-rgb', semantic.light.accent.DEFAULT, semantic.dark.accent.DEFAULT],
    ['--success-rgb', semantic.light.status.success.fg, semantic.dark.status.success.fg],
  ];
  for (const [token, light, dark] of pairs) {
    assert.ok(lightCss.includes(`${token}: ${rgbTriplet(light)};`), `${token} light channel drifted`);
    assert.ok(darkCss.includes(`${token}: ${rgbTriplet(dark)};`), `${token} dark channel drifted`);
  }
});

test('success resolves to green, not blue', () => {
  const config = read('tailwind.config.cjs');
  assert.ok(config.includes('emerald: green'), 'emerald must alias the green ramp');
  assert.ok(!config.includes('emerald: {'), 'emerald must not declare its own ramp');
  assert.ok(config.includes("600: '#1c6b47'"), 'green-600 must be the success green');
  assert.ok(config.includes("500: '#2f8a5f'"), 'green-500 must be a real green');
});

test('browser chrome colors come from one source', () => {
  const html = read('index.html');
  const vite = read('vite.config.ts');
  assert.ok(html.includes(`content="${themeColor.light}"`), 'index.html light theme-color drifted');
  assert.ok(html.includes(`'${themeColor.dark}'`), 'index.html dark theme-color drifted');
  assert.ok(vite.includes('themeColor.light'), 'vite.config.ts must read themeColor');
});

test('the divergent system dark palette is gone', () => {
  const darkCss = read('appearance.css');
  assert.ok(
    !darkCss.includes(':root[data-theme="dark"][data-appearance="system"]'),
    'system dark must reuse the single dark palette',
  );
});
