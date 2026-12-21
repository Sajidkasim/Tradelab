"""Private daily Journal notes/cards; saving alone never creates Lab trades."""
from collections import defaultdict
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from uuid import uuid4
from zoneinfo import ZoneInfo
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

from core.models import BACKTEST_SOURCES
from . import custom_trade_fields
from .journal_replay import KEY as REPLAY_IMPORTS_KEY

PREFIX = 'primus_daily_entry:'
MAX_UPLOAD = 8 * 1024 * 1024
MAX_IMAGES = 6
EDITABLE_DEFAULTS = {'plan': '', 'notes': '', 'lesson': '', 'mindset': 'Not set',
                     'plan_followed': None, 'no_trade_plan': False, 'traded_today': None, 'trades': []}


def _stored_entry(database, day):
    stored = database.get_setting(PREFIX + day, {})
    return {**EDITABLE_DEFAULTS, 'day': day, 'images': [], 'updated_at': None,
            **(stored if not stored.get('deleted_at') else {})}


def field_versions(row):
    """Hash editable stored values so unrelated saves can merge without copying old drafts."""
    return {key: sha256(json.dumps(row.get(key, default), sort_keys=True).encode()).hexdigest()
            for key, default in EDITABLE_DEFAULTS.items()}


def conflicting_fields(database, day, values, expected, was_saved):
    row = _stored_entry(database, day)
    if was_saved and row['updated_at'] is None:
        return list(values)
    versions = field_versions(row)
    return [key for key, value in values.items()
            if expected.get(key) != versions[key] and value != row[key]]


def _raw_entries(database, month=None):
    return [row for row in database.settings_with_prefix(PREFIX + (month or '')).values()
            if isinstance(row, dict) and row.get('day') and not row.get('deleted_at')]


def _counting_days(rows):
    """Keep legacy cross-day links readable, counting the first Journal day only."""
    days = {}
    for row in rows:
        day = row['day']
        for card in row.get('trades', []):
            if linked := card.get('lab_trade_id'):
                linked = int(linked)
                days[linked] = min(day, days.get(linked, day))
    return days


def _entry_response(database, row):
    days = _counting_days(_raw_entries(database)) if any(
        card.get('lab_trade_id') for card in row['trades']) else {}
    return {**with_day_result(database, row, counting_days=days), 'field_versions': field_versions(row)}


def entry(database, day):
    return _entry_response(database, _stored_entry(database, day))


def save(database, day, values):
    result = {**_stored_entry(database, day), **values, 'day': day,
              'updated_at': datetime.now(timezone.utc).isoformat()}
    result.pop('day_result', None)
    result.pop('trade_results', None)
    database.set_setting(PREFIX + day, result)
    return _entry_response(database, result)


def entries(database, month=None, query='', entry_filter='all'):
    raw_rows = _raw_entries(database, month)
    linked_in_view = any(card.get('lab_trade_id') for row in raw_rows for card in row.get('trades', []))
    counting_days = _counting_days(_raw_entries(database) if month else raw_rows) if linked_in_view else {}
    if query:
        raw_rows = [row for row in raw_rows if _matches_query(row, query)]
    if entry_filter == 'trades':
        raw_rows = [row for row in raw_rows if row.get('trades')]
    elif entry_filter == 'plan_no':
        raw_rows = [row for row in raw_rows if row.get('plan_followed') in ('No', 'Partly')]
    raw_rows.sort(key=lambda row: row['day'], reverse=True)
    if not raw_rows:
        return []
    has_replays = any(card.get('replay_id') for row in raw_rows for card in row.get('trades', []))
    replay_ids = database.get_setting(REPLAY_IMPORTS_KEY, {}) if has_replays else {}
    linked_ids = {card.get('lab_trade_id') for row in raw_rows for card in row.get('trades', []) if card.get('lab_trade_id')}
    trades_by_id = database.get_trades_by_ids(linked_ids) if linked_ids else {}
    result = [with_day_result(database, row, replay_ids=replay_ids, trades_by_id=trades_by_id,
                              counting_days=counting_days) for row in raw_rows]
    if entry_filter in ('win', 'loss'):
        active, _ = _scope_accounts(account_drawdowns(database)[0])
        active_ids = {account.id for account in active}
        result = [row for row in result if outcome(_scoped_day_pnl(row, active_ids, True, require_complete=True)[0]) == entry_filter]
    return result


def _matches_query(row, query):
    text = [row.get(key) for key in ('day', 'plan', 'notes', 'lesson', 'mindset')]
    text.extend(card.get(key) for card in row.get('trades', []) for key in ('symbol', 'strategy', 'notes', 'level'))
    return query in ' '.join(part for part in text if isinstance(part, str)).casefold()


def card_accounts(card):
    """Legacy cards stored a single account ID."""
    return card.get('account_ids', []) or ([card['account_id']] if card.get('account_id') is not None else [])


def with_day_result(database, row, *, replay_ids=None, trades_by_id=None, counting_days=None):
    """Journal-only totals computed in pure Python; missing results never imply zero."""
    trades = []
    amounts = []
    trade_results = []
    excluded_trade_ids = []
    seen = set()
    row_trades = row.get('trades', [])
    if replay_ids is None:
        replay_ids = database.get_setting(REPLAY_IMPORTS_KEY, {}) if any(card.get('replay_id') for card in row_trades) else {}
    if trades_by_id is None:
        linked_ids = {card.get('lab_trade_id') for card in row_trades if card.get('lab_trade_id')}
        trades_by_id = database.get_trades_by_ids(linked_ids) if linked_ids else {}
    for card in row_trades:
        if card.get('replay_id') and card['replay_id'] not in replay_ids:
            card = {**card, 'replay_id': None}
        linked = int(card['lab_trade_id']) if card.get('lab_trade_id') else None
        trade = trades_by_id.get(linked)
        if trade is not None:
            card = {**card, 'custom_fields': custom_trade_fields.values(trade.tags, trade.custom_metadata)}
        trades.append(card)
        if card.get('source') == 'backtest' or (trade and trade.source in BACKTEST_SOURCES):
            excluded_trade_ids.append(card['id'])
            continue
        if linked and (counting_days or {}).get(linked, row['day']) != row['day']:
            excluded_trade_ids.append(card['id'])
            continue
        if linked in seen:
            continue
        if linked:
            seen.add(linked)
        net = trade.net_pnl if trade is not None else card.get('net_pnl')
        amounts.append(net)
        result = {'account_id': card.get('account_id'), 'net_pnl': net}
        selected = card_accounts(card)
        if len(selected) > 1:
            result['account_ids'] = selected
        trade_results.append(result)
    recorded = [float(amount) for amount in amounts if amount is not None]
    total = None
    if amounts and len(recorded) == len(amounts):
        total = round(sum(recorded), 10)
    return {**row, 'trades': trades, 'trade_results': trade_results, 'excluded_trade_ids': excluded_trade_ids, 'day_result': {'net_pnl': total, 'outcome': outcome(total),
                                 'recorded_trades': len(recorded), 'total_trades': len(amounts)}}


def image_path(config, member, day, image_id):
    if not config.local or not config.site_preview:
        raise PermissionError('Local Journal preview only.')
    if not re.fullmatch(r'owner|[a-f0-9]{32}', member) or not re.fullmatch(r'[a-f0-9]{32}', image_id):
        raise ValueError('Invalid image reference.')
    return Path(config.database).resolve().parent / 'journal-images' / member / day / (image_id + '.webp')


def compress(content):
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(content)) as source:
                if source.format not in ('PNG', 'JPEG', 'WEBP') or source.width * source.height > 16000000:
                    raise ValueError('Choose a PNG, JPEG or WebP image under 16 megapixels.')
                if getattr(source, 'n_frames', 1) != 1:
                    raise ValueError('Choose a still screenshot rather than an animation.')
                image = ImageOps.exif_transpose(source).convert('RGB')
                image.thumbnail((2200, 2200))
                output = BytesIO()
                image.save(output, format='WEBP', quality=84, method=4)
                return output.getvalue(), image.width, image.height
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValueError('Choose a readable PNG, JPEG or WebP screenshot.') from None


def add_image(database, config, member, day, content, trade_id="", storage=None):
    previous = entry(database, day)
    if trade_id and not any(t['id'] == trade_id for t in previous['trades']):
        raise ValueError('Save this trade before adding a screenshot.')
    if len(previous['images']) >= MAX_IMAGES:
        raise ValueError('Keep up to six screenshots per day in this preview.')
    data, width, height = compress(content)
    image_id = uuid4().hex
    if storage is None:
        from .image_storage import ImageStorage
        storage = ImageStorage(config)
    storage.put(member, day, image_id, data)
    item = {'id': image_id, 'trade_id': trade_id or None, 'width': width, 'height': height, 'size': len(data)}
    try:
        return save(database, day, {'images': [*previous['images'], item]})
    except Exception:
        storage.discard_unreferenced(member, day, image_id)
        raise


def save_day(database, day, values):
    incoming = values.get('trades')
    if incoming is not None:
        previous = _stored_entry(database, day)
        ids = [t['id'] for t in incoming]
        if len(set(ids)) != len(ids):
            raise ValueError('Each journal trade needs its own reference.')
        old = {t['id']: t for t in previous['trades']}
        cards = []
        account_ids = {account.id for account in database.accounts()}
        replay_ids = database.get_setting(REPLAY_IMPORTS_KEY, {}) if any(item.get('replay_id') for item in incoming) else {}
        for item in incoming:
            if item.get('replay_id') and item['replay_id'] not in replay_ids:
                raise ValueError('Choose an imported replay from your workspace.')
            prior = old.get(item['id'], {})
            if 'account_ids' in item:
                selected = list(dict.fromkeys(item['account_ids']))
            elif 'account_id' in item:
                selected = card_accounts({'account_id': item['account_id']})
                if item['account_id'] is None and len(card_accounts(prior)) > 1:
                    selected = card_accounts(prior)
            else:
                selected = card_accounts(prior)
            if any(account_id not in account_ids for account_id in selected):
                raise ValueError('Choose accounts from your Journal.')
            linked_id = prior.get('lab_trade_id')
            if selected or 'account_ids' in item or 'account_id' in item:
                item = {**item, 'account_ids': selected, 'account_id': selected[0] if len(selected) == 1 else None}
            card = {'symbol':'', 'direction':'', 'strategy':'', 'time':'', 'source':'manual', 'notes':'',
                    'outcome':'not_recorded', 'confirmations':[], 'level':'Not recorded',
                    'timeframe':'Not recorded', 'entry_timeframe':'Not recorded',
                    'risk_amount':None, 'net_pnl':None, 'custom_fields':{},
                    **old.get(item['id'], {}), **item, 'lab_trade_id':linked_id}
            if not linked_id:
                submitted = item.get('custom_fields')
                previous_fields = prior.get('custom_fields') or {}
                if submitted is not None:
                    # Older clients may round-trip unchanged archived values.
                    changes = {key: value for key, value in submitted.items() if previous_fields.get(key) != value}
                    card['custom_fields'] = custom_trade_fields.merge(previous_fields, database, changes)
                else:
                    card['custom_fields'] = previous_fields
            if linked_id:
                # Linked setup/results come from the user's own Lab, never a
                # Journal payload. Personal notes remain independently editable.
                snapshot = trade_snapshot(database, linked_id)
                if not snapshot:
                    snapshot = {key:old[item['id']].get(key, card[key]) for key in
                                ('symbol','direction','strategy','time','source','outcome','confirmations',
                                 'level','timeframe','entry_timeframe','risk_amount','net_pnl','custom_fields')}
                card.update(snapshot)
            elif card['net_pnl'] is not None:
                card['outcome'] = outcome(card['net_pnl'])
            cards.append(card)
        values['trades'] = cards
        # Removing a narrative card never removes its Lab trade or its screenshots.
        values['images'] = [{**image, 'trade_id': image.get('trade_id') if image.get('trade_id') in ids else None} for image in previous['images']]
    return save(database, day, values)


def trade_entry(database, day, record_id):
    return next((t for t in entry(database, day)['trades'] if t['id'] == record_id), None)


def outcome(net):
    return 'not_recorded' if net is None else 'win' if net > 0 else 'loss' if net < 0 else 'breakeven'


def trade_snapshot(database, trade_id):
    from . import journal_preferences
    from core import edge
    trade = database.get_trade(trade_id)
    if trade is None:
        return {}
    clock = trade.entry_time
    if clock.tzinfo is None:
        clock = clock.replace(tzinfo=timezone.utc)
    labels = edge.read_labels(trade.tags)
    return {'symbol':trade.symbol, 'direction':trade.direction, 'strategy':trade.setup_name,
            'source':'backtest' if trade.source in BACKTEST_SOURCES else 'manual',
            'outcome':outcome(trade.net_pnl), 'confirmations':labels['confirmations'],
            'level':labels['level'], 'timeframe':labels['timeframe'], 'entry_timeframe':labels['entry_timeframe'],
            'risk_amount':trade.initial_risk, 'net_pnl':trade.net_pnl,
            'custom_fields':custom_trade_fields.values(trade.tags, trade.custom_metadata),
            'time':clock.astimezone(ZoneInfo(journal_preferences.read(database)['timezone'])).strftime('%H:%M')}


def link_trade(database, day, record_id, trade_id):
    current = entry(database, day)
    card = next((t for t in current['trades'] if t['id'] == record_id), None)
    if card is None:
        raise ValueError('Save this journal trade first.')
    if trade_id is not None and database.get_trade(trade_id) is None:
        raise ValueError('Choose a trade from your own Strategy Lab.')
    if trade_id is not None and card.get('lab_trade_id') != trade_id:
        other_day = _counting_days(_raw_entries(database)).get(trade_id)
        if other_day and other_day != day:
            raise ValueError(f'This Lab trade is already linked on {other_day}. Remove that link before moving it.')
    snapshot = trade_snapshot(database, trade_id) if trade_id is not None else {}
    return save(database, day, {'trades': [{**t, **snapshot, 'lab_trade_id': trade_id} if t['id'] == record_id else t for t in current['trades']]})


def journal_tag(day, record_id):
    return f'lab:journal:{day}:{record_id}'


def linked_record(database, day, record_id):
    # Recover the link if an earlier insert succeeded but the response/link save failed.
    return database.find_trade_id_by_tag(journal_tag(day, record_id))


TRASH_PREFIX = 'primus_deleted_entry:'


def deleted_entries(database):
    return sorted(({'id':row['archive_id'], 'day':row['day'], 'deleted_at':row['deleted_at']} for row in database.settings_with_prefix(TRASH_PREFIX).values()
        if isinstance(row, dict) and row.get('archive_id')), key=lambda row:row['deleted_at'], reverse=True)


def delete_entry(database, day):
    stored = database.get_setting(PREFIX + day, {})
    if not stored:
        return None
    archive_id = uuid4().hex
    database.set_setting(TRASH_PREFIX + archive_id, {**stored, 'archive_id':archive_id, 'deleted_at':datetime.now(timezone.utc).isoformat()})
    database.set_setting(PREFIX + day, {})
    return archive_id


def restore_entry(database, archive_id):
    if not re.fullmatch(r'[a-f0-9]{32}', archive_id):
        raise ValueError('Choose a deleted entry to restore.')
    stored = database.get_setting(TRASH_PREFIX + archive_id, {})
    if not stored:
        raise ValueError('This entry is not in deleted entries.')
    if database.get_setting(PREFIX + stored['day'], {}):
        raise ValueError('An entry already exists for this day. Delete it before restoring this version.')
    restored = {key:value for key,value in stored.items() if key not in ('deleted_at','archive_id')}
    database.set_setting(PREFIX + stored['day'], restored)
    database.set_setting(TRASH_PREFIX + archive_id, {})
    return restored


def references_account(database, account_id):
    for prefix in (PREFIX, TRASH_PREFIX):
        for row in database.settings_with_prefix(prefix).values():
            if isinstance(row, dict) and any(account_id in card_accounts(card) for card in row.get('trades', [])):
                return True
    return False


PRESETS_KEY = 'primus_journal_account_presets'
MAX_AUDIO_UPLOAD = 8 * 1024 * 1024
WHISPER_MODEL = '@cf/openai/whisper'
VALID_SCOPES = ('active', 'funded', 'eval', 'personal', 'passed', 'blown', 'all')


def account_presets(database):
    raw = database.get_setting(PRESETS_KEY, [])
    if not isinstance(raw, list):
        return []
    valid_ids = {account.id for account in database.accounts()}
    cleaned = []
    for item in raw[:12]:
        if not isinstance(item, dict):
            continue
        ids = [aid for aid in item.get('account_ids', []) if isinstance(aid, int) and aid in valid_ids]
        name = str(item.get('name') or '').strip()[:60]
        pid = str(item.get('id') or '').strip()
        if pid and name and ids:
            cleaned.append({'id': pid, 'name': name, 'account_ids': list(dict.fromkeys(ids))})
    return cleaned


def save_account_presets(database, presets):
    valid_ids = {account.id for account in database.accounts()}
    cleaned = []
    for item in (presets or [])[:12]:
        ids = [int(aid) for aid in item.get('account_ids', []) if int(aid) in valid_ids]
        name = str(item.get('name') or '').strip()[:60]
        pid = str(item.get('id') or '').strip()
        if not pid or not name or not ids:
            raise ValueError('Each preset needs a name and at least one existing account.')
        cleaned.append({'id': pid, 'name': name, 'account_ids': list(dict.fromkeys(ids))})
    database.set_setting(PRESETS_KEY, cleaned)
    return cleaned


def entry_summary(row):
    trades = row.get('trades') or []
    snippet = (row.get('lesson') or row.get('notes') or row.get('plan') or '').strip()
    return {
        'day': row['day'],
        'updated_at': row.get('updated_at'),
        'plan_followed': row.get('plan_followed'),
        'traded_today': row.get('traded_today'),
        'no_trade_plan': bool(row.get('no_trade_plan')),
        'mindset': row.get('mindset') or 'Not set',
        'day_result': row.get('day_result'),
        'trade_results': row.get('trade_results') or [],
        'trade_count': len(trades),
        'image_count': len(row.get('images') or []),
        'symbols': list(dict.fromkeys(t['symbol'] for t in trades if t.get('symbol'))),
        'strategies': list(dict.fromkeys(t['strategy'] for t in trades if t.get('strategy'))),
        'preview': snippet if len(snippet) <= 160 else snippet[:157] + '…',
    }


def entries_summary(database, month=None, query='', entry_filter='all'):
    """Compact index of all saved Journal days for fast calendar, search and analytics."""
    return [entry_summary(row) for row in entries(database, month, query.casefold(), entry_filter)]


def _scope_accounts(accounts, scope='active', account_id=None):
    if account_id is not None:
        return [a for a in accounts if a.id == account_id], False
    if scope == 'all':
        return list(accounts), True
    if scope == 'active':
        return [a for a in accounts if (a.status or 'active') == 'active'], True
    if scope == 'funded':
        return [a for a in accounts if (a.status or 'active') == 'active' and a.account_type == 'Funded'], False
    if scope == 'eval':
        return [a for a in accounts if (a.status or 'active') == 'active' and a.account_type == 'Eval'], False
    if scope == 'personal':
        return [a for a in accounts if (a.status or 'active') == 'active' and a.account_type == 'Personal'], False
    if scope == 'passed':
        return [a for a in accounts if a.status == 'passed'], False
    if scope == 'blown':
        return [a for a in accounts if a.status == 'blown'], False
    return [a for a in accounts if (a.status or 'active') == 'active'], True


def _scoped_day_pnl(row, target_ids, include_unassigned, *, require_complete=False):
    results = row.get('trade_results') or []
    recorded = []
    split_estimated = False
    for res in results:
        ids = card_accounts(res)
        matched = [aid for aid in ids if aid in target_ids]
        if not matched and (ids or not include_unassigned):
            continue
        net = res.get('net_pnl')
        if net is None:
            if require_complete:
                return None, split_estimated
            continue
        if len(matched) == len(ids):
            recorded.append(float(net))
        else:
            recorded.append(round(float(net) * len(matched) / len(ids), 2))
            split_estimated = True
    if not recorded:
        return None, split_estimated
    return round(sum(recorded), 2), split_estimated


def equity_and_insights(database, scope='active', account_id=None):
    """Compute active-first equity curve, discipline/mindset stats and prop-firm ROI in Python."""
    if scope not in VALID_SCOPES:
        scope = 'active'
    rows = entries(database)
    accounts, _ = account_drawdowns(database, rows)
    selected_accounts, include_unassigned = _scope_accounts(accounts, scope=scope, account_id=account_id)
    target_ids = {a.id for a in selected_accounts}
    starting = round(sum(float(a.starting_balance or 0.0) for a in selected_accounts), 2)
    capital_by_day = defaultdict(float)
    for account in selected_accounts:
        if account.activated_on:
            capital_by_day[account.activated_on] += float(account.starting_balance or 0.0)
    opening = round(starting - sum(capital_by_day.values()), 2)

    day_points = {}
    split_estimated = False
    plan_stats = {k: {'days': 0, 'pnl_days': 0, 'wins': 0, 'net_pnl': 0.0} for k in ('Yes', 'Partly', 'No')}
    mindset_stats = {k: {'days': 0, 'pnl_days': 0, 'wins': 0, 'net_pnl': 0.0} for k in ('Focused', 'Patient', 'Distracted', 'Frustrated')}
    weekday_stats = {d: {'days': 0, 'net_pnl': 0.0} for d in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri')}
    weekday_names = ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')

    for row in sorted(rows, key=lambda r: r['day']):
        pnl, was_split = _scoped_day_pnl(row, target_ids, include_unassigned)
        if was_split:
            split_estimated = True
        if pnl is not None:
            day_points[row['day']] = pnl
            wd = weekday_names[datetime.strptime(row['day'], '%Y-%m-%d').weekday()]
            if wd in weekday_stats:
                weekday_stats[wd]['days'] += 1
                weekday_stats[wd]['net_pnl'] = round(weekday_stats[wd]['net_pnl'] + pnl, 2)

        pf = row.get('plan_followed')
        if pf in plan_stats:
            plan_stats[pf]['days'] += 1
            if pnl is not None:
                plan_stats[pf]['pnl_days'] += 1
                if pnl > 0:
                    plan_stats[pf]['wins'] += 1
                plan_stats[pf]['net_pnl'] = round(plan_stats[pf]['net_pnl'] + pnl, 2)

        ms = row.get('mindset')
        if ms in mindset_stats:
            mindset_stats[ms]['days'] += 1
            if pnl is not None:
                mindset_stats[ms]['pnl_days'] += 1
                if pnl > 0:
                    mindset_stats[ms]['wins'] += 1
                mindset_stats[ms]['net_pnl'] = round(mindset_stats[ms]['net_pnl'] + pnl, 2)

    balance = opening
    series = []
    monthly_pnl = defaultdict(float)
    for day in sorted(day_points.keys() | capital_by_day.keys()):
        pnl = day_points.get(day)
        if pnl is not None:
            monthly_pnl[day[:7]] = round(monthly_pnl[day[:7]] + pnl, 2)
        capital = round(capital_by_day.get(day, 0.0), 2)
        balance = round(balance + (pnl or 0.0) + capital, 2)
        series.append({'day': day, 'pnl': pnl, 'balance': balance, **({'capital': capital} if capital else {})})

    net = round(sum(day_points.values()), 2)
    return_pct = round((net / starting) * 100, 2) if starting > 0 else None

    fees = round(sum(float(getattr(a, 'fee_paid', 0.0) or 0.0) for a in accounts), 2)
    payouts = round(sum(float(getattr(a, 'payouts_total', 0.0) or 0.0) for a in accounts), 2)

    return {
        'scope': scope,
        'account_id': account_id,
        'starting_balance': starting,
        'opening_balance': opening,
        'current_balance': balance,
        'journal_days': len(rows),
        'net_pnl': net,
        'monthly_pnl': dict(monthly_pnl),
        'return_pct': return_pct,
        'split_estimated': split_estimated,
        'series': series,
        'counts': {
            'active': sum(1 for a in accounts if (a.status or 'active') == 'active'),
            'passed': sum(1 for a in accounts if a.status == 'passed'),
            'blown': sum(1 for a in accounts if a.status == 'blown'),
            'total': len(accounts),
        },
        'insights': {
            'plan': plan_stats,
            'mindset': mindset_stats,
            'weekdays': weekday_stats,
        },
        'prop_ledger': {
            'fees_total': fees,
            'payouts_total': payouts,
            'net_roi': round(payouts - fees, 2),
        },
    }


GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo'
GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
TRADING_WHISPER_PROMPT = (
    'NQ, MNQ, ES, GC, XAUUSD, EURUSD, GBPUSD, QQQ, FVG, MSS, BOS, '
    'London low, NY open, VWAP, liquidity sweep, CPI, FOMC, PCE, NFP, 1R, 2R, breakeven, drawdown.'
)
_AUDIO_MIME_BY_EXT = {
    '.webm': 'audio/webm',
    '.mp4': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
}


def _groq_whisper_key():
    import os
    return os.getenv('GROQ_API_KEY', '').strip() or None


def _whisper_creds():
    import os
    account_id = os.getenv('COACH_CLOUDFLARE_ACCOUNT_ID', '').strip()
    token = os.getenv('COACH_CLOUDFLARE_API_TOKEN', '').strip()
    if not re.fullmatch(r'[a-fA-F0-9]{32}', account_id) or not token:
        return None
    return account_id, token


def voice_transcribe_enabled():
    return bool(_groq_whisper_key() or _whisper_creds())


def _safe_audio_meta(filename: str | None, content_type: str | None) -> tuple[str, str]:
    raw_type = (content_type or '').split(';', 1)[0].strip().lower()
    raw_ext = Path(filename or '').suffix.lower()
    if raw_ext in _AUDIO_MIME_BY_EXT:
        ext = raw_ext
    elif 'mp4' in raw_type or 'm4a' in raw_type or 'aac' in raw_type:
        ext = '.mp4'
    elif 'ogg' in raw_type:
        ext = '.ogg'
    elif 'wav' in raw_type:
        ext = '.wav'
    elif 'mpeg' in raw_type or 'mp3' in raw_type:
        ext = '.mp3'
    else:
        ext = '.webm'
    mime = _AUDIO_MIME_BY_EXT[ext]
    return f'voice-note{ext}', mime


def _transcribe_via_groq(content: bytes, api_key: str, *, filename: str, content_type: str) -> str:
    import os
    import requests

    model = os.getenv('GROQ_WHISPER_MODEL', '').strip() or GROQ_WHISPER_MODEL
    safe_name, safe_mime = _safe_audio_meta(filename, content_type)
    try:
        response = requests.post(
            GROQ_TRANSCRIBE_URL,
            headers={'Authorization': f'Bearer {api_key}'},
            files={'file': (safe_name, content, safe_mime)},
            data={
                'model': model,
                'language': 'en',
                'prompt': TRADING_WHISPER_PROMPT,
                'response_format': 'json',
            },
            timeout=(5, 25),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise RuntimeError('Voice transcription is temporarily unreachable.') from exc
    if not response.ok:
        raise RuntimeError('Voice transcription failed. Try again in a moment.')
    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError('Voice transcription returned an unreadable response.') from exc
    text = (payload.get('text') if isinstance(payload, dict) else '') or ''
    return ' '.join(str(text).split())


def _transcribe_via_cloudflare(content: bytes, account_id: str, token: str) -> str:
    import os
    import requests

    model = os.getenv('COACH_CLOUDFLARE_WHISPER_MODEL', '').strip() or WHISPER_MODEL
    try:
        response = requests.post(
            f'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}',
            headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/octet-stream'},
            data=content,
            timeout=(5, 25),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise RuntimeError('Voice transcription is temporarily unreachable.') from exc
    if not response.ok:
        raise RuntimeError('Voice transcription failed. Try again in a moment.')
    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError('Voice transcription returned an unreadable response.') from exc
    result = payload.get('result', payload) if isinstance(payload, dict) else {}
    text = (result.get('text') if isinstance(result, dict) else '') or ''
    return ' '.join(str(text).split())


def transcribe_audio(content: bytes, *, filename: str = 'voice-note.webm', content_type: str = 'audio/webm') -> str:
    """Transcribe a short voice journal clip via Groq Whisper (fast path) or Cloudflare Workers AI."""
    if not content:
        raise ValueError('No audio was recorded. Try speaking for at least a second.')
    if len(content) > MAX_AUDIO_UPLOAD:
        raise ValueError('Recording is too large. Keep voice clips under 8 MB.')
    groq_key = _groq_whisper_key()
    cf_creds = _whisper_creds()
    if not groq_key and not cf_creds:
        raise RuntimeError('Voice transcription requires Groq or Cloudflare Workers AI credentials.')
    if groq_key:
        try:
            return _transcribe_via_groq(content, groq_key, filename=filename, content_type=content_type)
        except RuntimeError:
            if not cf_creds:
                raise
    account_id, token = cf_creds
    return _transcribe_via_cloudflare(content, account_id, token)


DRAWDOWN_KEY = 'journal_drawdown_rules_v1'


def save_drawdown(database, account_id, rule):
    rules = database.get_setting(DRAWDOWN_KEY, {})
    if rule:
        rules[str(account_id)] = rule
    else:
        rules.pop(str(account_id), None)
    database.set_setting(DRAWDOWN_KEY, rules)


def account_drawdowns(database, rows=None):
    """Derive breaches from the complete Journal, so corrections also undo false flags."""
    from dataclasses import replace
    from decimal import Decimal

    accounts = database.accounts()
    rules = database.get_setting(DRAWDOWN_KEY, {})
    if not rules:
        return accounts, {}
    history = defaultdict(list)
    for row in reversed(entries(database) if rows is None else rows):
        excluded = set(row.get('excluded_trade_ids', []))
        cards = [t for t in row['trades'] if t['id'] not in excluded]
        pairs = zip(cards, row['trade_results'])
        for card, result in sorted(pairs, key=lambda pair: pair[0].get('time') or '99:99'):
            ids = card_accounts(result)
            net = result.get('net_pnl')
            for aid in ids:
                if str(aid) in rules:
                    history[aid].append((row['day'], None if net is None else
                                         Decimal(str(round(float(net) / len(ids), 2))), len(ids) > 1))
    details = {}
    for index, account in enumerate(accounts):
        rule = rules.get(str(account.id))
        if not rule or account.account_type not in ('Eval', 'Funded'):
            continue
        mode = rule['mode']
        amount = Decimal(str(rule['amount']))
        balance = peak = Decimal(str(account.starting_balance))
        floor = balance - amount
        breach = None
        missing = shared = False
        trades = history[account.id]
        for i, (day, net, split) in enumerate(trades):
            if account.activated_on and day < account.activated_on:
                continue
            if account.closed_at and day > account.closed_at:
                continue
            if net is None:
                missing = True
                break
            shared |= split
            balance += net
            if mode == 'daily' and i + 1 < len(trades) and trades[i+1][0] == day:
                continue
            peak = max(peak, balance)
            if mode != 'static':
                floor = peak - amount
            if balance < floor:
                breach = day
                break
        auto = account.status == 'active' and breach is not None
        if auto:
            accounts[index] = replace(account, status='blown', closed_at=breach)
        details[account.id] = {**rule, 'balance': float(balance), 'floor': float(floor),
                               'remaining': float(balance - floor), 'peak': float(peak),
                               'breach': breach, 'auto': auto, 'missing': missing, 'shared': shared}
    return accounts, details
