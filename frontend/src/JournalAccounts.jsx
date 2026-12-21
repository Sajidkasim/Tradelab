import { Drawdown, DrawdownFields, drawdownPayload } from './AccountDrawdown';
import React, { useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, Flame, Plus, RotateCcw, Wallet } from 'lucide-react';
import { api } from './api';
import { Button, Field, Modal, Notice, Segments } from './components';

const blank = {
  name: '',
  starting_balance: '',
  account_type: 'Eval',
  status: 'active',
  firm: '',
  fee_paid: '',
  payouts_total: '',
  closed_at: '',
  activated_on: '',
};
const size = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function fmtSigned(value) {
  const num = Number(value || 0);
  const abs = size.format(Math.abs(num));
  return num > 0 ? `+${abs}` : num < 0 ? `-${abs}` : abs;
}

export default function JournalAccounts({ accounts, setAccounts, standalone = false }) {
  const [statusFilter, setStatusFilter] = useState('active');
  const [draft, setDraft] = useState(null);
  const [fundedDraft, setFundedDraft] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function load(signal) {
    setError('');
    api('/journal-accounts', { signal }).then(setAccounts).catch(err => {
      if (err.name !== 'AbortError') setError(err.message);
    });
  }

  useEffect(() => {
    if (accounts !== null) return;
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [accounts === null]);

  function close() {
    if (busy) return;
    setDraft(null);
    setFundedDraft(null);
    setDeleting(null);
    setError('');
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const {
      id,
      name,
      starting_balance,
      account_type,
      status = 'active',
      firm = '',
      fee_paid = '',
      payouts_total = '',
      closed_at = '',
      activated_on = '',
    } = draft;
    const payload = {
      drawdown: drawdownPayload(draft),
      name: name.trim(),
      starting_balance: Number(starting_balance),
      account_type,
      status,
      firm: firm.trim(),
      fee_paid: fee_paid === '' ? 0 : Number(fee_paid),
      payouts_total: payouts_total === '' ? 0 : Number(payouts_total),
    };
    if (account_type === 'Funded') payload.activated_on = activated_on || null;
    if (closed_at) payload.closed_at = closed_at;
    else if (status === 'active') payload.closed_at = null;
    try {
      const saved = await api(id ? `/journal-accounts/${id}` : '/journal-accounts', {
        method: id ? 'PUT' : 'POST',
        body: payload,
      });
      setAccounts(items => id ? items.map(item => item.id === id ? saved : item) : [...items, saved]);
      setStatusFilter(saved.status || status);
      setDraft(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function editAccount(account) {
    setError('');
    setDraft({
      ...blank,
      ...account,
      status: account.drawdown?.auto ? 'active' : account.status,
      firm: account.firm || '',
      fee_paid: account.fee_paid ? String(account.fee_paid) : '',
      payouts_total: account.payouts_total ? String(account.payouts_total) : '',
      closed_at: account.drawdown?.auto ? '' : account.closed_at || '',
      activated_on: account.activated_on || '',
    });
  }

  function openFundedSetup(account) {
    setError('');
    setFundedDraft({
      evaluation: account,
      name: account.name.slice(0, 113) + ' Funded',
      starting_balance: account.starting_balance,
      firm: account.firm || '',
      activated_on: new Date().toLocaleDateString('sv-SE'),
      fee_paid: '',
    });
  }

  async function saveFunded(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const {evaluation, name, starting_balance, firm, activated_on, fee_paid} = fundedDraft;
    try {
      const result = await api('/journal-accounts/' + evaluation.id + '/funded', {
        method: 'POST',
        body: {
          name: name.trim(), starting_balance: Number(starting_balance), firm: firm.trim(),
          drawdown: drawdownPayload(fundedDraft),
          activated_on, fee_paid: Number(fee_paid || 0),
        },
      });
      setAccounts(items => [
        ...items.map(item => {
          if (item.id === result.evaluation.id) return result.evaluation;
          return item.id === result.funded.id ? result.funded : item;
        }),
        ...(items.some(item => item.id === result.funded.id) ? [] : [result.funded]),
      ]);
      setStatusFilter(result.funded.status);
      setFundedDraft(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function quickStatus(account, nextStatus) {
    setBusy(true);
    setError('');
    try {
      const saved = await api(`/journal-accounts/${account.id}`, {
        method: 'PUT',
        body: {
          name: account.name,
          starting_balance: Number(account.starting_balance),
          account_type: account.account_type,
          status: nextStatus,
          firm: account.firm || '',
          fee_paid: Number(account.fee_paid || 0),
          payouts_total: Number(account.payouts_total || 0),
        },
      });
      setAccounts(items => items.map(item => item.id === account.id ? saved : item));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/journal-accounts/${deleting.id}`, { method: 'DELETE' });
      setAccounts(items => items.filter(item => item.id !== deleting.id));
      setDeleting(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const all = accounts || [];
  const byId = new Map(all.map(account => [account.id, account]));
  const fundedByEvaluation = new Map(all.filter(account => account.funded_from_account_id != null)
    .map(account => [account.funded_from_account_id, account]));
  const activeAccounts = all.filter(a => (a.status || 'active') === 'active');
  const passedAccounts = all.filter(a => a.status === 'passed');
  const blownAccounts = all.filter(a => a.status === 'blown');
  const visibleAccounts = all.filter(account => (account.status || 'active') === statusFilter);
  const activeCapital = activeAccounts.reduce((s, a) => s + Number(a.starting_balance || 0), 0);
  const totalFees = all.reduce((sum, a) => sum + Number(a.fee_paid || 0), 0);
  const totalPayouts = all.reduce((sum, a) => sum + Number(a.payouts_total || 0), 0);
  const netRoi = totalPayouts - totalFees;
  const hasLedger = totalFees > 0 || totalPayouts > 0 || blownAccounts.length > 0 || passedAccounts.length > 0;

  const headerContent = <>
    <span className="pj-accounts-summary-main">
      <span className="pj-acct-icon" aria-hidden="true"><Wallet size={15}/></span>
      <strong>Accounts</strong>
      {accounts && <span className="pj-acct-pill active">{activeAccounts.length} active</span>}
      {passedAccounts.length > 0 && <span className="pj-acct-pill passed">{passedAccounts.length} passed</span>}
      {blownAccounts.length > 0 && <span className="pj-acct-pill blown">{blownAccounts.length} blown</span>}
    </span>
    <span className="pj-accounts-summary-right">
      {accounts && activeCapital > 0 && (
        <span className="pj-acct-capital">{size.format(activeCapital)} capital</span>
      )}
      {accounts && (totalFees > 0 || totalPayouts > 0) && (
        <span className={`pj-acct-roi ${netRoi < 0 ? 'loss' : 'gain'}`}>
          Prop ROI {fmtSigned(netRoi)}
        </span>
      )}
      {!standalone && <ChevronDown size={16} className="pj-acct-chevron" aria-hidden="true"/>}
    </span>
  </>;

  const Wrapper = standalone ? 'section' : 'details';

  return <Wrapper className={`pj-accounts ${standalone ? 'is-standalone' : 'reveal-disclosure'}`.trim()} aria-label={standalone ? 'Trading accounts' : undefined}>
    {standalone ? <header className="pj-accounts-header">{headerContent}</header> : <summary>{headerContent}</summary>}
    <div className="pj-accounts-body">
      {accounts === null && (error
        ? <><Notice error>{error}</Notice><Button onClick={() => load()}>Retry</Button></>
        : <p role="status">Loading accounts…</p>)}
      {accounts && <>
        <div className="pj-accounts-toolbar">
          <Segments
            label="Account status"
            values={[
              {value: 'active', label: `Active (${activeAccounts.length})`},
              {value: 'passed', label: `Passed (${passedAccounts.length})`},
              {value: 'blown', label: `Blown (${blownAccounts.length})`},
            ]}
            value={statusFilter}
            onChange={setStatusFilter}
            sliding="adaptive"
          />
          <Button variant="primary" onClick={() => setDraft({ ...blank })}><Plus size={15}/> Add account</Button>
        </div>

        {statusFilter === 'active' && blownAccounts.some(a => a.drawdown?.auto) &&
          <Button onClick={() => setStatusFilter('blown')}>View automatic breaches ({blownAccounts.filter(a => a.drawdown?.auto).length}) →</Button>}
        {hasLedger && (
          <div className="pj-prop-ledger" aria-label="Prop firm ledger">
            <div><span>Active capital</span><strong>{size.format(activeCapital)}</strong></div>
            <div><span>Eval &amp; activation fees</span><strong>{size.format(totalFees)}</strong></div>
            <div><span>Total payouts</span><strong>{size.format(totalPayouts)}</strong></div>
            <div><span>Net prop ROI</span><strong className={netRoi < 0 ? 'loss' : netRoi > 0 ? 'gain' : ''}>{fmtSigned(netRoi)}</strong></div>
          </div>
        )}

        {error && !draft && !fundedDraft && !deleting && <Notice error>{error}</Notice>}
        {!visibleAccounts.length && <p className="pj-accounts-empty">
          {statusFilter === 'active' ? 'No active accounts yet.' : statusFilter === 'passed' ? 'No passed evaluations yet.' : 'No blown accounts.'}
        </p>}
        <div className="pj-account-list">
          {visibleAccounts.map(account => {
            const st = account.status || 'active';
            const successor = fundedByEvaluation.get(account.id);
            const evaluation = byId.get(account.funded_from_account_id);
            return <div className={`pj-account-row is-${st}`} key={account.id}>
              <div className="pj-account-meta">
                <div className="pj-account-title">
                  <span className={`pj-acct-dot is-${st}`} aria-hidden="true"/>
                  <strong>{account.name}</strong>
                  <a href={"/playbook?tab=review&account=" + account.id} aria-label={"Review " + account.name + " in Playbook"}>Playbook ↗</a>
                  {account.firm && <span className="pj-acct-firm">{account.firm}</span>}
                </div>
                <small>
                  {size.format(account.starting_balance)} · {account.account_type}
                  {Number(account.fee_paid || 0) > 0 && ` · Fee ${size.format(account.fee_paid)}`}
                  {Number(account.payouts_total || 0) > 0 && ` · Payouts ${size.format(account.payouts_total)}`}
                  {account.activated_on && ' · Activated ' + account.activated_on}
                  {evaluation && ' · From ' + evaluation.name}
                  {account.closed_at && ` · ${st === 'passed' ? 'Passed' : 'Blown'} ${account.closed_at}`}
                </small>
                <Drawdown value={account.drawdown}/>
              </div>
              <div className="settings-actions pj-account-actions">
                {successor && <Button disabled={busy} onClick={() => {
                  setStatusFilter(successor.status || 'active');
                  editAccount(successor);
                }}>Open funded account</Button>}
                {!successor && st === 'active' && account.account_type === 'Eval' && (
                  <Button disabled={busy} onClick={() => openFundedSetup(account)} aria-label={'Mark ' + account.name + ' passed'}>
                    <CheckCircle2 size={13}/> Passed
                  </Button>
                )}
                {!successor && st === 'passed' && account.account_type === 'Eval' && (
                  <Button disabled={busy} onClick={() => openFundedSetup(account)}>Set up funded account</Button>
                )}
                {st === 'active' && (
                  <Button disabled={busy} onClick={() => quickStatus(account, 'blown')} aria-label={`Mark ${account.name} blown`}>
                    <Flame size={13}/> Blown
                  </Button>
                )}
                {st !== 'active' && !successor && !account.drawdown?.auto && (
                  <Button disabled={busy} onClick={() => quickStatus(account, 'active')} aria-label={`Reactivate ${account.name}`}>
                    <RotateCcw size={13}/> Reactivate
                  </Button>
                )}
                <Button disabled={busy} onClick={() => editAccount(account)} aria-label={`Edit ${account.name}`}>Edit</Button>
                <Button disabled={busy} onClick={() => setDeleting(account)} aria-label={`Delete ${account.name}`}>Delete</Button>
              </div>
            </div>;
          })}
        </div>
      </>}
    </div>

    {draft && <Modal title={draft.id ? 'Edit account' : 'Add account'} onClose={close} closable={!busy}>
      <form onSubmit={save}>
        <Field label="Account name"><input required maxLength={120} placeholder="e.g. Apex 50K #3" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}/></Field>
        <div className="pj-account-form-grid">
          <Field label="Account size ($)"><input required type="number" min="0.01" step="0.01" placeholder="50000" value={draft.starting_balance} onChange={e => setDraft({ ...draft, starting_balance: e.target.value })}/></Field>
          <Field label="Account type"><select value={draft.account_type} disabled={Boolean(draft.funded_from_account_id || fundedByEvaluation.has(draft.id))} onChange={e => setDraft({ ...draft, account_type: e.target.value })}>
            {['Funded', 'Eval', 'Personal'].map(type => <option key={type}>{type}</option>)}
          </select></Field>
          <DrawdownFields draft={draft} update={setDraft}/>
          <Field label="Prop firm / broker"><input maxLength={60} placeholder="Optional · e.g. Topstep, Apex" value={draft.firm || ''} onChange={e => setDraft({ ...draft, firm: e.target.value })}/></Field>
          <Field label="Status"><select value={draft.status || 'active'} disabled={fundedByEvaluation.has(draft.id)} onChange={e => setDraft({ ...draft, status: e.target.value })}>
            <option value="active">Active</option>
            {(!draft.id || byId.get(draft.id)?.status !== 'active' || draft.account_type !== 'Eval') && <option value="passed">Passed</option>}
            <option value="blown">Blown</option>
          </select></Field>
          <Field label="Fee paid ($)"><input type="number" min="0" step="0.01" placeholder="Optional · e.g. 149" value={draft.fee_paid ?? ''} onChange={e => setDraft({ ...draft, fee_paid: e.target.value })}/></Field>
          <Field label="Payouts withdrawn ($)"><input type="number" min="0" step="0.01" placeholder="Optional · e.g. 2000" value={draft.payouts_total ?? ''} onChange={e => setDraft({ ...draft, payouts_total: e.target.value })}/></Field>
        </div>
        {draft.drawdown?.auto && <p>Journal applies Blown automatically while the breach remains. Correct the trades or drawdown settings to recalculate.</p>}
        {draft.account_type === 'Funded' && <Field label="Activation date">
          <input type="date" value={draft.activated_on || ''} onChange={e => setDraft({ ...draft, activated_on: e.target.value })}/>
        </Field>}
        {(draft.status === 'blown' || draft.status === 'passed') && (
          <Field label={draft.status === 'passed' ? 'Date passed' : 'Date blown'}>
            <input type="date" value={draft.closed_at || ''} onChange={e => setDraft({ ...draft, closed_at: e.target.value })}/>
          </Field>
        )}
        {error && <Notice error>{error}</Notice>}
        <div className="settings-actions"><Button type="submit" variant="primary" busy={busy}>Save account</Button><Button type="button" disabled={busy} onClick={close}>Cancel</Button></div>
      </form>
    </Modal>}
    {fundedDraft && <Modal title="Set up funded account" onClose={close} closable={!busy}>
      <p>Your evaluation, <strong>{fundedDraft.evaluation.name}</strong>, will be linked to this funded account.</p>
      <form onSubmit={saveFunded}>
        <Field label="Funded account name">
          <input required maxLength={120} value={fundedDraft.name} onChange={e => setFundedDraft({ ...fundedDraft, name: e.target.value })}/>
        </Field>
        <div className="pj-account-form-grid">
          <Field label="Starting balance ($)">
            <input required type="number" min="0.01" step="0.01" value={fundedDraft.starting_balance} onChange={e => setFundedDraft({ ...fundedDraft, starting_balance: e.target.value })}/>
          </Field>
          <Field label="Prop firm / broker">
            <input maxLength={60} value={fundedDraft.firm} onChange={e => setFundedDraft({ ...fundedDraft, firm: e.target.value })}/>
          </Field>
          <Field label="Activation date">
            <input required type="date" value={fundedDraft.activated_on} onChange={e => setFundedDraft({ ...fundedDraft, activated_on: e.target.value })}/>
          </Field>
          <DrawdownFields draft={fundedDraft} update={setFundedDraft}/>
          <Field label="Activation fee ($)">
            <input type="number" min="0" max="1000000" step="0.01" placeholder="Optional" value={fundedDraft.fee_paid} onChange={e => setFundedDraft({ ...fundedDraft, fee_paid: e.target.value })}/>
          </Field>
        </div>
        {error && <Notice error>{error}</Notice>}
        <div className="settings-actions">
          <Button type="submit" variant="primary" busy={busy}>Create funded account</Button>
          <Button type="button" disabled={busy} onClick={close}>Cancel</Button>
        </div>
      </form>
    </Modal>}
    {deleting && <Modal title="Delete account?" onClose={close} closable={!busy}>
      <p>Delete {deleting.name}? For accounts with linked trades, mark it as Blown or Passed to keep its history without cluttering your active curve.</p>
      {error && <Notice error>{error}</Notice>}
      <div className="settings-actions"><Button busy={busy} onClick={remove}>Delete account</Button><Button type="button" disabled={busy} onClick={close}>Cancel</Button></div>
    </Modal>}
  </Wrapper>;
}
