import {describe, expect, it} from 'vitest';
import {blankEntry, journalChanges, rebaseJournalDraft} from './journalDraft';

describe('Journal drafts', () => {
  it('only submits edited fields', () => {
    const saved = {...blankEntry('2026-02-01'), plan: 'In the database'};
    expect(journalChanges(saved, {...saved, lesson: 'My review'})).toEqual({lesson: 'My review'});
  });

  it('keeps edits typed during a save and accepts unrelated saved fields', () => {
    const before = {...blankEntry('2026-02-01'), plan: 'Submitted plan'};
    const current = {...before, lesson: 'Typed while saving'};
    const saved = {...before, notes: 'Saved elsewhere'};
    expect(rebaseJournalDraft(saved, before, current)).toEqual({...current, notes: 'Saved elsewhere'});
  });

  it('can use the saved version of the conflicting field and retain other edits', () => {
    const before = blankEntry('2026-02-01');
    const saved = {...before, plan: 'Saved elsewhere'};
    const current = {...before, plan: 'Conflicting', lesson: 'Keep this'};
    expect(rebaseJournalDraft(saved, before, current, [], ['plan'])).toEqual({...saved, lesson: 'Keep this'});
  });
});
