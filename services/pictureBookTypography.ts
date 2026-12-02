import type { ChildrensBackdropStyle, PicturePage } from '../types';

export const STORY_PAPER = '#fffaf0';
export const DEFAULT_STORY_SIZE = 22;
export const MIN_STORY_SIZE = 20;
export const MAX_STORY_SIZE = 32;

export function getStoryFontSize(size?: number): number {
  return typeof size === 'number' && Number.isFinite(size)
    ? Math.min(MAX_STORY_SIZE, Math.max(MIN_STORY_SIZE, size))
    : DEFAULT_STORY_SIZE;
}

const DARK_TEXT = '#182231';
const LIGHT_TEXT = '#fffdf8';

export function storyColorRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex) ? hex.replace(/[^#]/g, (digit) => digit + digit) : hex;
  if (!/^#[0-9a-f]{6}$/i.test(normalized)) return [24, 34, 49];
  return [1, 3, 5].map((index) => parseInt(normalized.slice(index, index + 2), 16)) as [number, number, number];
}

function luminance(color: [number, number, number]): number {
  const [r, g, b] = color.map((component) => {
    const value = component / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

export function getReadableStoryColor(requested: string, background = STORY_PAPER): string {
  const base = luminance(storyColorRgb(background));
  const text = luminance(storyColorRgb(requested));
  const contrast = (Math.max(base, text) + 0.05) / (Math.min(base, text) + 0.05);
  if (contrast >= 7 && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(requested)) return requested;
  return base < 0.16 ? LIGHT_TEXT : DARK_TEXT;
}

export function getStoryTextBackdrop(style: ChildrensBackdropStyle, darkArtwork: boolean, textColor: string) {
  const dark = style === 'dark-scrim' ||
    ((style === 'blended' || style === 'frosted-light' || style === 'none') && darkArtwork);
  const rgb: [number, number, number] = dark ? [13, 19, 31] : [255, 250, 240];
  const opacity = 0.92;
  return {
    shade: `rgba(${rgb.join(',')},${opacity})`,
    clear: `rgba(${rgb.join(',')},0)`,
    text: getReadableStoryColor(textColor, dark ? '#202632' : '#ebe6dd'),
    feather: style === 'none' ? 0.055 : 0.12,
  };
}

export function getPicturePageTextPlacement(
  page: Pick<PicturePage, 'layout' | 'storyText'>,
  fontSize: number,
  aspectRatio: number,
) {
  if (page.layout === 'facing-text-left-art-right') return { placement: 'facing', reserve: 0 } as const;
  if (page.layout === 'framed-vignette') return { placement: 'framed', reserve: 0 } as const;

  const size = getStoryFontSize(fontSize);
  const charsPerLine = Math.max(22, Math.floor(46 * aspectRatio * DEFAULT_STORY_SIZE / size));
  const text = (page.storyText || '').trim();
  const lines = text ? text.split(/\r?\n/).reduce((count, line) => count + Math.max(1, Math.ceil(line.trim().length / charsPerLine)), 0) : 0;
  const needed = 17 + Math.ceil(lines * size * 0.25 * Math.max(0.9, aspectRatio));
  if (needed > 42) return { placement: 'framed', reserve: 0 } as const;

  return {
    placement: page.layout === 'full-bleed-text-top' ? 'top' : 'bottom',
    reserve: Math.max(33, needed),
  } as const;
}
