import {describe, expect, it, vi} from 'vitest';
import {
  computeDrawingLabelLayout,
  extractColorOpacity,
  installCrispDrawingVisuals,
  paintCrispDrawing,
  paintCrispHandles,
  paintDrawingLabel,
  previewDrawingOnCanvas,
  resolveBoxFill,
  snapStrokeCoord,
} from './replayDrawingVisuals';

function mockCtx() {
  const ops = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    dash: [],
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(d => { ctx.dash = d; }),
    beginPath: vi.fn(),
    rect: vi.fn((x, y, w, h) => ops.push({op: 'rect', x, y, w, h})),
    clip: vi.fn(rule => ops.push({op: 'clip', rule})),
    moveTo: vi.fn((x, y) => ops.push({op: 'moveTo', x, y})),
    lineTo: vi.fn((x, y) => ops.push({op: 'lineTo', x, y})),
    arc: vi.fn((x, y, r) => ops.push({op: 'arc', x, y, r})),
    fill: vi.fn(() => ops.push({op: 'fill', fill: ctx.fillStyle, alpha: ctx.globalAlpha})),
    stroke: vi.fn(() => ops.push({op: 'stroke', stroke: ctx.strokeStyle, width: ctx.lineWidth, dash: [...ctx.dash]})),
    fillRect: vi.fn((x, y, w, h) => ops.push({op: 'fillRect', x, y, w, h, fill: ctx.fillStyle, alpha: ctx.globalAlpha})),
    strokeRect: vi.fn((x, y, w, h) => ops.push({op: 'strokeRect', x, y, w, h, stroke: ctx.strokeStyle, width: ctx.lineWidth})),
    measureText: vi.fn(str => ({width: str.length * 8, actualBoundingBoxAscent: 6, actualBoundingBoxDescent: 4})),
    fillText: vi.fn((text, x, y) => ops.push({op: 'fillText', text, x, y, align: ctx.textAlign, baseline: ctx.textBaseline, font: ctx.font, fill: ctx.fillStyle})),
  };
  return {ctx, ops};
}

describe('crisp drawing visuals', () => {
  it('snaps stroke coordinates to exact device pixels for 1x and Retina', () => {
    expect(snapStrokeCoord(183.37, 1, 1)).toBe(183.5);
    expect(snapStrokeCoord(183.37, 1, 2)).toBe(183.5);
    expect(snapStrokeCoord(183.37, 0.5, 2)).toBe(183.75);
    expect(snapStrokeCoord(183.37, 2, 2)).toBe(183.5);
  });

  it('extracts and applies fillOpacity cleanly across hex, 8-digit hex, and rgba colors', () => {
    expect(extractColorOpacity('#38bdf833')).toBe(0.2);
    expect(extractColorOpacity('rgba(56, 189, 248, 0.35)')).toBe(0.35);
    expect(extractColorOpacity('#38bdf8', 0.25)).toBe(0.25);

    expect(resolveBoxFill('#38bdf8', 0.15)).toEqual({color: '#38bdf8', alpha: 0.15});
    expect(resolveBoxFill('#38bdf880', 0.2)).toEqual({color: '#38bdf8', alpha: 0.2});
    expect(resolveBoxFill('rgba(10, 20, 30, 0.9)', 0.15)).toEqual({color: 'rgb(10, 20, 30)', alpha: 0.15});
    expect(resolveBoxFill('#38bdf826', undefined)).toEqual({color: '#38bdf826', alpha: 1});
    expect(resolveBoxFill('#38bdf8', 0)).toBeNull();
  });

  it('paints crisp borderless boxes with fillOpacity and a snapped 50% dashed midline', () => {
    const {ctx, ops} = mockCtx();
    const painter = {paintLabel: vi.fn()};
    const original = vi.fn();
    const proj = {width: 800, height: 600};
    const drawing = {
      type: 'box',
      handlePoints: () => [[100.3, 50.4], [300.7, 150.6]],
      style: {
        lineColor: '#38bdf8',
        lineWidth: 1,
        borderVisible: false,
        fillColor: '#38bdf8',
        fillOpacity: 0.15,
        midline: true,
        midlineColor: '#334155',
        midlineStyle: 'dashed',
      },
    };

    paintCrispDrawing(painter, original, ctx, drawing, proj, {textColor: '#131722'}, 2);

    expect(original).not.toHaveBeenCalled();
    expect(painter.paintLabel).toHaveBeenCalledTimes(1);
    const fillRect = ops.find(o => o.op === 'fillRect');
    expect(fillRect).toMatchObject({x: 100.5, y: 50.5, w: 200, h: 100, fill: '#38bdf8', alpha: 0.15});
    // Border was disabled -> zero strokeRect calls
    expect(ops.filter(o => o.op === 'strokeRect')).toHaveLength(0);
    // 50% dashed midline painted at snapped midpoint y=100.5
    const midMove = ops.find(o => o.op === 'moveTo');
    const midLine = ops.find(o => o.op === 'lineTo');
    const midStroke = ops.find(o => o.op === 'stroke');
    expect(midMove).toEqual({op: 'moveTo', x: 100.5, y: 100.5});
    expect(midLine).toEqual({op: 'lineTo', x: 300.5, y: 100.5});
    expect(midStroke).toMatchObject({stroke: '#334155', width: 1, dash: [4, 4]});
  });

  it('snaps horizontal trendlines and delegates diagonal trendlines to Vela', () => {
    const {ctx, ops} = mockCtx();
    const painter = {paintLabel: vi.fn()};
    const original = vi.fn();
    const horiz = {
      type: 'trendline',
      extension: () => 'none',
      handlePoints: () => [[20.2, 120.37], [220.8, 120.37]],
      style: {lineColor: '#000000', lineWidth: 1, lineStyle: 'solid'},
    };
    paintCrispDrawing(painter, original, ctx, horiz, {width: 800, height: 600}, {}, 2);
    expect(original).not.toHaveBeenCalled();
    expect(ops.find(o => o.op === 'moveTo')).toEqual({op: 'moveTo', x: 20, y: 120.5});
    expect(ops.find(o => o.op === 'lineTo')).toEqual({op: 'lineTo', x: 221, y: 120.5});

    const diag = {
      type: 'trendline',
      extension: () => 'none',
      handlePoints: () => [[20, 120], [220, 200]],
      style: {lineColor: '#000000', lineWidth: 1, lineStyle: 'solid'},
    };
    paintCrispDrawing(painter, original, ctx, diag, {width: 800, height: 600}, {}, 2);
    expect(original).toHaveBeenCalledTimes(1);
  });

  it('draws crisp white-filled blue-ringed handles and cleans up on uninstall', () => {
    const {ctx, ops} = mockCtx();
    paintCrispHandles(ctx, [[100.3, 200.7]], 2);
    expect(ops.find(o => o.op === 'arc')).toEqual({op: 'arc', x: 100.5, y: 200.5, r: 4.2});
    expect(ops.find(o => o.op === 'fill')).toMatchObject({fill: '#ffffff'});
    expect(ops.find(o => o.op === 'stroke')).toMatchObject({stroke: '#2962ff', width: 1.5});

    const origOne = vi.fn();
    const origHandles = vi.fn();
    const render = vi.fn();
    const painter = {paintOne: origOne, paintHandles: origHandles};
    const chart = {renderer: {renderer: {coords: {dpr: 2}, userDrawings: {painter, render}}}};
    const uninstall = installCrispDrawingVisuals(chart);
    expect(render).toHaveBeenCalledTimes(1);
    expect(painter.paintOne).not.toBe(origOne);
    expect(painter.paintHandles).not.toBe(origHandles);
    uninstall();
    expect(painter.paintOne).toBe(origOne);
    expect(painter.paintHandles).toBe(origHandles);
  });

  it('places trendline Right+Middle labels cleanly past the line end with zero strikethrough', () => {
    const {ctx, ops} = mockCtx();
    const painter = {paintLabel: (c, d, p, t) => paintDrawingLabel(c, d, p, t, 2)};
    const original = vi.fn();
    const proj = {width: 800, height: 600};
    const drawing = {
      type: 'trendline',
      extension: () => 'none',
      handlePoints: () => [[100, 150], [420, 150]],
      style: {lineColor: '#000000', lineWidth: 1, lineStyle: 'solid'},
      text: {value: 'PDL', hAlign: 'right', place: 'end', size: 'normal'},
    };

    paintCrispDrawing(painter, original, ctx, drawing, proj, {textColor: '#131722'}, 2);

    const moves = ops.filter(o => o.op === 'moveTo');
    const lines = ops.filter(o => o.op === 'lineTo');
    expect(moves).toEqual([{op: 'moveTo', x: 100, y: 150}]);
    expect(lines).toEqual([{op: 'lineTo', x: 420, y: 150}]);
    const label = ops.find(o => o.op === 'fillText');
    expect(label).toMatchObject({text: 'PDL', align: 'left', baseline: 'middle'});
    // Label starts 7px past the right endpoint (427 > 420), never overlapping the line or handle
    expect(label.x).toBe(427);
  });

  it('breaks hline and centered trendline strokes cleanly around middle-aligned labels', () => {
    const {ctx, ops} = mockCtx();
    const painter = {paintLabel: vi.fn()};
    const proj = {width: 800, height: 600};
    const hline = {
      type: 'hline',
      handlePoints: () => [[0, 200]],
      style: {lineColor: '#2962ff', lineWidth: 1, lineStyle: 'solid'},
      text: {value: 'PWH', hAlign: 'center', place: 'middle', size: 'normal'},
    };

    paintCrispDrawing(painter, vi.fn(), ctx, hline, proj, {textColor: '#131722'}, 2);

    // Center label at x=400, width=24 (3 chars * 8) -> gap [382, 418] -> 2 separate segments
    const moves = ops.filter(o => o.op === 'moveTo');
    const lines = ops.filter(o => o.op === 'lineTo');
    expect(moves).toHaveLength(2);
    expect(moves[0].x).toBe(0);
    expect(lines[0].x).toBe(382);
    expect(moves[1].x).toBe(418);
    expect(lines[1].x).toBe(800);
  });

  it('insets box Right+Middle labels clear of handles and stops the 50% midline cleanly before the text', () => {
    const {ctx, ops} = mockCtx();
    const painter = {paintLabel: vi.fn()};
    const proj = {width: 800, height: 600};
    const box = {
      type: 'box',
      handlePoints: () => [[100, 100], [420, 160]],
      style: {
        borderVisible: false,
        fillColor: '#38bdf8',
        fillOpacity: 0.15,
        midline: true,
        midlineColor: '#334155',
        midlineStyle: 'dashed',
      },
      text: {value: 'ORDRR', hAlign: 'right', place: 'end', vAlign: 'center', size: 'normal'},
    };

    const layout = computeDrawingLabelLayout(ctx, box, proj, {textColor: '#131722'}, 2);
    expect(layout.align).toBe('right');
    // 12px inset inside right edge (420 - 12 = 408), clearing the 4.2px handle cleanly
    expect(layout.x).toBe(408);
    // Midline gap covers [408 - 40 - 6, 408 + 6] = [362, 414]
    expect(layout.lineGap).toEqual([362, 414]);

    paintCrispDrawing(painter, vi.fn(), ctx, box, proj, {textColor: '#131722'}, 2);
    const moves = ops.filter(o => o.op === 'moveTo');
    const lines = ops.filter(o => o.op === 'lineTo');
    // Only the left dashed segment [100, 362] draws; tiny 6px right stub is omitted
    expect(moves).toEqual([{op: 'moveTo', x: 100, y: 130}]);
    expect(lines).toEqual([{op: 'lineTo', x: 362, y: 130}]);
  });

  it('previews drawing edits directly on the canvas layer without mutating undo history or missing onScreen cache', () => {
    const drawing = {
      id: 'd1',
      style: {lineColor: '#000000', lineWidth: 1},
      text: {value: 'Old'},
      anchors: [{time: 1000, price: 100}],
      visible: true,
      locked: false,
    };
    const originalList = [drawing];
    const layer = {
      drawings: originalList,
      invalidateSlices: vi.fn(),
      render: vi.fn(),
    };
    const update = vi.fn();
    const chart = {
      drawings: {update},
      renderer: {renderer: {userDrawings: layer}},
    };

    const ok = previewDrawingOnCanvas(chart, 'd1', {
      style: {lineColor: '#2962ff', lineWidth: 2},
      text: {value: 'PDL'},
      visible: false,
      locked: true,
      showOn: ['15', '60'],
      anchors: [{time: 2000, price: 105}],
    });

    expect(ok).toBe(true);
    expect(update).not.toHaveBeenCalled();
    expect(layer.drawings).not.toBe(originalList);
    expect(drawing.style).toEqual({lineColor: '#2962ff', lineWidth: 2});
    expect(drawing.text).toEqual({value: 'PDL'});
    expect(drawing.visible).toBe(false);
    expect(drawing.locked).toBe(true);
    expect(drawing.showOn).toEqual(['15', '60']);
    expect(drawing.anchors).toEqual([{time: 2000, price: 105}]);
    expect(layer.invalidateSlices).toHaveBeenCalledTimes(1);
    expect(layer.render).toHaveBeenCalledTimes(1);
  });
});
