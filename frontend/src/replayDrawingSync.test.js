import {describe, expect, it, vi} from 'vitest';
import {broadcastSharedDrawings, drawingsEqual, mergeSharedDrawings} from './replayDrawingSync';

describe('multi-pane same-symbol drawing sync', () => {
  it('merges drawings per market symbol across panes without duplicating ids or mixing symbols', () => {
    const primary = {
      drawings: {
        'practice:NQH8': {version: 1, drawings: [{id: 'd1', type: 'hline', text: {value: 'PDH'}}]},
      },
    };
    const secondary = {
      drawings: {
        'practice:NQH8': {
          version: 1,
          drawings: [
            {id: 'd1', type: 'hline', text: {value: 'Stale PDH'}},
            {id: 'd2', type: 'trendline', text: {value: 'PDL'}},
          ],
        },
        'practice:ESH8': {version: 1, drawings: [{id: 'e1', type: 'box'}]},
      },
    };

    const merged = mergeSharedDrawings([primary, secondary]);
    expect(merged['practice:NQH8'].drawings.map(d => d.id)).toEqual(['d1', 'd2']);
    expect(merged['practice:NQH8'].drawings[0].text.value).toBe('PDH');
    expect(merged['practice:ESH8'].drawings.map(d => d.id)).toEqual(['e1']);
  });

  it('broadcasts cloned snapshots to sibling panes without echoing back to the source pane', () => {
    const shared = {};
    const primaryApply = vi.fn(() => true);
    const secondaryApply = vi.fn(() => true);
    const tertiaryApply = vi.fn(() => false);
    const doc = {version: 1, drawings: [{id: 'd1', type: 'hline', anchors: [{time: 1000, price: 6498}]}]};

    const count = broadcastSharedDrawings(
      shared,
      {primary: primaryApply, secondary: secondaryApply, tertiary: tertiaryApply},
      'primary',
      'practice:NQH8',
      doc,
    );

    expect(count).toBe(1);
    expect(primaryApply).not.toHaveBeenCalled();
    expect(secondaryApply).toHaveBeenCalledTimes(1);
    expect(tertiaryApply).toHaveBeenCalledTimes(1);
    expect(shared['practice:NQH8']).toEqual(doc);
    // Cloned so mutating the source doc cannot mutate synced copies
    doc.drawings[0].anchors[0].price = 9999;
    expect(shared['practice:NQH8'].drawings[0].anchors[0].price).toBe(6498);
    expect(secondaryApply.mock.calls[0][1].drawings[0].anchors[0].price).toBe(6498);
  });

  it('compares drawing lists accurately for no-op sync detection', () => {
    const a = {version: 1, drawings: [{id: 'd1', anchors: [{time: 1, price: 100}]}]};
    const b = {version: 1, drawings: [{id: 'd1', anchors: [{time: 1, price: 100}]}]};
    const c = {version: 1, drawings: [{id: 'd1', anchors: [{time: 1, price: 101}]}]};
    expect(drawingsEqual(a, b)).toBe(true);
    expect(drawingsEqual(a, c)).toBe(false);
    expect(drawingsEqual({version: 1, drawings: []}, null)).toBe(true);
  });
});
