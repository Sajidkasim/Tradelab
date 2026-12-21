"""A member's trading plan, setups, chart references, and execution analytics."""
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import Field, StringConstraints, ValidationError, model_validator
from starlette.concurrency import run_in_threadpool

from core import edge
from . import daily_journal, journal_preferences
from .image_storage import StorageUnavailable
from .schemas import StrictModel
from .playbook_review import summarize

KEY = 'primus_personal_playbook_v1'
OWNER_FILE = Path(__file__).resolve().parents[1] / 'data/private/playbook-owner.json'
MAX_SETUP_IMAGES = 4
CORE_CHECKS = ('waited_confirmation', 'stop_placed', 'risk_respected', 'exit_followed')
CHECK_LABELS = {
    'waited_confirmation': 'Waited for confirmation',
    'stop_placed': 'Protective stop in place',
    'risk_respected': 'Stayed within risk limits',
    'exit_followed': 'Followed the exit plan',
    'plan_followed': 'Followed the session plan',
}

Identifier = Annotated[str, Field(pattern=r'^[A-Za-z0-9_-]{1,64}$')]
HexId = Annotated[str, Field(pattern=r'^[a-f0-9]{32}$')]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Note = Annotated[str, Field(max_length=4000)]
Goal = Annotated[int, Field(ge=0, le=100)]
ClockTime = Annotated[str, Field(pattern=r'^$|^([01]\d|2[0-3]):[0-5]\d$')]


class Goals(StrictModel):
    waited_confirmation: Goal | None = None
    stop_placed: Goal | None = None
    risk_respected: Goal | None = None
    exit_followed: Goal | None = None
    plan_followed: Goal | None = None


class Hero(StrictModel):
    title: str = Field(default='', max_length=120)
    body: Note = ''


class CustomCheck(StrictModel):
    id: Identifier
    label: Label
    goal: Goal | None = None


class Section(StrictModel):
    id: Identifier
    title: Label
    body: Note = ''


class Window(Section):
    time: Label
    start: ClockTime = ''
    end: ClockTime = ''
    timezone: Literal['America/New_York', 'Europe/London'] = 'America/New_York'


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


class SetupImage(StrictModel):
    id: HexId
    caption: str = Field(default='', max_length=200)
    kind: Literal['example', 'invalidation'] = 'example'
    width: int = Field(default=0, ge=0, le=10000)
    height: int = Field(default=0, ge=0, le=10000)


class Setup(StrictModel):
    id: Identifier
    title: Label
    context: Note = ''
    trigger: Note = ''
    invalidation: Note = ''
    target: Note = ''
    management: Note = ''
    example: Note = ''
    lab_strategy: str = Field(default='', max_length=120)
    frame_id: Identifier | None = None
    checklist: list[Label] = Field(default_factory=list, max_length=12)
    images: list[SetupImage] = Field(default_factory=list, max_length=MAX_SETUP_IMAGES)


class Study(StrictModel):
    id: Identifier
    title: Label
    method: Note = ''
    result: Note = ''
    status: Literal['Question', 'In review', 'Reviewed', 'Parked'] = 'Question'


class RiskLimit(StrictModel):
    account_id: int = Field(gt=0)
    day: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    amount: float | None = Field(ge=0.01, le=1e10, allow_inf_nan=False)


class Book(StrictModel):
    risk_limits: list[RiskLimit] = Field(default_factory=list, max_length=1000)
    hero: Hero = Field(default_factory=Hero)
    plan: list[Section] = Field(default_factory=list, max_length=80)
    prompts: list[Section] = Field(default_factory=list, max_length=40)
    windows: list[Window] = Field(default_factory=list, max_length=32)
    regimes: list[Condition] = Field(default_factory=list, max_length=16)
    frames: list[Sequence] = Field(default_factory=list, max_length=40)
    setups: list[Setup] = Field(default_factory=list, max_length=100)
    studies: list[Study] = Field(default_factory=list, max_length=150)
    checks: list[CustomCheck] = Field(default_factory=list, max_length=8)
    goals: Goals = Field(default_factory=Goals)

    @model_validator(mode='after')
    def validate_book(self):
        for item in self.risk_limits:
            date.fromisoformat(item.day)
        if len({(r.account_id, r.day) for r in self.risk_limits}) != len(self.risk_limits):
            raise ValueError('Choose one risk limit per date and account.')
        for group in (self.plan, self.prompts, self.windows, self.regimes, self.frames,
                      self.setups, self.studies, self.checks):
            if len({row.id for row in group}) != len(group):
                raise ValueError('Each card needs its own ID.')
        for setup in self.setups:
            if len({img.id for img in setup.images}) != len(setup.images):
                raise ValueError('Each setup screenshot needs its own ID.')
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
        return [format((low + (high - low) * i / 4).normalize(), 'f') for i in range(5)]


class Update(StrictModel):
    revision: int = Field(ge=0)
    book: Book


class PromoteJournalImage(StrictModel):
    day: date
    image_id: HexId
    caption: str = Field(default='', max_length=200)
    kind: Literal['example', 'invalidation'] = 'example'


def _book_image_ids(book_dict):
    return {
        img['id']
        for setup in (book_dict.get('setups') or [])
        for img in (setup.get('images') or [])
        if isinstance(img, dict) and img.get('id')
    }


def _normalize_book(raw):
    try:
        return Book.model_validate(raw).model_dump()
    except ValidationError:
        return raw


def read(database, seed):
    saved = database.get_setting(KEY, None)
    if saved is not None:
        return {'revision': int(saved.get('revision', 0)), 'book': _normalize_book(saved.get('book') or {})}
    book = Book()
    if seed and OWNER_FILE.is_file():
        try:
            book = Book.model_validate_json(OWNER_FILE.read_bytes())
        except (OSError, ValidationError):
            raise HTTPException(500, 'Unable to load your private Playbook file.') from None
    return {'book': book.model_dump(), 'revision': 0}


def _lab_strategies(database):
    catalog = database.get_setting(edge.PLAYBOOK_KEY, {})
    from_catalog = catalog.get('strategies', []) if isinstance(catalog, dict) else []
    from_setups = [item.name for item in database.setups() if item.name]
    seen = {}
    for name in (*from_catalog, *from_setups):
        cleaned = (name or '').strip()
        if cleaned:
            seen.setdefault(cleaned.casefold(), cleaned)
    return list(seen.values())


def _bucket_stats(items):
    trades = len(items)
    wins = sum(1 for t in items if t['outcome'] == 'win')
    losses = sum(1 for t in items if t['outcome'] == 'loss')
    breakevens = sum(1 for t in items if t['outcome'] == 'breakeven')
    decided = wins + losses
    win_rate = round(100.0 * wins / decided, 1) if decided else None
    pnls = [float(t['net_pnl']) for t in items if t['net_pnl'] is not None]
    rs = [float(t['realised_r']) for t in items if t['realised_r'] is not None]
    return {
        'trades': trades,
        'wins': wins,
        'losses': losses,
        'breakevens': breakevens,
        'win_rate': win_rate,
        'net_pnl': round(sum(pnls), 2) if pnls else None,
        'recorded_pnl_trades': len(pnls),
        'total_r': round(sum(rs), 2) if rs else None,
        'avg_r': round(sum(rs) / len(rs), 2) if rs else None,
        'recorded_r_trades': len(rs),
    }


def _evaluate_period(all_days, start, end, linked, counting_days, custom_check_ids, setup=None, account_id=None):
    days = sorted((r for r in all_days if start <= r['day'] <= end), key=lambda r: r['day'], reverse=True)
    seen = set()
    lessons, records = [], []
    totals = {key: {'yes': 0, 'answered': 0, 'eligible': 0} for key in Goals.model_fields}
    custom_totals = {cid: {'yes': 0, 'answered': 0, 'eligible': 0} for cid in custom_check_ids}

    def count_in(store, key, answer):
        stat = store[key]
        stat['eligible'] += 1
        if answer in ('Yes', 'No', 'Partly'):
            stat['answered'] += 1
            stat['yes'] += int(answer == 'Yes')

    for row in days:
        day = row['day']
        cards = row.get('trades', [])
        has_match = False
        has_live_card = False
        for card in cards:
            link = card.get('lab_trade_id')
            trade = linked.get(int(link)) if link else None
            # Only exclude backtests. Live Journal Execution Replay (`replay_id`) stays included.
            if card.get('source') == 'backtest' or (trade and trade.source in daily_journal.BACKTEST_SOURCES):
                continue
            has_live_card = True
            if link:
                link_id = int(link)
                if counting_days.get(link_id, day) != day or link_id in seen:
                    continue
                seen.add(link_id)
            if setup and card.get('playbook_setup') != setup:
                continue
            ids = daily_journal.card_accounts(card)
            if account_id is not None and account_id not in ids:
                continue
            has_match = True
            flags = {k: card.get(k) for k in CORE_CHECKS}
            for key, value in flags.items():
                count_in(totals, key, value)
            raw_custom = card.get('playbook_checks')
            custom_vals = raw_custom if isinstance(raw_custom, dict) else {}
            for cid in custom_check_ids:
                count_in(custom_totals, cid, custom_vals.get(cid))

            net_pnl = trade.net_pnl if trade is not None else card.get('net_pnl')
            if account_id is not None and len(ids) > 1 and net_pnl is not None:
                net_pnl = round(float(net_pnl) / len(ids), 2)
            risk_amount = trade.initial_risk if trade is not None else card.get('risk_amount')
            card_outcome = (
                daily_journal.outcome(net_pnl)
                if net_pnl is not None
                else (card.get('outcome') or 'not_recorded')
            )
            realised_r = None
            if net_pnl is not None and risk_amount is not None:
                try:
                    risk_f = float(risk_amount)
                    if risk_f > 0:
                        realised_r = round(float(net_pnl) / risk_f, 2)
                except (TypeError, ValueError):
                    realised_r = None

            any_no = any(flags[k] == 'No' for k in CORE_CHECKS) or any(
                custom_vals.get(cid) == 'No' for cid in custom_check_ids
            )
            all_core_yes = all(flags[k] == 'Yes' for k in CORE_CHECKS)
            disciplined = False if any_no else (True if all_core_yes else None)

            records.append({
                'account_ids': ids,
                'day': day,
                'id': card['id'],
                'symbol': (trade.symbol if trade is not None else card.get('symbol')) or '',
                'direction': (trade.direction if trade is not None else card.get('direction')) or '',
                'time': card.get('time') or '',
                'strategy': (trade.setup_name if trade is not None else card.get('strategy')) or '',
                'setup': card.get('playbook_setup'),
                'grade': card.get('setup_grade'),
                'outcome': card_outcome,
                'net_pnl': round(float(net_pnl), 2) if net_pnl is not None else None,
                'risk_amount': round(float(risk_amount), 2) if risk_amount is not None else None,
                'realised_r': realised_r,
                'disciplined': disciplined,
                'playbook_checks': {cid: custom_vals[cid] for cid in custom_check_ids if cid in custom_vals},
                'playbook_confluence': card.get('playbook_confluence') or [],
                **flags,
            })

        if account_id is not None and not has_match:
            continue
        if (not setup or has_match) and (row.get('lesson') or '').strip():
            lessons.append({'day': day, 'text': row['lesson']})
        if setup and not has_match:
            continue
        # Backtest-only days without an explicit live no-trade plan do not count as live plan adherence.
        explicit_no_trade = bool(row.get('no_trade_plan') or row.get('traded_today') == 'No')
        if not has_live_card and cards and not explicit_no_trade:
            continue
        if has_match or row.get('traded_today') or row.get('plan_followed') or row.get('no_trade_plan'):
            count_in(totals, 'plan_followed', row.get('plan_followed'))

    return totals, custom_totals, lessons, records


def _compute_analytics(records, custom_check_ids):
    disciplined = [t for t in records if t['disciplined'] is True]
    broken = [t for t in records if t['disciplined'] is False]
    incomplete = [t for t in records if t['disciplined'] is None]
    discipline_impact = {
        'disciplined': _bucket_stats(disciplined),
        'broken': _bucket_stats(broken),
        'incomplete': _bucket_stats(incomplete),
    }

    rule_cost = {}
    for key in CORE_CHECKS:
        yes_items = [t for t in records if t.get(key) == 'Yes']
        no_items = [t for t in records if t.get(key) == 'No']
        ys = _bucket_stats(yes_items)
        ns = _bucket_stats(no_items)
        rule_cost[key] = {
            'yes_trades': ys['trades'],
            'no_trades': ns['trades'],
            'yes_win_rate': ys['win_rate'],
            'no_win_rate': ns['win_rate'],
            'yes_avg_r': ys['avg_r'],
            'no_avg_r': ns['avg_r'],
            'yes_net_pnl': ys['net_pnl'],
            'no_net_pnl': ns['net_pnl'],
        }
    for cid in custom_check_ids:
        yes_items = [t for t in records if t['playbook_checks'].get(cid) == 'Yes']
        no_items = [t for t in records if t['playbook_checks'].get(cid) == 'No']
        ys = _bucket_stats(yes_items)
        ns = _bucket_stats(no_items)
        rule_cost[cid] = {
            'yes_trades': ys['trades'],
            'no_trades': ns['trades'],
            'yes_win_rate': ys['win_rate'],
            'no_win_rate': ns['win_rate'],
            'yes_avg_r': ys['avg_r'],
            'no_avg_r': ns['avg_r'],
            'yes_net_pnl': ys['net_pnl'],
            'no_net_pnl': ns['net_pnl'],
        }

    by_setup = {}
    for t in records:
        sid = t.get('setup')
        if not sid:
            continue
        by_setup.setdefault(sid, []).append(t)

    scorecard = []
    for sid, items in by_setup.items():
        stats = _bucket_stats(items)
        answered_checks = 0
        yes_checks = 0
        no_counts = {}
        for t in items:
            for key in CORE_CHECKS:
                val = t.get(key)
                if val in ('Yes', 'No'):
                    answered_checks += 1
                    if val == 'Yes':
                        yes_checks += 1
                    else:
                        no_counts[key] = no_counts.get(key, 0) + 1
            for cid in custom_check_ids:
                val = t['playbook_checks'].get(cid)
                if val in ('Yes', 'No'):
                    answered_checks += 1
                    if val == 'Yes':
                        yes_checks += 1
                    else:
                        no_counts[cid] = no_counts.get(cid, 0) + 1
        top_leak = max(no_counts.items(), key=lambda pair: pair[1])[0] if no_counts else None
        scorecard.append({
            'id': sid,
            **stats,
            'adherence_pct': round(100.0 * yes_checks / answered_checks, 1) if answered_checks else None,
            'disciplined_trades': sum(1 for t in items if t['disciplined'] is True),
            'broken_trades': sum(1 for t in items if t['disciplined'] is False),
            'top_leak': top_leak,
        })
    scorecard.sort(key=lambda item: (-item['trades'], -(item['net_pnl'] or 0.0)))
    return discipline_impact, rule_cost, scorecard


def review(database, start, end, setup=None, book=None, account_id=None):
    """Only explicit Journal responses count. Deduplicate linked trades across periods."""
    all_days = daily_journal._raw_entries(database)
    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)
    span_days = (end_date - start_date).days
    prev_end_date = start_date - timedelta(days=1)
    prev_start_date = prev_end_date - timedelta(days=span_days)
    prev_start, prev_end = prev_start_date.isoformat(), prev_end_date.isoformat()

    relevant_days = [r for r in all_days if prev_start <= r['day'] <= end]
    links = {int(t['lab_trade_id']) for row in relevant_days for t in row.get('trades', []) if t.get('lab_trade_id')}
    linked = database.get_trades_by_ids(links) if links else {}
    counting_days = daily_journal._counting_days(all_days) if links else {}

    if book is None:
        saved = database.get_setting(KEY, None)
        book = _normalize_book(saved.get('book') or {}) if isinstance(saved, dict) else {}
    custom_check_ids = [c['id'] for c in (book.get('checks') or []) if isinstance(c, dict) and c.get('id')]

    totals, custom_totals, lessons, records = _evaluate_period(
        all_days, start, end, linked, counting_days, custom_check_ids, setup=setup, account_id=account_id,
    )
    prev_totals, prev_custom_totals, _, _ = _evaluate_period(
        all_days, prev_start, prev_end, linked, counting_days, custom_check_ids, setup=setup, account_id=account_id,
    )
    discipline_impact, rule_cost, setup_scorecard = _compute_analytics(records, custom_check_ids)

    accounts, drawdowns = daily_journal.account_drawdowns(database)
    return {
        **summarize(records, accounts, account_id, book, start, end, totals, custom_totals),
        'drawdowns': drawdowns,
        'metrics': totals,
        'custom_metrics': custom_totals,
        'previous_metrics': prev_totals,
        'previous_custom_metrics': prev_custom_totals,
        'previous_period': {'start': prev_start, 'end': prev_end},
        'discipline_impact': discipline_impact,
        'rule_cost': rule_cost,
        'setup_scorecard': setup_scorecard,
        'lessons': lessons,
        'trades': records,
    }


def coach_context(database, entry, trades_subset, *, seed=False):
    """Build a compact, bounded Playbook summary for Primax AI Journal reviews."""
    book = read(database, seed)['book']
    setups_by_id = {s['id']: s for s in book.get('setups', []) if isinstance(s, dict) and s.get('id')}
    checks_by_id = {c['id']: c['label'] for c in book.get('checks', []) if isinstance(c, dict) and c.get('id')}
    prefs = journal_preferences.read(database)

    matched_setups = {}
    trade_audits = []
    for trade in trades_subset:
        sid = trade.get('playbook_setup')
        setup = setups_by_id.get(sid) if sid else None
        if setup and sid not in matched_setups and len(matched_setups) < 4:
            matched_setups[sid] = {
                'title': setup['title'][:100],
                'trigger': (setup.get('trigger') or '')[:220],
                'invalidation': (setup.get('invalidation') or '')[:220],
                'management': (setup.get('management') or '')[:180],
                'checklist': [item[:80] for item in (setup.get('checklist') or [])[:6]],
            }
        checks = {CHECK_LABELS[k]: trade[k] for k in CORE_CHECKS if trade.get(k) in ('Yes', 'No')}
        custom = trade.get('playbook_checks')
        if isinstance(custom, dict):
            for cid, answer in custom.items():
                if cid in checks_by_id and answer in ('Yes', 'No'):
                    checks[checks_by_id[cid][:60]] = answer
        if setup or checks or trade.get('playbook_confluence'):
            trade_audits.append({
                'symbol': str(trade.get('symbol') or '')[:24],
                'setup': setup['title'][:80] if setup else (sid or ''),
                'grade': str(trade.get('setup_grade') or '')[:10],
                'checks': checks,
                'confluence_met': [str(c)[:60] for c in (trade.get('playbook_confluence') or [])[:6]],
            })

    rules_text = (prefs.get('trading_rules') or '').strip()[:420]
    hero = book.get('hero') or {}
    plan_followed = entry.get('plan_followed')
    if not (matched_setups or trade_audits or rules_text or hero.get('title')):
        return None
    context = {}
    if hero.get('title'):
        context['manifesto'] = f"{hero['title'][:100]}: {(hero.get('body') or '')[:200]}".strip(': ')
    if plan_followed:
        context['day_plan_followed'] = plan_followed
    if rules_text:
        context['trading_rules'] = rules_text
    if matched_setups:
        context['matched_setups'] = list(matched_setups.values())
    if trade_audits:
        context['trade_playbook_audits'] = trade_audits[:6]
    return context


def mount(app, config, workspace, db, journal_preview):
    def current(database, member):
        owner = member['key'] == 'owner'
        return read(database, owner)

    def require_images():
        journal_preview()
        if not app.state.image_storage.enabled:
            raise HTTPException(503, 'Screenshot storage is unavailable.')

    @app.post('/api/personal-playbook/gap')
    def gap(payload: Gap, member=Depends(workspace)):
        journal_preview()
        return payload.levels()

    @app.get('/api/personal-playbook')
    def get_book(request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            prefs = journal_preferences.read(database)
            return {
                **current(database, member),
                'rules': prefs['trading_rules'],
                'timezone': prefs['timezone'],
                'images_enabled': app.state.image_storage.enabled,
                'lab_strategies': _lab_strategies(database),
                'instruments': sorted(database.instruments().keys()),
            }

    @app.get('/api/personal-playbook/setups')
    def get_setups(request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            items = current(db(request, member), member)['book']['setups']
            return [{'id': s['id'], 'title': s['title']} for s in items]

    @app.get('/api/personal-playbook/journal-meta')
    def get_journal_meta(request: Request, member=Depends(workspace)):
        journal_preview()
        with app.state.workspaces.workspace_lock(member['key']):
            book = current(db(request, member), member)['book']
            return {
                'setups': [
                    {
                        'id': s['id'],
                        'title': s['title'],
                        'lab_strategy': s.get('lab_strategy', ''),
                        'frame_id': s.get('frame_id'),
                        'checklist': s.get('checklist', []),
                    }
                    for s in book['setups']
                ],
                'checks': book.get('checks', []),
                'images_enabled': app.state.image_storage.enabled,
            }

    @app.put('/api/personal-playbook')
    def update(payload: Update, request: Request, member=Depends(workspace)):
        journal_preview()
        removed_images = set()
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            existing = current(database, member)
            if existing['revision'] != payload.revision:
                raise HTTPException(409, 'Your Playbook changed in another tab. Copy your edits and reload.')
            existing_images = _book_image_ids(existing['book'])
            next_book = payload.book.model_dump()
            next_images = _book_image_ids(next_book)
            if not next_images.issubset(existing_images):
                raise HTTPException(422, 'Setup screenshots must be uploaded through your Playbook.')
            removed_images = existing_images - next_images
            saved = {'revision': payload.revision + 1, 'book': next_book}
            database.set_setting(KEY, saved)
            app.state.workspaces.bump(member['key'])
        for img_id in removed_images:
            app.state.image_storage.discard_playbook(member['key'], img_id)
        return saved

    @app.post('/api/personal-playbook/setups/{setup_id}/images')
    async def upload_setup_image(
        setup_id: str,
        request: Request,
        file: UploadFile = File(...),
        caption: str = Form(''),
        kind: Literal['example', 'invalidation'] = Form('example'),
        member=Depends(workspace),
    ):
        require_images()
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', setup_id):
            raise HTTPException(422, 'Invalid setup identifier.')
        clean_caption = caption.strip()[:200]
        try:
            content = await file.read(daily_journal.MAX_UPLOAD + 1)
        finally:
            await file.close()
        if len(content) > daily_journal.MAX_UPLOAD:
            raise HTTPException(413, 'Choose a screenshot smaller than 8 MB.')

        def operation():
            data, width, height = daily_journal.compress(content)
            image_id = uuid4().hex
            with app.state.workspaces.workspace_lock(member['key']):
                database = db(request, member)
                existing = current(database, member)
                book = dict(existing['book'])
                setups = [dict(s) for s in book.get('setups', [])]
                target = next((s for s in setups if s['id'] == setup_id), None)
                if target is None:
                    raise HTTPException(404, 'Save this setup before adding a chart example.')
                imgs = list(target.get('images') or [])
                if len(imgs) >= MAX_SETUP_IMAGES:
                    raise HTTPException(422, f'Keep up to {MAX_SETUP_IMAGES} chart examples per setup.')
                item = {'id': image_id, 'caption': clean_caption, 'kind': kind, 'width': width, 'height': height}
                target['images'] = [*imgs, item]
                book['setups'] = setups
                validated = Book.model_validate(book).model_dump()
                app.state.image_storage.put_playbook(member['key'], image_id, data)
                try:
                    saved = {'revision': existing['revision'] + 1, 'book': validated}
                    database.set_setting(KEY, saved)
                    app.state.workspaces.bump(member['key'])
                except Exception:
                    app.state.image_storage.discard_playbook(member['key'], image_id)
                    raise
                return {**saved, 'image': item}

        try:
            return await run_in_threadpool(operation)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

    @app.post('/api/personal-playbook/setups/{setup_id}/images/from-journal')
    def promote_journal_image(
        setup_id: str,
        payload: PromoteJournalImage,
        request: Request,
        member=Depends(workspace),
    ):
        require_images()
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', setup_id):
            raise HTTPException(422, 'Invalid setup identifier.')
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            day_str = payload.day.isoformat()
            entry = daily_journal.entry(database, day_str)
            source_img = next((img for img in entry.get('images', []) if img['id'] == payload.image_id), None)
            if source_img is None:
                raise HTTPException(404, 'Screenshot not found in that Journal entry.')
            existing = current(database, member)
            book = dict(existing['book'])
            setups = [dict(s) for s in book.get('setups', [])]
            target = next((s for s in setups if s['id'] == setup_id), None)
            if target is None:
                raise HTTPException(404, 'Setup not found in your Playbook.')
            imgs = list(target.get('images') or [])
            if len(imgs) >= MAX_SETUP_IMAGES:
                raise HTTPException(422, f'Keep up to {MAX_SETUP_IMAGES} chart examples per setup.')
            raw_bytes = app.state.image_storage.read(member['key'], day_str, payload.image_id)
            if raw_bytes is None:
                raise HTTPException(404, 'Screenshot file could not be read.')
            new_id = uuid4().hex
            caption = payload.caption.strip()[:200] or f'Journal · {day_str}'
            item = {
                'id': new_id,
                'caption': caption,
                'kind': payload.kind,
                'width': int(source_img.get('width') or 0),
                'height': int(source_img.get('height') or 0),
            }
            target['images'] = [*imgs, item]
            book['setups'] = setups
            validated = Book.model_validate(book).model_dump()
            app.state.image_storage.put_playbook(member['key'], new_id, raw_bytes)
            try:
                saved = {'revision': existing['revision'] + 1, 'book': validated}
                database.set_setting(KEY, saved)
                app.state.workspaces.bump(member['key'])
            except Exception:
                app.state.image_storage.discard_playbook(member['key'], new_id)
                raise
            return {**saved, 'image': item}

    @app.get('/api/personal-playbook/images/{image_id}')
    def read_setup_image(image_id: str, request: Request, member=Depends(workspace)):
        require_images()
        if not re.fullmatch(r'[a-f0-9]{32}', image_id):
            raise HTTPException(404)
        with app.state.workspaces.workspace_lock(member['key']):
            book = current(db(request, member), member)['book']
            if image_id not in _book_image_ids(book):
                raise HTTPException(404)
        try:
            data = app.state.image_storage.read_playbook(member['key'], image_id)
        except StorageUnavailable:
            raise HTTPException(503, 'Screenshot storage is temporarily unavailable.') from None
        if data is None:
            raise HTTPException(404)
        return Response(
            data,
            media_type='image/webp',
            headers={
                'Content-Disposition': 'inline; filename="primus-setup.webp"',
                'Cache-Control': 'private, no-store',
            },
        )

    @app.delete('/api/personal-playbook/setups/{setup_id}/images/{image_id}')
    def delete_setup_image(setup_id: str, image_id: str, request: Request, member=Depends(workspace)):
        require_images()
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', setup_id) or not re.fullmatch(r'[a-f0-9]{32}', image_id):
            raise HTTPException(404)
        should_discard = False
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            existing = current(database, member)
            book = dict(existing['book'])
            setups = [dict(s) for s in book.get('setups', [])]
            target = next((s for s in setups if s['id'] == setup_id), None)
            if target is None:
                raise HTTPException(404)
            imgs = list(target.get('images') or [])
            next_imgs = [img for img in imgs if img.get('id') != image_id]
            if len(next_imgs) == len(imgs):
                raise HTTPException(404)
            target['images'] = next_imgs
            book['setups'] = setups
            saved = {'revision': existing['revision'] + 1, 'book': Book.model_validate(book).model_dump()}
            database.set_setting(KEY, saved)
            app.state.workspaces.bump(member['key'])
            should_discard = image_id not in _book_image_ids(saved['book'])
        if should_discard:
            app.state.image_storage.discard_playbook(member['key'], image_id)
        return saved

    @app.get('/api/personal-playbook/review')
    def get_review(start: date, end: date, request: Request, setup: Identifier | None = None, account_id: int | None = None,
                   member=Depends(workspace)):
        journal_preview()
        if not 0 <= (end - start).days <= 365:
            raise HTTPException(422, 'Choose a period of up to one year.')
        with app.state.workspaces.workspace_lock(member['key']):
            database = db(request, member)
            book = current(database, member)['book']
            return review(database, start.isoformat(), end.isoformat(), setup, book=book, account_id=account_id)
