"""Member-scoped Journal summaries for Playbook. One card counts once, even when copied."""
from collections import defaultdict
from decimal import Decimal


def account_summary(accounts, start, end):
    prop = [a for a in accounts if a.account_type != 'Personal']
    closed = [a for a in prop if a.account_type == 'Eval' and a.status in ('passed', 'blown')]
    period = [a for a in closed if a.closed_at and start <= a.closed_at[:10] <= end]
    payouts = sum((Decimal(str(a.payouts_total or 0)) for a in prop), Decimal(0))
    fees = sum((Decimal(str(a.fee_paid or 0)) for a in prop), Decimal(0))
    return {
        'prop': len(prop),
        'active': sum(a.status == 'active' for a in accounts),
        'funded': sum(a.account_type == 'Funded' and a.status == 'active' for a in prop),
        'passed': sum(a.status == 'passed' for a in period),
        'failed': sum(a.status == 'blown' for a in period),
        'undated': sum(not a.closed_at for a in closed),
        'lost_funded': sum(a.account_type == 'Funded' and a.status == 'blown' and
                           start <= (a.closed_at or '')[:10] <= end for a in prop),
        'fees': float(fees), 'payouts': float(payouts), 'net': float(payouts - fees),
    }


ACTIONS = {
    'waited_confirmation': ('Early entries', 'Mark the confirmation candle before entry. Record whether it closed before you placed the order.'),
    'stop_placed': ('Missing protective stop', 'Record the invalidation level and check the protective stop before submitting the order.'),
    'risk_respected': ('Risk rule missed', 'Check the remaining daily allowance and position size before the next order.'),
    'exit_followed': ('Exit plan missed', 'Write down the planned exit before entry. Log what changed if you exit early.'),
}


def summarize(records, accounts, account_id, book, start, end, totals, custom):
    selected = [a for a in accounts if account_id is None or a.id == account_id]
    limits = defaultdict(list)
    for item in book.get('risk_limits', []):
        limits[item['account_id']].append((item['day'], item['amount']))
    daily = defaultdict(Decimal)
    recorded = checked = within = 0
    misses = defaultdict(list)
    for t in records:
        if t['net_pnl'] is not None:
            recorded += 1
            daily[t['day']] += Decimal(str(t['net_pnl']))
        ids = [account_id] if account_id is not None else t['account_ids']
        caps = [max((pair for pair in limits[i] if pair[0] <= t['day']), default=('', None))[1] for i in ids]
        # A shared card has one reported risk. Check the tightest limit only if all are known.
        cap = min(caps) if caps and None not in caps else None
        t['cap'] = cap
        t['within_limit'] = None
        if cap is not None and t['risk_amount'] is not None and t['risk_amount'] > 0:
            checked += 1
            t['within_limit'] = t['risk_amount'] <= cap
            within += int(t['within_limit'])
            if not t['within_limit']:
                misses['limit'].append(t)
        for key in ACTIONS:
            if t[key] == 'No':
                misses[key].append(t)
        for key, answer in t['playbook_checks'].items():
            if answer == 'No':
                misses['custom/' + key].append(t)

    actions = {'limit': ('Above planned risk', 'Compare size × stop distance in dollars with the account limit before sending the order.'),
               **ACTIONS, **{'custom/' + c['id']: (c['label'], 'Make this check explicit before the next trade and review it afterwards.')
                             for c in book.get('checks', [])}}
    insights = []
    for key in sorted(misses, key=lambda k: -len(misses[k])):
        title, action = actions[key]
        insights.append({'title': title, 'action': action,
                         'examples': [{'day': t['day'], 'id': t['id'], 'symbol': t['symbol']} for t in misses[key]]})
    curve, net, peak, drawdown = [], Decimal(0), Decimal(0), Decimal(0)
    for day in sorted(daily):
        net += daily[day]
        peak = max(peak, net)
        drawdown = max(drawdown, peak - net)
        curve.append({'day': day, 'net': float(net)})
    checks = [*totals.values(), *custom.values()]
    return {
        'accounts': [{'id': a.id, 'name': a.name, 'type': a.account_type, 'status': a.status,
                      'from': a.funded_from_account_id} for a in accounts],
        'portfolio': account_summary(selected, start, end),
        'performance': {'recorded': recorded, 'net': float(net) if recorded else None,
                        'curve': curve, 'drawdown': float(drawdown) if recorded else None,
                        'within': within, 'checked': checked, 'yes': sum(c['yes'] for c in checks),
                        'answered': sum(c['answered'] for c in checks)},
        'insights': insights,
    }
