import {replayBucketOpen} from './replayHistoryCalendar';
import {paintDrawingLabel} from './replayDrawingVisuals';

function hasBarOpen(bars, open) {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bars[middle].time < open) low = middle + 1;
    else high = middle;
  }
  return bars[low]?.time === open;
}

export function containingDrawingBar(bars, time, timeframe) {
  const open = replayBucketOpen(time, timeframe);
  return hasBarOpen(bars, open) ? open : time;
}

const labeledLines = new Set(['trendline', 'hline', 'hray']);

export function installDrawingGeometry(chart) {
  const native = chart.renderer.renderer;
  const layer = native.userDrawings;
  const original = layer?.deps?.projector;
  const snap = native.snapToCandle;
  const painter = layer?.painter;
  const paint = painter?.paintLabel;
  if (!original || !snap) return () => {};
  const debug = new URLSearchParams(location.search).get('drawingDebug') === '1';
  let cachedTimeframe;
  const buckets = new Map();
  layer.deps.projector = function () {
    const projector = original.call(this);
    const timeframe = String(chart.market.timeframe);
    if (cachedTimeframe !== timeframe) {
      cachedTimeframe = timeframe;
      buckets.clear();
    }
    const xOf = projector.xOf;
    projector.xOf = time => {
      if (!buckets.has(time)) {
        if (buckets.size >= 4096) buckets.clear();
        buckets.set(time, replayBucketOpen(time, timeframe));
      }
      const open = buckets.get(time);
      // Project the anchor onto the displayed candle without updating the drawing document.
      return xOf(open !== time && hasBarOpen(native.bars, open) ? open : time);
    };
    return projector;
  };
  native.snapToCandle = function (point, paneId, mode, cursor) {
    const index = Math.round(cursor ? this.coords.xToLogical(cursor.x) : this.coords.timeToLogical(point.time));
    const bar = this.bars[index];
    if (!bar || mode === 'off') return point;
    return snapToRealCandle(snap, this, point, bar, paneId, mode, cursor);
  };
  if (paint) painter.paintLabel = function (ctx, drawing, projector, theme) {
    if ((!labeledLines.has(drawing.type) && drawing.type !== 'box') || !drawing.text?.value) {
      return paint.call(this, ctx, drawing, projector, theme);
    }
    if (drawing.id === this.targets.mutedLabel) return;
    const dpr = native.coords?.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    paintDrawingLabel(ctx, drawing, projector, theme, dpr);
  };
  const trace = phase => {
    const timeframe = String(chart.market.timeframe);
    const legacy = original.call(native);
    const projected = layer.deps.projector();
    console.debug('[replay drawings]', phase, timeframe, JSON.stringify(chart.drawings.all().map(drawing => ({
      id: drawing.id, anchors: drawing.anchors.map(({time, price}) => ({
        time, price, barOpen: containingDrawingBar(native.bars, time, timeframe),
        legacyX: legacy.xOf(time), x: projected.xOf(time), y: projected.yOf(price, drawing.paneId),
      })),
    }))), JSON.stringify(native.bars.slice(-3).map(bar => ({time:bar.time, x:legacy.xOf(bar.time)}))));
  };
  let traceFrame;
  return Object.assign(() => {
    if (traceFrame !== undefined) cancelAnimationFrame(traceFrame);
    layer.deps.projector = original;
    native.snapToCandle = snap;
    if (paint) painter.paintLabel = paint;
  }, {trace: debug ? phase => {
    if (phase === 'before') trace(phase);
    else traceFrame = requestAnimationFrame(() => {
      traceFrame = requestAnimationFrame(() => trace(phase));
    });
  } : undefined});
}

function snapToRealCandle(snap, renderer, point, bar, paneId, mode, cursor) {
  const candidate = {...point, time: bar.time};
  const result = snap.call(renderer, candidate, paneId, mode, cursor);
  return result === candidate ? point : result;
}
