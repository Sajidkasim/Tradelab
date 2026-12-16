"""Deterministic practice fills on completed candles. No broker access.

Orders are submitted after the visible bar and first become eligible on the next
bar. Stops win ties. Intrabar entries cannot claim an ambiguous same-bar target.
The browser receives a projection but only displays snapshots at its replay clock.
"""
from copy import deepcopy
import math
from core.models import Instrument
from core.instruments import instrument_map, round_to_tick

INSTRUMENTS = {k:v for k,v in instrument_map().items() if k in ('MNQ','NQ','MES','ES')}

# Practice lot sizes. All three instruments are quoted in USD.
INSTRUMENTS.update({
    'EURUSD': Instrument('EURUSD', 'Euro / US Dollar · 1,000 EUR', 1000, .00001),
    'GBPUSD': Instrument('GBPUSD', 'British Pound / US Dollar · 1,000 GBP', 1000, .00001),
    'XAUUSD': Instrument('XAUUSD', 'Gold / US Dollar · 1 oz', 1, .001),
})

def validate_order(order, reference, spec, *, open_position=False):
    if order.get('side') not in ('buy','sell') or order.get('type') not in ('market','limit','stop'):
        raise ValueError('Choose Buy / Sell and Market / Limit / Stop.')
    qty=order.get('qty')
    if isinstance(qty,bool) or not isinstance(qty,int) or not 1<=qty<=50:
        raise ValueError('Quantity must be a whole number from 1 to 50.')
    instrument=INSTRUMENTS[spec['instrument']]
    for field in ('price','stop','target'):
        value=order.get(field)
        if value is not None and (not isinstance(value,(float,int)) or not math.isfinite(value) or value<=0 or abs(round_to_tick(value,instrument.tick_size)-value)>1e-8):
            raise ValueError(f'{field.title()} must be a positive price in {instrument.tick_size} ticks.')
    price=reference if order['type']=='market' else order.get('price')
    if price is None:raise ValueError('Enter an order price.')
    sign=1 if order['side']=='buy' else -1
    if order['type']=='limit' and (price-reference)*sign>0:
        raise ValueError('A buy limit goes at/below price; a sell limit goes at/above price.')
    if order['type']=='stop' and (price-reference)*sign<0:
        raise ValueError('A buy stop goes at/above price; a sell stop goes at/below price.')
    if not open_position and order.get('stop') is not None and (price-order['stop'])*sign<=0:
        raise ValueError('The stop loss must be on the loss side of entry.')
    if not open_position and order.get('target') is not None and (order['target']-price)*sign<=0:
        raise ValueError('The target must be on the profit side of entry.')
    return {k:order.get(k) for k in ('side','type','qty','price','stop','target')}

def project(bars, spec, commands, *, compact=False, checkpoint=None, offset=0, capture=False):
    if not bars:raise ValueError('This session has no candles.')
    instrument=INSTRUMENTS[spec['instrument']]
    capital=float(spec['capital']);fee=float(spec['commission']);slip=spec['slippage']*instrument.tick_size
    if not math.isfinite(capital) or capital<=0 or not 0<=fee<=100 or not 0<=spec['slippage']<=20:
        raise ValueError('Invalid simulation costs or capital.')
    start=spec['start_cursor']
    if not 0<=start<len(bars):raise ValueError('Invalid session start.')
    balance=capital;position=None;order=None;closing=None
    from .replay_frames import CompactFrames
    frames=CompactFrames(start) if compact else [];trades=[];fills=[];by_cursor={};previous=start
    # The wire cursor is local to a day. Trade and order identities remain
    # monotonic across days, including orders submitted on the last bar.
    if checkpoint is not None:
        balance=checkpoint['balance']
        position,order,closing=deepcopy((checkpoint['position'],checkpoint['order'],checkpoint['closing']))
        trades=list(checkpoint['trades'])
        fills=list(checkpoint['fills'])
    for command in commands:
        at=command['at']
        if at<previous or at>=len(bars):raise ValueError('Replay actions must be in time order.')
        previous=at;by_cursor.setdefault(at,[]).append(command)
    def fill_event(i,kind,**values):fills.append({'cursor':offset+i,'time':bars[i]['time'],'kind':kind,**values})
    def exit_position(i,price,reason,qty=None):
        nonlocal balance,position,closing
        remaining=position['qty']
        qty=remaining if qty is None else qty
        direction=1 if position['side']=='buy' else -1
        price=round_to_tick(price,instrument.tick_size)
        gross=(price-position['entry'])*direction*instrument.multiplier*qty
        balance+=gross-fee*qty
        fill_event(i,'exit',side=position['side'],price=price,qty=qty,reason=reason)
        closing=None
        if qty<remaining:
            position.setdefault('partial_exits',[]).append({
                'price':price,'qty':qty,'cursor':offset+i,'time':bars[i]['time'],
                'net':round(gross-2*fee*qty,2),'reason':reason,
            })
            position['qty']-=qty
            return
        legs=position.get('partial_exits',[])
        total_qty=qty+sum(leg['qty'] for leg in legs)
        if legs:
            gross+=math.fsum((leg['price']-position['entry'])*direction*instrument.multiplier*leg['qty'] for leg in legs)
        average_exit=(price*qty+math.fsum(leg['price']*leg['qty'] for leg in legs))/total_qty if legs else price
        trades.append({**position,'qty':total_qty,'exit':average_exit,'exit_cursor':offset+i,'exit_time':bars[i]['time'],'reason':reason,
                       'gross':round(gross,2),'fees':round(2*fee*total_qty,2),'net':round(gross-2*fee*total_qty,2)})
        position=None

    for i in range(start,len(bars)):
        bar=bars[i];new_intrabar=False
        if closing and closing['price'] is None:
            sign=1 if position['side']=='buy' else -1
            qty=closing['qty']
            exit_position(i,bar['open']-slip*sign,'partial close' if qty<position['qty'] else 'close',qty)
        if order and offset+i>order['submitted']:
            sign=1 if order['side']=='buy' else -1
            price=None
            if order['type']=='market':price=bar['open']+slip*sign
            elif order['type']=='limit':
                if (bar['open']-order['price'])*sign<=0:price=bar['open']
                elif (bar['low']<=order['price'] if sign==1 else bar['high']>=order['price']):price=order['price'];new_intrabar=True
            else:
                if (bar['open']-order['price'])*sign>=0:price=bar['open']+slip*sign
                elif (bar['high']>=order['price'] if sign==1 else bar['low']<=order['price']):price=order['price']+slip*sign;new_intrabar=True
            if price is not None:
                position={k:order[k] for k in ('side','qty','stop','target')}
                position['original_stop']=order.get('stop')
                position.update(entry=round_to_tick(price,instrument.tick_size),entry_cursor=offset+i,entry_time=bar['time'],instrument=spec['instrument'])
                balance-=fee*position['qty'];fill_event(i,'entry',side=position['side'],qty=position['qty'],price=position['entry']);order=None
        if position:
            sign=1 if position['side']=='buy' else -1
            stop=position.get('stop');target=position.get('target')
            stopped=stop is not None and (bar['low']<=stop if sign==1 else bar['high']>=stop)
            targeted=target is not None and (bar['high']>=target if sign==1 else bar['low']<=target)
            if stopped:
                # The candle open preceded an intrabar entry, so it cannot be
                # used as a gap exit for that newly opened position.
                base=stop if new_intrabar else (min(stop,bar['open']) if sign==1 else max(stop,bar['open']))
                price=base-slip*sign
                exit_position(i,round_to_tick(price,instrument.tick_size),'stop')
            elif not new_intrabar:
                level=closing['price'] if closing else None
                if level is not None and (bar['high']>=level if sign==1 else bar['low']<=level):
                    price=max(level,bar['open']) if sign==1 else min(level,bar['open'])
                    exit_position(i,price,'partial target',closing['qty'])
                if targeted:
                    exit_position(i,max(target,bar['open']) if sign==1 else min(target,bar['open']),'target')
        if (i==len(bars)-1 and spec.get('close_at_end',True)) or i in spec.get('legacy_end_cursors',[]):
            if position:exit_position(i,bar['close']-slip*(1 if position['side']=='buy' else -1),'session end')
            if order:fill_event(i,'cancel',reason='Session ended');order=None
        for command in by_cursor.get(i,[]):
            kind=command['kind']
            if kind=='order':
                if position or order or closing:raise ValueError('Close the position or cancel the pending order before entering again.')
                if i==len(bars)-1 and spec.get('close_at_end',True):raise ValueError('The session has ended.')
                if balance<=0:raise ValueError('No practice capital remains.')
                order=validate_order(command['order'],bar['close'],spec);order['submitted']=offset+i
            elif kind=='amend':
                if order:
                    submitted=order['submitted']
                    order=validate_order({**order,**command['order'],'side':order['side'],'type':order['type'],'qty':order['qty']},bar['close'],spec)
                    order['submitted']=submitted
                    continue
                if not position or (closing and closing['price'] is None):raise ValueError('There is no editable open position.')
                proposed=validate_order({**position,**command['order'],'side':position['side'],'type':'market','qty':position['qty']},position['entry'],spec,open_position=True)
                if closing and proposed['target'] is not None:
                    sign=1 if position['side']=='buy' else -1
                    if (proposed['target']-closing['price'])*sign<0:
                        raise ValueError('The final target must be at or beyond the partial target.')
                position['stop']=proposed['stop'];position['target']=proposed['target']
            elif kind=='cancel':
                if order:fill_event(i,'cancel',reason='Cancelled by you')
                order=None
            elif kind=='close':
                if not position or closing:raise ValueError('There is no open position to close.')
                qty=command.get('qty',position['qty'])
                if type(qty) is not int or not 1<=qty<=position['qty']:
                    raise ValueError('Choose a whole quantity within the remaining position.')
                price=command.get('price')
                if price is not None:
                    if qty==position['qty']:
                        raise ValueError('Use the regular take-profit target to close the full position at a price.')
                    if not math.isfinite(price) or price<=0 or abs(round_to_tick(price,instrument.tick_size)-price)>1e-8:
                        raise ValueError(f'Choose a positive target in {instrument.tick_size} ticks.')
                    sign=1 if position['side']=='buy' else -1
                    if (price-bar['close'])*sign<=0:
                        raise ValueError('Set the partial target above the current price for a long or below it for a short.')
                    if position['target'] is not None and (position['target']-price)*sign<0:
                        raise ValueError('The partial target must be at or before the final target.')
                closing={'qty':qty,'price':price}
            elif kind in ('close_at_roll', 'close_at_data_end'):
                if not position:
                    raise ValueError('There is no open position to close.')
                # The server validates the boundary when accepting this action.
                # Its saved exit stays at that candle when more history is appended.
                sign = 1 if position['side'] == 'buy' else -1
                reason = 'contract roll' if kind == 'close_at_roll' else 'end of data'
                exit_position(i, bar['close'] - slip * sign, reason)
            elif kind=='cancel_partial':
                if not closing or closing['price'] is None:
                    raise ValueError('There is no partial target to cancel.')
                closing=None
            else:raise ValueError('Unknown replay action.')
        unrealized=0 if not position else (bar['close']-position['entry'])*(1 if position['side']=='buy' else -1)*instrument.multiplier*position['qty']
        visible_position=deepcopy(position)
        if visible_position:
            visible_position['closing']=bool(closing and closing['price'] is None)
            if closing and closing['price'] is not None:
                visible_position['partial_target']=closing.copy()
        ticket=None
        active=position or order
        if active:
            reference=position['entry'] if position else (order.get('price') or bar['close'])
            direction=1 if active['side']=='buy' else -1
            ticket={'pending':position is None,'reference':reference,'qty':active['qty'],'side':active['side'],
                    'stop_price':active.get('stop') if active.get('stop') is not None else reference,
                    'target_price':active.get('target') if active.get('target') is not None else reference}
            for field in ('stop','target'):
                price=active.get(field)
                ticket[field+'_result']=None if price is None else round((price-reference)*direction*instrument.multiplier*active['qty'],2)
        frames.append({'ticket':ticket,'cursor':i,'balance':round(balance,2),'equity':round(balance+unrealized,2),'unrealized':round(unrealized,2),
                       'position':visible_position,'order':deepcopy(order)})
    result={'frames':frames,'trades':trades,'fills':fills}
    if capture:
        result['checkpoint']={'balance':balance,'position':position,'order':order,'closing':closing,
                              'trades':trades,'fills':fills}
    return result


def ticket_result(reference,price,side,qty,instrument):
    if side not in ('buy','sell') or instrument not in INSTRUMENTS or not 1<=qty<=50 or not all(math.isfinite(v) and v>0 for v in (reference,price)):
        raise ValueError('Invalid ticket preview.')
    return round((price-reference)*(1 if side=='buy' else -1)*INSTRUMENTS[instrument].multiplier*qty,2)
