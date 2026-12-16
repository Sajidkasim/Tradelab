// Compatibility adapter for pinned Vela 0.9.3 drawing visuals.
// Snaps horizontal/vertical drawing strokes and rectangle bounds to exact
// physical device pixels, adds borderless box + 50% dashed midline + working
// fillOpacity support, and upgrades selection handles to crisp white-core rings.

const HANDLE_RADIUS = 4.2;
const HANDLE_STROKE = '#2962ff';
const HANDLE_FILL = '#ffffff';
const LABEL_FONT_SIZES = {tiny: 10, small: 12, normal: 14, large: 18, huge: 24, auto: 12};
const DEFAULT_LABEL_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Trebuchet MS", Roboto, Inter, sans-serif';
const LABELED_DRAWING_TYPES = new Set(['trendline', 'hline', 'hray', 'box']);
const LABEL_GAP_PAD = 6;
const OUTSIDE_END_GAP = 7;
const MIN_EDGE_STUB = 12;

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

function strokeHorizontalWithGap(ctx, startX, endX, y, gap, color, lineWidth, lineStyle, dpr) {
  const left = Math.min(startX, endX);
  const right = Math.max(startX, endX);
  if (!gap || gap[1] <= left || gap[0] >= right) {
    strokeCrispSegment(ctx, snapPx(left, dpr), y, snapPx(right, dpr), y, color, lineWidth, lineStyle);
    return;
  }
  const leftEnd = Math.min(right, gap[0]);
  if (leftEnd - left >= MIN_EDGE_STUB) {
    strokeCrispSegment(ctx, snapPx(left, dpr), y, snapPx(leftEnd, dpr), y, color, lineWidth, lineStyle);
  }
  const rightStart = Math.max(left, gap[1]);
  if (right - rightStart >= MIN_EDGE_STUB) {
    strokeCrispSegment(ctx, snapPx(rightStart, dpr), y, snapPx(right, dpr), y, color, lineWidth, lineStyle);
  }
}

function textHorizontalBounds(drawX, align, maxWidth) {
  if (align === 'left') return [drawX, drawX + maxWidth];
  if (align === 'right') return [drawX - maxWidth, drawX];
  return [drawX - maxWidth / 2, drawX + maxWidth / 2];
}

function resolveDrawingEndpoints(d, proj) {
  if (!d || !proj) return null;
  if (typeof proj.paneRect === 'function' && d.paneId && !proj.paneRect(d.paneId)) return null;
  let x1;
  let y1;
  let x2;
  let y2;
  if (typeof d.handlePoints === 'function') {
    const pts = d.handlePoints(proj);
    if (!pts?.length) return null;
    x1 = pts[0][0];
    y1 = pts[0][1];
    x2 = pts[1] ? pts[1][0] : proj.width;
    y2 = pts[1] ? pts[1][1] : y1;
  } else {
    const anchors = d.anchors;
    if (!anchors?.[0] || typeof proj.xOf !== 'function' || typeof proj.yOf !== 'function') return null;
    x1 = proj.xOf(anchors[0].time);
    y1 = proj.yOf(anchors[0].price, d.paneId);
    x2 = anchors[1] ? proj.xOf(anchors[1].time) : proj.width;
    y2 = anchors[1] ? proj.yOf(anchors[1].price, d.paneId) : y1;
  }
  if (d.type === 'hline') {
    x1 = 0;
    x2 = proj.width;
    y2 = y1;
  } else if (d.type === 'hray') {
    x2 = proj.width;
    y2 = y1;
  }
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return {x1, y1, x2, y2};
}

export function computeDrawingLabelLayout(ctx, d, proj, theme, dpr = 1) {
  if (!d || !LABELED_DRAWING_TYPES.has(d.type) || !d.text?.value) return null;
  const endpoints = resolveDrawingEndpoints(d, proj);
  if (!endpoints) return null;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const text = d.text;
  const size = LABEL_FONT_SIZES[text.size] || LABEL_FONT_SIZES.normal;
  const weight = text.bold ? '700' : '500';
  const fontFamily = theme?.fontFamily || DEFAULT_LABEL_FONT;
  const font = `${text.italic ? 'italic ' : ''}${weight} ${size}px ${fontFamily}`;
  const lines = String(text.value).split('\n');
  const lineHeight = Math.round(size * 1.25);
  const blockHeight = lines.length * lineHeight;

  let maxWidth = 0;
  let opticalOffset = 0;
  if (ctx && typeof ctx.measureText === 'function') {
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = 'middle';
    for (const line of lines) {
      const m = ctx.measureText(line);
      if (Number.isFinite(m?.width)) maxWidth = Math.max(maxWidth, m.width);
    }
    const cap = ctx.measureText('H');
    if (Number.isFinite(cap?.actualBoundingBoxAscent) && Number.isFinite(cap?.actualBoundingBoxDescent)) {
      opticalOffset = (cap.actualBoundingBoxAscent - cap.actualBoundingBoxDescent) / 2;
    }
    ctx.restore();
  } else {
    for (const line of lines) {
      maxWidth = Math.max(maxWidth, line.length * size * 0.6);
    }
  }

  const hPos = text.place === 'start' ? 'left' : text.place === 'end' ? 'right' : text.hAlign || 'center';
  const vPos = d.type === 'box'
    ? (text.vAlign || 'center')
    : (text.side === 'above' ? 'top' : text.side === 'below' ? 'bottom' : 'center');

  let {x1, y1, x2, y2} = endpoints;
  let drawX;
  let align = hPos;
  let centerY;
  let lineGap = null;

  if (d.type === 'box') {
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    const width = right - left;
    const height = bottom - top;
    const insetX = Math.min(12, Math.max(4, width * 0.15));
    const insetY = Math.min(8, Math.max(4, height * 0.12));
    drawX = hPos === 'left' ? left + insetX : hPos === 'right' ? right - insetX : (left + right) / 2;
    centerY = vPos === 'top'
      ? top + insetY + blockHeight / 2
      : vPos === 'bottom'
        ? bottom - insetY - blockHeight / 2
        : (top + bottom) / 2;
    const midY = (top + bottom) / 2;
    if (d.style?.midline && midY >= centerY - blockHeight / 2 - 2 && midY <= centerY + blockHeight / 2 + 2) {
      const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
      lineGap = [textLeft - LABEL_GAP_PAD, textRight + LABEL_GAP_PAD];
    }
  } else if (d.type === 'hline' || d.type === 'hray') {
    const segStart = d.type === 'hline' ? 0 : x1;
    const segEnd = proj.width;
    drawX = hPos === 'left'
      ? segStart + 12
      : hPos === 'right'
        ? segEnd - 10
        : (Math.max(0, segStart) + segEnd) / 2;
    align = hPos;
    if (vPos === 'top') {
      centerY = y1 - 5 - blockHeight / 2;
    } else if (vPos === 'bottom') {
      centerY = y1 + 5 + blockHeight / 2;
    } else {
      centerY = y1;
      const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
      lineGap = [textLeft - LABEL_GAP_PAD, textRight + LABEL_GAP_PAD];
    }
  } else {
    // trendline
    if (x2 < x1) {
      [x1, x2] = [x2, x1];
      [y1, y2] = [y2, y1];
    }
    const ext = typeof d.extension === 'function' ? d.extension() : 'none';
    const extendsLeft = ext === 'left' || ext === 'both';
    const extendsRight = ext === 'right' || ext === 'both';
    if (vPos === 'center') {
      if (hPos === 'right') {
        if (!extendsRight && x2 + OUTSIDE_END_GAP + maxWidth <= proj.width - 4) {
          drawX = x2 + OUTSIDE_END_GAP;
          align = 'left';
          centerY = y2;
        } else {
          drawX = Math.min(extendsRight ? proj.width : x2, proj.width) - 10;
          align = 'right';
          centerY = y2;
          const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
          lineGap = [textLeft - LABEL_GAP_PAD, textRight + LABEL_GAP_PAD];
        }
      } else if (hPos === 'left') {
        if (!extendsLeft && x1 - OUTSIDE_END_GAP - maxWidth >= 4) {
          drawX = x1 - OUTSIDE_END_GAP;
          align = 'right';
          centerY = y1;
        } else {
          drawX = Math.max(extendsLeft ? 0 : x1, 0) + 10;
          align = 'left';
          centerY = y1;
          const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
          lineGap = [textLeft - LABEL_GAP_PAD, textRight + LABEL_GAP_PAD];
        }
      } else {
        drawX = (x1 + x2) / 2;
        align = 'center';
        centerY = (y1 + y2) / 2;
        const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
        lineGap = [textLeft - LABEL_GAP_PAD, textRight + LABEL_GAP_PAD];
      }
    } else {
      const ratio = hPos === 'left' ? 0 : hPos === 'right' ? 1 : 0.5;
      const baseX = x1 + (x2 - x1) * ratio;
      const baseY = y1 + (y2 - y1) * ratio;
      drawX = hPos === 'left' ? baseX + 4 : hPos === 'right' ? baseX - 4 : baseX;
      align = hPos;
      centerY = vPos === 'top' ? baseY - 5 - blockHeight / 2 : baseY + 5 + blockHeight / 2;
    }
  }

  const [textLeft, textRight] = textHorizontalBounds(drawX, align, maxWidth);
  const x = snapPx(drawX, safeDpr);
  const lineYs = lines.map((_, index) => snapPx(centerY + (index - (lines.length - 1) / 2) * lineHeight + opticalOffset, safeDpr));
  return {
    x,
    lineYs,
    lines,
    align,
    font,
    color: text.color || theme?.textColor || '#131722',
    lineGap,
    clipRect: lineGap ? {
      x: textLeft - LABEL_GAP_PAD,
      y: centerY - blockHeight / 2 - 2,
      w: (textRight - textLeft) + LABEL_GAP_PAD * 2,
      h: blockHeight + 4,
    } : null,
  };
}

export function paintDrawingLabel(ctx, d, proj, theme, dpr = 1) {
  const layout = computeDrawingLabelLayout(ctx, d, proj, theme, dpr);
  if (!layout) return false;
  ctx.save();
  ctx.textAlign = layout.align;
  ctx.textBaseline = 'middle';
  ctx.font = layout.font;
  ctx.fillStyle = layout.color;
  layout.lines.forEach((line, index) => ctx.fillText(line, layout.x, layout.lineYs[index]));
  ctx.restore();
  return true;
}

export function paintCrispDrawing(painter, originalPaintOne, ctx, d, proj, theme, dpr = 1) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const style = d.style || {};
  const labelMuted = Boolean(painter?.targets?.mutedLabel && d.id === painter.targets.mutedLabel);
  const labelLayout = !labelMuted && d.text?.value ? computeDrawingLabelLayout(ctx, d, proj, theme, safeDpr) : null;

  if (d.type === 'hline') {
    const pts = d.handlePoints(proj);
    if (!pts.length) return;
    const w = style.lineWidth ?? 1;
    const y = snapStrokeCoord(pts[0][1], w, safeDpr);
    strokeHorizontalWithGap(ctx, 0, proj.width, y, labelLayout?.lineGap, style.lineColor, w, style.lineStyle, safeDpr);
    painter.paintLabel(ctx, d, proj, theme);
    return;
  }

  if (d.type === 'hray') {
    const pts = d.handlePoints(proj);
    if (!pts.length) return;
    const w = style.lineWidth ?? 1;
    const y = snapStrokeCoord(pts[0][1], w, safeDpr);
    strokeHorizontalWithGap(ctx, pts[0][0], proj.width, y, labelLayout?.lineGap, style.lineColor, w, style.lineStyle, safeDpr);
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
      const w = style.lineWidth ?? 1;
      if (horizontal) {
        const y = snapStrokeCoord(pts[0][1], w, safeDpr);
        const segLeft = ext === 'left' || ext === 'both' ? 0 : Math.min(pts[0][0], pts[1][0]);
        const segRight = ext === 'right' || ext === 'both' ? proj.width : Math.max(pts[0][0], pts[1][0]);
        strokeHorizontalWithGap(ctx, segLeft, segRight, y, labelLayout?.lineGap, style.lineColor, w, style.lineStyle, safeDpr);
        painter.paintLabel(ctx, d, proj, theme);
        return;
      }
      if (ext === 'none' && vertical) {
        const x = snapStrokeCoord(pts[0][0], w, safeDpr);
        strokeCrispSegment(ctx, x, snapPx(pts[0][1], safeDpr), x, snapPx(pts[1][1], safeDpr), style.lineColor, w, style.lineStyle);
        painter.paintLabel(ctx, d, proj, theme);
        return;
      }
      if (ext === 'none' && labelLayout?.clipRect && typeof ctx.clip === 'function' && typeof ctx.rect === 'function') {
        const clip = labelLayout.clipRect;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, proj.width, proj.height);
        ctx.rect(clip.x, clip.y, clip.w, clip.h);
        ctx.clip('evenodd');
        strokeCrispSegment(ctx, pts[0][0], pts[0][1], pts[1][0], pts[1][1], style.lineColor, w, style.lineStyle);
        ctx.restore();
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
      strokeHorizontalWithGap(ctx, left, right, midY, labelLayout?.lineGap, midColor, midW, midStyle, safeDpr);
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

export function previewDrawingOnCanvas(chart, id, patch) {
  const layer = chart?.renderer?.renderer?.userDrawings;
  if (!layer || !Array.isArray(layer.drawings)) return false;
  const target = layer.drawings.find(item => item.id === id);
  if (!target) return false;
  if (Array.isArray(patch.anchors)) {
    target.anchors = patch.anchors.map(p => ({time: p.time, price: p.price}));
  }
  if (patch.style) target.style = {...patch.style};
  if (patch.text !== undefined) target.text = patch.text ? {...patch.text} : undefined;
  if (patch.locked !== undefined) target.locked = Boolean(patch.locked);
  if (patch.visible !== undefined) target.visible = patch.visible !== false;
  if ('showOn' in patch) target.showOn = Array.isArray(patch.showOn) ? [...patch.showOn] : undefined;
  // Clone the array reference so replayDrawingPerformance's onScreen cache refreshes immediately.
  layer.drawings = [...layer.drawings];
  layer.invalidateSlices?.();
  layer.render?.();
  return true;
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
