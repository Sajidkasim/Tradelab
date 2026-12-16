import React, {useEffect, useMemo, useRef, useState} from 'react';
import {replayProjector} from './replayViewport';
import {layoutRollMarkers, visibleContractRolls} from './replayContractRolls';

export default function ContractRollMarkers({chart, id, sessionId, bars, rolls, replayTime, timeframe, revision = 0, busy = false, enabled = true}) {
  const visible = useMemo(
    () => (enabled ? visibleContractRolls(rolls, bars, replayTime) : []),
    [enabled, rolls, bars, replayTime],
  );
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const scheduleRef = useRef(null);
  const [geometry, setGeometry] = useState(null);

  useEffect(() => {
    if (!chart || !enabled) {
      scheduleRef.current = null;
      setGeometry(null);
      return;
    }
    let raf = null;
    const paint = () => {
      raf = null;
      const itemsInScope = visibleRef.current;
      if (!itemsInScope.length) {
        setGeometry(old => (old === null ? old : null));
        return;
      }
      const p = replayProjector(chart);
      const pane = p?.paneRect('price');
      if (!p || !pane || pane.height <= 0 || p.width <= 0) return;
      const projected = itemsInScope.map(roll => ({...roll, x: p.xOf(roll.barTime)}));
      const items = layoutRollMarkers(projected, p.width);
      const next = {
        left: chart.renderer?.renderer?.plot?.offsetLeft || 0,
        width: p.width,
        top: pane.top,
        height: pane.height,
        items,
      };
      setGeometry(old => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    const schedule = () => {
      if (raf == null) raf = requestAnimationFrame(paint);
    };
    scheduleRef.current = schedule;
    paint();
    const unsub = typeof chart.on === 'function' ? chart.on('viewport:changed', schedule) : null;
    const plot = chart.renderer?.renderer?.plot;
    const observer = typeof ResizeObserver !== 'undefined' && plot ? new ResizeObserver(schedule) : null;
    if (observer && plot) observer.observe(plot);
    return () => {
      scheduleRef.current = null;
      if (raf != null) cancelAnimationFrame(raf);
      if (typeof unsub === 'function') unsub();
      observer?.disconnect();
    };
  }, [chart, enabled]);

  const seriesFirst = bars?.[0]?.time ?? 0;
  const seriesCount = bars?.length ?? 0;
  useEffect(() => {
    scheduleRef.current?.();
  }, [visible, seriesFirst, seriesCount, timeframe, revision, busy]);

  if (!enabled || !geometry || !geometry.items.length) return null;
  const pillY = Math.max(geometry.top + 4, geometry.top + geometry.height - 23);

  return (
    <svg
      className="bt-roll-markers"
      aria-label="Contract rollover markers"
      style={{left: geometry.left, width: geometry.width, height: geometry.top + geometry.height}}
    >
      <defs>
        <clipPath id={`roll-clip-${sessionId}-${id}`}>
          <rect x="0" y={geometry.top} width={geometry.width} height={geometry.height}/>
        </clipPath>
      </defs>
      <g clipPath={`url(#roll-clip-${sessionId}-${id})`}>
        {geometry.items.map(item => (
          <g key={`${item.day}-${item.to}`}>
            <line
              className="bt-roll-line"
              x1={item.x}
              x2={item.x}
              y1={geometry.top}
              y2={geometry.top + geometry.height}
            />
            {item.showLabel && (
              <g className="bt-roll-pill">
                <rect x={item.pillX} y={pillY} width={item.pillWidth} height={18} rx="4"/>
                <text x={item.pillX + item.pillWidth / 2} y={pillY + 12.5} textAnchor="middle">
                  {item.label}
                </text>
              </g>
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}
