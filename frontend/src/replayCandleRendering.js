// Compatibility adapter for pinned Vela 0.9.3 Canvas2D candle rendering.
// Replaces subpixel-stroked wicks and borders with integer physical-pixel
// fillRect calls: sharper on Retina/HiDPI displays and faster than stroke paths.

const AGG_MAX_SPACING = 1;
const BODY_MIN_SPACING = 3;
const WIDE_WICK_SPACING = 12;

export function crispCandleMetrics(spacing, dpr = 1, bodyScale = 1) {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const safeSpacing = Number.isFinite(spacing) && spacing > 0 ? spacing : 1;
  const borderDev = Math.max(1, Math.floor(safeDpr * 0.5 + 0.5));
  const wickDev = safeSpacing < WIDE_WICK_SPACING
    ? borderDev
    : Math.max(1, Math.round(safeDpr));
  const minGapDev = Math.max(1, Math.round(safeDpr));
  const maxBodyDev = Math.max(wickDev, Math.floor(safeSpacing * safeDpr) - minGapDev);
  let bodyDev = Math.max(wickDev, Math.min(maxBodyDev, Math.round(safeSpacing * 0.76 * bodyScale * safeDpr)));
  if ((bodyDev - wickDev) % 2 !== 0) {
    bodyDev = bodyDev > wickDev ? bodyDev - 1 : bodyDev + 1;
  }
  return {dpr: safeDpr, wickDev, bodyDev, borderDev, sideDev: (bodyDev - wickDev) >> 1};
}

function resolveCandlePaint(base, override, themeUp, themeDown) {
  if (!override) return {up: themeUp, down: themeDown, candle: base};
  return {
    up: override.upColor ?? themeUp,
    down: override.downColor ?? themeDown,
    candle: {
      bodyVisible: override.bodyVisible ?? base.bodyVisible,
      borderVisible: override.borderVisible ?? base.borderVisible,
      borderUpColor: override.borderUpColor ?? base.borderUpColor,
      borderDownColor: override.borderDownColor ?? base.borderDownColor,
      wickVisible: override.wickVisible ?? base.wickVisible,
      wickUpColor: override.wickUpColor ?? base.wickUpColor,
      wickDownColor: override.wickDownColor ?? base.wickDownColor,
    },
  };
}

export function drawCrispCandles(backend, originalDrawCandles, ctx, scene, bars, i0, i1, coords, pane, theme, barColors) {
  const spacing = coords.bodySpacing();
  if (spacing < AGG_MAX_SPACING) {
    return originalDrawCandles.call(backend, ctx, scene, bars, i0, i1, coords, pane, theme, barColors);
  }
  const paint = resolveCandlePaint(scene.style.candle, scene.candleOverride, theme.upColor, theme.downColor);
  const cs = paint.candle;
  const drawBody = spacing >= BODY_MIN_SPACING;
  const bodyAlpha = backend.candleBodyAlpha ?? 1;
  const structureAlpha = backend.candleStructureAlpha ?? 1;
  const fading = structureAlpha > bodyAlpha + 1e-3;
  const {dpr, wickDev, bodyDev, borderDev, sideDev} = crispCandleMetrics(
    spacing,
    coords.dpr || 1,
    backend.candleBodyScale ?? 1,
  );
  const halfWick = wickDev >> 1;
  const scale = pane.scale;
  const bounds = pane.bounds;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let activeFill = null;
  let activeAlpha = -1;
  const setPaint = (color, alpha) => {
    if (activeAlpha !== alpha) {
      ctx.globalAlpha = alpha;
      activeAlpha = alpha;
    }
    if (activeFill !== color) {
      ctx.fillStyle = color;
      activeFill = color;
    }
  };

  for (let i = i0; i <= i1; i += 1) {
    const b = bars[i];
    if (!b || b.high < b.low) continue;
    const xDev = Math.round(coords.logicalToX(i) * dpr);
    const wickX = xDev - halfWick;
    const up = b.close >= b.open;
    const dir = up ? paint.up : paint.down;
    const bc = barColors?.get?.(b.time);
    const color = bc ?? dir;

    let top = 0;
    let bodyH = 0;
    if (drawBody) {
      const oY = Math.round(coords.priceToY(b.open, scale, bounds) * dpr);
      const cY = Math.round(coords.priceToY(b.close, scale, bounds) * dpr);
      top = oY < cY ? oY : cY;
      bodyH = Math.max(1, (oY < cY ? cY : oY) - top);
    }

    if (cs.wickVisible) {
      const wickColor = (up ? cs.wickUpColor : cs.wickDownColor) ?? (drawBody ? dir : color);
      const hY = Math.round(coords.priceToY(b.high, scale, bounds) * dpr);
      const lY = Math.round(coords.priceToY(b.low, scale, bounds) * dpr);
      setPaint(wickColor, structureAlpha);
      if (drawBody) {
        if (top > hY) ctx.fillRect(wickX, hY, wickDev, top - hY);
        const bodyBottom = top + bodyH;
        if (lY > bodyBottom) ctx.fillRect(wickX, bodyBottom, wickDev, lY - bodyBottom);
      } else {
        ctx.fillRect(wickX, hY, wickDev, Math.max(1, lY - hY));
      }
    }

    if (drawBody) {
      const bodyX = wickX - sideDev;
      if (cs.bodyVisible) {
        setPaint(color, bodyAlpha);
        ctx.fillRect(bodyX, top, bodyDev, bodyH);
      }
      const wantBorder = cs.borderVisible || (fading && cs.bodyVisible);
      if (wantBorder && (!cs.bodyVisible || bodyDev >= borderDev * 2 + 1)) {
        const borderColor = cs.borderVisible
          ? ((up ? cs.borderUpColor : cs.borderDownColor) ?? color)
          : color;
        const redundant = cs.bodyVisible && !fading && borderColor === color && bodyAlpha === structureAlpha;
        if (!redundant) {
          setPaint(borderColor, structureAlpha);
          if (bodyH <= borderDev * 2 || bodyDev <= borderDev * 2) {
            ctx.fillRect(bodyX, top, bodyDev, bodyH);
          } else {
            ctx.fillRect(bodyX, top, bodyDev, borderDev);
            ctx.fillRect(bodyX, top + bodyH - borderDev, bodyDev, borderDev);
            const innerH = bodyH - borderDev * 2;
            ctx.fillRect(bodyX, top + borderDev, borderDev, innerH);
            ctx.fillRect(bodyX + bodyDev - borderDev, top + borderDev, borderDev, innerH);
          }
        }
      }
    }
  }

  ctx.restore();
}

export function installCrispCandleRendering(chart) {
  const native = chart?.renderer?.renderer;
  const backend = native?.backend;
  if (!backend || backend.kind !== 'canvas2d' || typeof backend.drawCandles !== 'function') {
    return () => {};
  }
  const original = backend.drawCandles;
  const patched = function crispCandles(ctx, scene, bars, i0, i1, coords, pane, theme, barColors) {
    return drawCrispCandles(this, original, ctx, scene, bars, i0, i1, coords, pane, theme, barColors);
  };
  backend.drawCandles = patched;
  native.scheduler?.invalidate?.(4);
  return () => {
    if (backend.drawCandles === patched) backend.drawCandles = original;
  };
}
