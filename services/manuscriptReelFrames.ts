import type { MovieRenderSettings, MovieScene, TimelinePosition } from './bookVideoEngine';

const INK = '#101016';
const PAPER = '#fff9ef';
const TITLE_FONT = 'Georgia, serif';
const CAPTION_FONT = 'Arial, sans-serif';

function measureLines(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const extended = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(extended).width > width) {
      lines.push(line);
      line = word;
    } else {
      line = extended;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  maxHeight: number,
  maxSize: number,
  font: string,
) {
  let size = maxSize;
  let lines: string[];
  let lineHeight: number;
  do {
    ctx.font = `700 ${size}px ${font}`;
    lines = measureLines(ctx, text, width);
    lineHeight = size * 1.12;
    if (lines.length * lineHeight <= maxHeight && lines.every((line) => ctx.measureText(line).width <= width)) break;
    size *= 0.92;
  } while (size >= 5);
  return { lines, lineHeight, size, height: lines.length * lineHeight, font };
}

function paintText(
  ctx: CanvasRenderingContext2D,
  block: ReturnType<typeof fitText>,
  x: number,
  y: number,
  width: number,
) {
  ctx.font = `700 ${block.size}px ${block.font}`;
  ctx.textBaseline = 'middle';
  block.lines.forEach((line, index) => ctx.fillText(line, x, y + (index + 0.5) * block.lineHeight, width));
}

function paintStudioBackdrop(ctx: CanvasRenderingContext2D, accent: string, drift: number, sceneIndex: number) {
  const { width, height } = ctx.canvas;
  const x = width * (0.56 + 0.14 * Math.sin(sceneIndex * 2.3 + drift));
  const y = height * (0.32 + 0.045 * Math.cos(sceneIndex + drift));
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  const bloom = ctx.createRadialGradient(x, y, 0, x, y, width * 0.91);
  bloom.addColorStop(0, accent);
  bloom.addColorStop(1, INK);
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, width, height);

  ctx.globalAlpha = 0.17;
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1, width * 0.0011);
  const radius = width * (0.22 + drift * 0.025);
  for (const spread of [0, 0.017, 0.038]) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius + width * spread, (radius + width * spread) * 1.68, 0.52, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPromoBeat(
  ctx: CanvasRenderingContext2D,
  scene: MovieScene,
  accent: string,
  showSubtitles: boolean,
  position: TimelinePosition,
) {
  const { width, height } = ctx.canvas;
  // Reserve room for app chrome, including the action rail on the right.
  const x = width * 0.085;
  const usableWidth = width * 0.735;
  const textEnd = height * 0.77;
  const headline = fitText(ctx, scene.reelHeadline || scene.text, usableWidth, height * 0.16, width * 0.089, TITLE_FONT);
  const caption = showSubtitles && scene.reelHeadline?.trim() !== scene.text.trim()
    ? fitText(ctx, scene.text, usableWidth * 0.95, height * 0.067, width * 0.036, CAPTION_FONT)
    : null;
  const captionGap = caption?.lines.length ? height * 0.015 : 0;
  const headlineTop = textEnd - (caption?.height ?? 0) - captionGap - headline.height;

  const scrim = ctx.createLinearGradient(0, 0, 0, height);
  scrim.addColorStop(0, 'rgba(16, 16, 22, 0.1)');
  scrim.addColorStop(0.36, 'rgba(16, 16, 22, 0.09)');
  scrim.addColorStop(Math.max(0.4, headlineTop / height), 'rgba(16, 16, 22, 0.82)');
  scrim.addColorStop(0.85, INK);
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, width, height);

  const settle = Math.max(0, 1 - position.localTimeSec / 0.42);
  const offset = width * 0.016 * settle * settle;
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.fillRect(x, headlineTop - height * 0.018 + offset, width * (0.078 - 0.025 * settle), Math.max(2, height * 0.0025));
  ctx.fillStyle = PAPER;
  paintText(ctx, headline, x, headlineTop + offset, usableWidth);
  if (caption) {
    ctx.fillStyle = '#eee9e7';
    paintText(ctx, caption, x, headlineTop + headline.height + captionGap + offset, usableWidth * 0.95);
  }
}

function drawBookCover(ctx: CanvasRenderingContext2D, image: HTMLImageElement, center: number) {
  const { width, height } = ctx.canvas;
  const scale = Math.min(width * 0.47 / image.naturalWidth, height * 0.37 / image.naturalHeight);
  const coverWidth = image.naturalWidth * scale;
  const coverHeight = image.naturalHeight * scale;
  const x = center - coverWidth / 2;
  const y = height * 0.31 - coverHeight / 2;
  ctx.save();
  ctx.shadowColor = '#09090c';
  ctx.shadowBlur = width * 0.045;
  ctx.shadowOffsetY = height * 0.016;
  ctx.drawImage(image, x, y, coverWidth, coverHeight);
  ctx.restore();
  ctx.strokeStyle = '#ffffff60';
  ctx.lineWidth = Math.max(1, width * 0.001);
  ctx.strokeRect(x, y, coverWidth, coverHeight);
}

function drawEndCard(
  ctx: CanvasRenderingContext2D,
  settings: MovieRenderSettings,
  scene: MovieScene,
  accent: string,
  image: HTMLImageElement | undefined,
) {
  const { width, height } = ctx.canvas;
  const center = width * 0.455;
  const textWidth = width * 0.73;
  const hasCover = Boolean(scene.reelCover && image?.naturalWidth && image.naturalHeight);
  if (image && hasCover) drawBookCover(ctx, image, center);

  const title = fitText(ctx, settings.title, textWidth, height * 0.135, width * (hasCover ? 0.068 : 0.096), TITLE_FONT);
  const author = fitText(ctx, settings.authorName, textWidth, height * 0.05, width * 0.036, CAPTION_FONT);
  const titleTop = height * (hasCover ? 0.585 : 0.48) - title.height / 2;
  const badgeY = height * 0.75;
  ctx.textAlign = 'center';
  ctx.fillStyle = PAPER;
  paintText(ctx, title, center, titleTop, textWidth);
  ctx.fillStyle = '#eee9e7';
  paintText(ctx, author, center, titleTop + title.height + height * 0.012, textWidth);

  const cta = settings.reel!.cta;
  const action = fitText(ctx, cta, width * 0.58, height * 0.04, width * 0.036, CAPTION_FONT);
  const labelWidth = Math.min(width * 0.58, Math.max(0, ...action.lines.map(line => ctx.measureText(line).width)));
  const pillWidth = labelWidth + width * 0.105;
  const pillHeight = action.height + height * 0.024;
  ctx.fillStyle = INK;
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(2, width * 0.002);
  ctx.beginPath();
  ctx.roundRect(center - pillWidth / 2, badgeY - pillHeight / 2, pillWidth, pillHeight, pillHeight / 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAPER;
  paintText(ctx, action, center, badgeY - action.height / 2, labelWidth);
}

export function drawReelOverlay(
  ctx: CanvasRenderingContext2D,
  scene: MovieScene,
  settings: MovieRenderSettings,
  image: HTMLImageElement | undefined,
  position: TimelinePosition,
) {
  const suppliedAccent = settings.reel?.accent ?? '';
  const accent = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(suppliedAccent) ? suppliedAccent : '#eab487';
  ctx.save();
  if (scene.reelCover || !image?.naturalWidth || !image.naturalHeight) {
    paintStudioBackdrop(ctx, accent, position.localProgress, position.sceneIndex);
  }
  if (scene.kind === 'ending' && image?.naturalWidth && !scene.reelCover) {
    ctx.fillStyle = 'rgba(16, 16, 22, .82)';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  if (scene.kind === 'ending') drawEndCard(ctx, settings, scene, accent, image);
  else drawPromoBeat(ctx, scene, accent, settings.showSubtitles, position);
  ctx.restore();
}
