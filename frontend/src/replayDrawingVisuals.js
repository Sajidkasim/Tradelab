// Compatibility adapter for pinned Vela 0.9.3 drawing visuals.
// Snaps horizontal/vertical drawing strokes and rectangle bounds to exact
// physical device pixels, adds borderless box + 50% dashed midline + working
// fillOpacity support, and upgrades selection handles to crisp white-core rings.

const HANDLE_RADIUS = 4.2;
const HANDLE_STROKE = '#2962ff';
const HANDLE_FILL = '#ffffff';

export function snapStrokeCoord(cssCoord, lineWidth = 1, dpr = 1) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const wDev = Math.max(1, Math.round((Number(lineWidth) || 1) * safeDpr));
  const base = Math.round(cssCoord * safeDpr);
  return (wDev % 2 === 1 ? base + 0.5 : base) / safeDpr;
}

export function dashForStyle(lineStyle, lineWidth = 1) {
  const w = Math.max(1, Number(lineWidth) || 1);
  if (lineStyle === 'dashed') return [Math.max(4, w * 4), Math.max(4, w * 3)];
  if (lineStyle === 'dotted') return [Math.max(1, w), Math.max(3, w * 2.5)];
  return [];
}

export function extractColorOpacity(color, fallback = 0.2) {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#[\da-f]{8}$/i.test(trimmed)) {
    return Math.round((parseInt(trimmed.slice(7, 9), 16) / 255) * 100) / 100;
  }
  const rgba = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/i.exec(trimmed);
  if (rgba) {
    const val = Number(rgba[1]);
    if (Number.isFinite(val)) return Math.max(0, Math.min(1, val));
  }
  return fallback;
}

export function resolveBoxFill(fillColor, fillOpacity) {
  if (typeof fillColor !== 'string' || !fillColor.trim()) return null;
  const trimmed = fillColor.trim();
  const explicit = typeof fillOpacity === 'number' && Number.isFinite(fillOpacity);
  if (!explicit) return {color: trimmed, alpha: 1};
  const alpha = Math.max(0, Math.min(1, fillOpacity));
  if (alpha <= 0) return null;
  if (/^#[\da-f]{8}$/i.test(trimmed)) {
    return {color: trimmed.slice(0, 7), alpha};
  }
  const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*[\d.]+\s*\)$/i.exec(trimmed);
  if (rgba) {
    return {color: `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`, alpha};
  }
  return {color: trimmed, alpha};
}

function snapPx(css, dpr) {
  return Math.round(css * dpr) / dpr;
}

function strokeCrispSegment(ctx, x1, y1, x2, y2, color, lineWidth, lineStyle) {
  const width = Math.max(0.5, Number(lineWidth) || 1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.setLineDash(dashForStyle(lineStyle, width));
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

export function paintCrispDrawing(painter, originalPaintOne, ctx, d, proj, theme, dpr = 1) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const style = d.style || {};

  if (d.type === 'hline') {
    const pts = d.handlePoints(proj);
    if (!pts.length) return;
    const w = style.lineWidth ?? 1;
    const y = snapStrokeCoord(pts[0][1], w, safeDpr);
    strokeCrispSegment(ctx, 0, y, proj.width, y, style.lineColor, w, style.lineStyle);
    painter.paintLabel(ctx, d, proj, theme);
    return;
  }

  if (d.type === 'hray') {
    const pts = d.handlePoints(proj);
    if (!pts.length) return;
    const w = style.lineWidth ?? 1;
    const x1 = snapPx(pts[0][0], safeDpr);
    const y = snapStrokeCoord(pts[0][1], w, safeDpr);
    strokeCrispSegment(ctx, x1, y, proj.width, y, style.lineColor, w, style.lineStyle);
    painter.paintLabel(ctx, d, proj, theme);
    return;
  }

  if (d.type === 'vline') {
    const pts = d.handlePoints(proj);
    if (!pts.length) return;
    const w = style.lineWidth ?? 1;
    const x = snapStrokeCoord(pts[0][0], w, safeDpr);
    strokeCrispSegment(ctx, x, 0, x, proj.height, style.lineColor, w, style.lineStyle);
    painter.paintLabel(ctx, d, proj, theme);
    return;
  }

  if (d.type === 'trendline' && !style.arrowLeft && !style.arrowRight) {
    const pts = d.handlePoints(proj);
    if (pts.length >= 2) {
      const ext = typeof d.extension === 'function' ? d.extension() : 'none';
      const horizontal = Math.abs(pts[0][1] - pts[1][1]) <= 0.75 / safeDpr;
      const vertical = Math.abs(pts[0][0] - pts[1][0]) <= 0.75 / safeDpr;
      if (ext === 'none' && (horizontal || vertical)) {
        const w = style.lineWidth ?? 1;
        if (horizontal) {
          const y = snapStrokeCoord(pts[0][1], w, safeDpr);
          strokeCrispSegment(ctx, snapPx(pts[0][0], safeDpr), y, snapPx(pts[1][0], safeDpr), y, style.lineColor, w, style.lineStyle);
        } else {
          const x = snapStrokeCoord(pts[0][0], w, safeDpr);
          strokeCrispSegment(ctx, x, snapPx(pts[0][1], safeDpr), x, snapPx(pts[1][1], safeDpr), style.lineColor, w, style.lineStyle);
        }
        painter.paintLabel(ctx, d, proj, theme);
        return;
      }
    }
  }

  if (d.type === 'box') {
    const pts = d.handlePoints(proj);
    if (pts.length < 2) return;
    const left = snapPx(Math.min(pts[0][0], pts[1][0]), safeDpr);
    const right = snapPx(Math.max(pts[0][0], pts[1][0]), safeDpr);
    const top = snapPx(Math.min(pts[0][1], pts[1][1]), safeDpr);
    const bottom = snapPx(Math.max(pts[0][1], pts[1][1]), safeDpr);
    const w = right - left;
    const h = bottom - top;

    const fill = resolveBoxFill(style.fillColor, style.fillOpacity);
    if (fill && w > 0 && h > 0) {
      ctx.save();
      ctx.globalAlpha *= fill.alpha;
      ctx.fillStyle = fill.color;
      ctx.fillRect(left, top, w, h);
      ctx.restore();
    }

    const borderWidth = Number(style.lineWidth ?? 1);
    const showBorder = style.borderVisible !== false && borderWidth > 0 && style.lineColor;
    if (showBorder && w > 0 && h > 0) {
      const inset = borderWidth / 2;
      const bx = snapStrokeCoord(left + inset, borderWidth, safeDpr);
      const by = snapStrokeCoord(top + inset, borderWidth, safeDpr);
      const br = snapStrokeCoord(right - inset, borderWidth, safeDpr);
      const bb = snapStrokeCoord(bottom - inset, borderWidth, safeDpr);
      ctx.save();
      ctx.strokeStyle = style.lineColor;
      ctx.lineWidth = borderWidth;
      ctx.setLineDash(dashForStyle(style.lineStyle, borderWidth));
      ctx.strokeRect(bx, by, Math.max(0, br - bx), Math.max(0, bb - by));
      ctx.restore();
    }

    if (style.midline && w > 0 && h > 0) {
      const midW = Math.max(1, Number(style.midlineWidth ?? 1));
      const midY = snapStrokeCoord((top + bottom) / 2, midW, safeDpr);
      const midColor = style.midlineColor || style.lineColor || theme?.textColor || '#64748b';
      const midStyle = style.midlineStyle || 'dashed';
      strokeCrispSegment(ctx, left, midY, right, midY, midColor, midW, midStyle);
    }

    painter.paintLabel(ctx, d, proj, theme);
    return;
  }

  return originalPaintOne.call(painter, ctx, d, proj, theme);
}

export function paintCrispHandles(ctx, points, dpr = 1) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5;
  ctx.fillStyle = HANDLE_FILL;
  ctx.strokeStyle = HANDLE_STROKE;
  for (const [x, y] of points) {
    const cx = snapPx(x, safeDpr);
    const cy = snapPx(y, safeDpr);
    ctx.beginPath();
    ctx.arc(cx, cy, HANDLE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function installCrispDrawingVisuals(chart) {
  const native = chart?.renderer?.renderer;
  const layer = native?.userDrawings;
  const painter = layer?.painter;
  if (!painter || typeof painter.paintOne !== 'function' || typeof painter.paintHandles !== 'function') {
    return () => {};
  }
  const origPaintOne = painter.paintOne;
  const origPaintHandles = painter.paintHandles;
  const getDpr = () => native.coords?.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

  const patchedPaintOne = function crispOne(ctx, d, proj, theme) {
    return paintCrispDrawing(this, origPaintOne, ctx, d, proj, theme, getDpr());
  };
  const patchedPaintHandles = function crispHandles(ctx, points) {
    return paintCrispHandles(ctx, points, getDpr());
  };

  painter.paintOne = patchedPaintOne;
  painter.paintHandles = patchedPaintHandles;
  layer.render?.();

  return () => {
    if (painter.paintOne === patchedPaintOne) painter.paintOne = origPaintOne;
    if (painter.paintHandles === patchedPaintHandles) painter.paintHandles = origPaintHandles;
  };
}
