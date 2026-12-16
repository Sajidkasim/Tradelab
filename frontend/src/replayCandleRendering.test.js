import {describe, expect, it, vi} from 'vitest';
import {crispCandleMetrics, drawCrispCandles, installCrispCandleRendering} from './replayCandleRendering';

describe('crisp HiDPI candle rendering', () => {
  it('computes symmetric device-pixel geometry with 1px hairline borders on Retina', () => {
    for (const dpr of [1, 2, 3]) {
      for (const spacing of [4, 6.5, 10, 16]) {
        const m = crispCandleMetrics(spacing, dpr);
        expect((m.bodyDev - m.wickDev) % 2).toBe(0);
        expect(m.bodyDev).toBeGreaterThanOrEqual(m.wickDev);
        expect(m.sideDev * 2 + m.wickDev).toBe(m.bodyDev);
      }
    }
    const retinaStandard = crispCandleMetrics(6.5, 2);
    expect(retinaStandard.borderDev).toBe(1);
    expect(retinaStandard.wickDev).toBe(1);
    expect(retinaStandard.bodyDev).toBe(9); // 7px crisp interior + 1px border each side

    const retinaWide = crispCandleMetrics(16, 2);
    expect(retinaWide.wickDev).toBe(2);
    expect(retinaWide.borderDev).toBe(1);
  });

  it('paints integer physical-pixel fillRects with zero stroke calls and crisp 1px custom borders', () => {
    const fills = [];
    const ctx = {
      fillStyle: '',
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      fillRect: vi.fn((x, y, w, h) => fills.push({x, y, w, h, fill: ctx.fillStyle, alpha: ctx.globalAlpha})),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
    };
    const backend = {candleBodyAlpha: 1, candleStructureAlpha: 1, candleBodyScale: 1};
    const original = vi.fn();
    const scene = {
      style: {
        candle: {
          bodyVisible: true,
          borderVisible: true,
          borderUpColor: '#000000',
          borderDownColor: '#000000',
          wickVisible: true,
          wickUpColor: '#000000',
          wickDownColor: '#000000',
        },
      },
    };
    const bars = [{time: 1000, open: 100, high: 110, low: 95, close: 108}];
    const coords = {
      dpr: 2,
      bodySpacing: () => 8,
      logicalToX: () => 50.3,
      priceToY: price => 200 - price,
    };
    const pane = {scale: {}, bounds: {}};
    const theme = {upColor: '#38bdf8', downColor: '#000000'};

    drawCrispCandles(backend, original, ctx, scene, bars, 0, 0, coords, pane, theme, new Map());

    expect(original).not.toHaveBeenCalled();
    expect(ctx.stroke).not.toHaveBeenCalled();
    expect(ctx.strokeRect).not.toHaveBeenCalled();
    expect(ctx.beginPath).not.toHaveBeenCalled();
    expect(ctx.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0);
    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
    // Every single rectangle coordinate is an exact integer physical pixel.
    for (const r of fills) {
      expect([r.x, r.y, r.w, r.h].every(Number.isInteger)).toBe(true);
    }
    // 2 wicks + 1 blue body + 4 crisp 1px black border edges = 7 rects
    expect(fills).toHaveLength(7);
    expect(fills.filter(r => r.fill === '#38bdf8')).toHaveLength(1);
    expect(fills.filter(r => r.fill === '#000000')).toHaveLength(6);
  });

  it('skips redundant border rectangles when border color matches body color', () => {
    const fills = [];
    const ctx = {
      fillStyle: '',
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      fillRect: vi.fn((x, y, w, h) => fills.push({x, y, w, h, fill: ctx.fillStyle})),
    };
    const scene = {
      style: {candle: {bodyVisible: true, borderVisible: true, wickVisible: true}},
    };
    const bars = [{time: 1000, open: 100, high: 110, low: 95, close: 108}];
    const coords = {dpr: 2, bodySpacing: () => 8, logicalToX: () => 40, priceToY: p => 200 - p};
    drawCrispCandles({}, vi.fn(), ctx, scene, bars, 0, 0, coords, {}, {upColor: '#26a69a', downColor: '#ef5350'}, new Map());
    // 2 wicks + 1 body = 3 rects (0 redundant border rects)
    expect(fills).toHaveLength(3);
  });

  it('delegates sub-pixel aggregate spacing to Vela original renderer and cleans up on uninstall', () => {
    const original = vi.fn();
    const invalidate = vi.fn();
    const backend = {kind: 'canvas2d', drawCandles: original};
    const chart = {renderer: {renderer: {backend, scheduler: {invalidate}}}};

    const uninstall = installCrispCandleRendering(chart);
    expect(invalidate).toHaveBeenCalledWith(4);
    expect(backend.drawCandles).not.toBe(original);

    const coords = {dpr: 2, bodySpacing: () => 0.5};
    backend.drawCandles({}, {}, [], 0, 0, coords, {}, {}, new Map());
    expect(original).toHaveBeenCalledTimes(1);

    uninstall();
    expect(backend.drawCandles).toBe(original);
  });
});
