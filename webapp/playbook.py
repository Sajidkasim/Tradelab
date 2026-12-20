"""A member's trading plan. Strategy Lab strategies and research stay independent."""
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Request
from pydantic import Field, StringConstraints, ValidationError, model_validator

from . import daily_journal, journal_preferences
from .schemas import StrictModel

KEY = 'primus_personal_playbook_v1'
OWNER_FILE = Path(__file__).resolve().parents[1] / 'data/private/playbook-owner.json'
Identifier = Annotated[str, Field(pattern=r'^[A-Za-z0-9_-]{1,64}$')]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Note = Annotated[str, Field(max_length=4000)]
Goal = Annotated[int, Field(ge=0, le=100)]


class Goals(StrictModel):
    waited_confirmation: Goal | None = None
    stop_placed: Goal | None = None
    risk_respected: Goal | None = None
    exit_followed: Goal | None = None
    plan_followed: Goal | None = None


class Section(StrictModel):
    id: Identifier
    title: Label
    body: Note = ''


class Window(Section):
    time: Label


class Condition(Section):
    shape: Literal['wide-trend', 'wide-chop', 'tight-trend', 'tight-chop', 'none'] = 'none'


class Sequence(StrictModel):
    id: Identifier
    level: Label
    structure: Label
    reaction: Label
    execution: str = Field(default='', max_length=120)
    management: str = Field(default='', max_length=120)
    body: Note = ''


class Setup(StrictModel):
    id: Identifier
    title: Label
    context: Note = ''
    trigger: Note = ''
    invalidation: Note = ''
    target: Note = ''
    management: Note = ''
    example: Note = ''


class Study(StrictModel):
    id: Identifier
    title: Label
    method: Note = ''
    result: Note = ''
    status: Literal['Question', 'In review', 'Reviewed', 'Parked'] = 'Question'


class Book(StrictModel):
    plan: list[Section] = Field(default_factory=list, max_length=80)
    prompts: list[Section] = Field(default_factory=list, max_length=40)
    windows: list[Window] = Field(default_factory=list, max_length=32)
    regimes: list[Condition] = Field(default_factory=list, max_length=16)
    frames: list[Sequence] = Field(default_factory=list, max_length=40)
    setups: list[Setup] = Field(default_factory=list, max_length=100)
    studies: list[Study] = Field(default_factory=list, max_length=150)
    goals: Goals = Field(default_factory=Goals)

    @model_validator(mode='after')
    def validate_book(self):
        for group in (self.plan, self.prompts, self.windows, self.regimes, self.frames, self.setups, self.studies):
            if len({row.id for row in group}) != len(group):
                raise ValueError('Each card needs its own ID.')
        if len(self.model_dump_json().encode()) > 256 * 1024:
            raise ValueError('Keep the Playbook under 256 KB.')
        return self


class Gap(StrictModel):
    close: Decimal = Field(gt=0, max_digits=18, decimal_places=8)
    opening: Decimal = Field(gt=0, max_digits=18, decimal_places=8)

    def levels(self):
        low, high = sorted((self.close, self.opening))
        if low == high:
            return []
        return [format((low + (high-low)*i/4).normalize(), 'f') for i in range(5)]


class Update(StrictModel):
    revision: int = Field(ge=0)
    book: Book


def read(database, seed):
    saved = database.get_setting(KEY, None)
    if saved is not None:
        return saved
    book = Book()
    if seed and OWNER_FILE.is_file():
        try:
            book = Book.model_validate_json(OWNER_FILE.read_bytes())
        except (OSError, ValidationError):
            raise HTTPException(500, 'Unable to load your private Playbook file.') from None
    return {'book': book.model_dump(), 'revision': 0}


def review(database, start, end, setup=None):
    """Only explicit Journal responses count. Deduplicate linked trades across periods."""
    all_days = daily_journal._raw_entries(database)
    first = daily_journal._counting_days(all_days)
    days = sorted((r for r in all_days if start <= r['day'] <= end), key=lambda r: r['day'], reverse=True)
    links = {t['lab_trade_id'] for row in days for t in row.get('trades', []) if t.get('lab_trade_id')}
    linked = database.get_trades_by_ids(links) if links else {}
    seen = set()
    lessons, records = [], []
    totals = {key: {'yes': 0, 'answered': 0, 'eligible': 0} for key in Goals.model_fields}

    def count(key, answer):
        stat = totals[key]
        stat['eligible'] += 1
        if answer in ('Yes', 'No', 'Partly'):
            stat['answered'] += 1
            stat['yes'] += int(answer == 'Yes')

    for row in days:
        day = row['day']
        cards = row.get('trades', [])
        has_match = False
        for card in cards:
            link = card.get('lab_trade_id')
            trade = linked.get(link)
            if (card.get('source') == 'backtest' or card.get('replay_id')
                    or (trade and trade.source in daily_journal.BACKTEST_SOURCES)):
                continue
            if link:
                if first.get(link) != day or link in seen:
                    continue
                seen.add(link)
            if setup and card.get('playbook_setup') != setup:
                continue
            has_match = True
            flags = {k: card.get(k) for k in totals if k != 'plan_followed'}
            for key, value in flags.items():
                count(key, value)
            records.append({'day': day, 'id': card['id'], 'symbol': card.get('symbol', ''),
                            'setup': card.get('playbook_setup'), 'grade': card.get('setup_grade'), **flags})
        if (not setup or has_match) and (row.get('lesson') or '').strip():
            lessons.append({'day': day, 'text': row['lesson']})
        if not has_match and (setup or cards):
            continue
        if has_match or row.get('traded_today') or row.get('plan_followed') or row.get('no_trade_plan'):
            count('plan_followed', row.get('plan_followed'))
    return {'metrics': totals, 'lessons': lessons, 'trades': records}


def mount(app, config, workspace, db, journal_preview):
    def current(database, member):
        owner = member['key'] == 'owner' and (config.google_required or config.password_required)
        return read(database, owner)

    @app.post('/api/personal-playbook/gap')
    def gap(payload: Gap, member=Depends(workspace)):
        journal_preview()
        return payload.levels()

    @app.get('/api/personal-playbook')
    def get_book(request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            return {**current(database, member), 'rules': journal_preferences.read(database)['trading_rules']}

    @app.get('/api/personal-playbook/setups')
    def get_setups(request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            items = current(db(request, member), member)['book']['setups']
            return [{'id': s['id'], 'title': s['title']} for s in items]

    @app.put('/api/personal-playbook')
    def update(payload: Update, request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            if current(database, member)['revision'] != payload.revision:
                raise HTTPException(409, 'Your Playbook changed in another tab. Copy your edits and reload.')
            saved = {'revision': payload.revision + 1, 'book': payload.book.model_dump()}
            database.set_setting(KEY, saved)
            app.state.workspaces.bump(member['key'])
            return saved

    @app.get('/api/personal-playbook/review')
    def get_review(start: date, end: date, request: Request, setup: Identifier | None = None,
                   member=Depends(workspace)):
        journal_preview()
        if not 0 <= (end - start).days <= 365:
            raise HTTPException(422, 'Choose a period of up to one year.')
        with app.state.workspaces.workspace_lock(member['key']):
            return review(db(request, member), start.isoformat(), end.isoformat(), setup)
