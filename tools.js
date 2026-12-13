'use strict';
/* What-if, payday split and CSV import. Loaded after logic.js, before app.js.
   These functions run only after app.js has created state and the helpers. */

const WIF_CHART = 120, WIF_LOW = 365;

function balanceChart(current, scenario, from) {
  const W = 340, H = 168, padX = 8, top = 16, bot = 22;
  const all = current.concat(scenario);
  let mn = Math.min(...all), mx = Math.max(...all);
  if (mn === mx) { mn -= 1; mx += 1; }
  const x = i => padX + (current.length <= 1 ? 0 : i / (current.length - 1)) * (W - padX * 2);
  const y = v => top + (1 - (v - mn) / (mx - mn)) * (H - top - bot);
  const path = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const y0 = mn < 0 && mx > 0 ? y(0) : null;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Projected balance, current plan and what-if">${y0 == null ? '' : `<line x1="${padX}" x2="${W - padX}" y1="${y0.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="currentColor" stroke-opacity=".35" stroke-dasharray="3 3"/>`}<path d="${path(current)}" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="1.5"/><path d="${path(scenario)}" fill="none" stroke="#8a6232" stroke-width="2"/><text x="${padX}" y="${H - 4}" fill="currentColor" font-size="10">${fmtDate(from)}</text><text x="${W - padX}" y="${H - 4}" text-anchor="end" fill="currentColor" font-size="10">${fmtDate(from + current.length - 1)}</text><text x="${W - padX}" y="12" text-anchor="end" fill="currentColor" font-size="11">${short(scenario[scenario.length - 1])}</text></svg>`;
}

function viewWhatIf() {
  const ids = curIds(), t0 = todayN();
  const extra = ui.whatIf || [];
  const base = forecast(ids, t0, t0 + WIF_LOW);
  const alt = extra.length ? forecast(ids, t0, t0 + WIF_LOW, extra) : base;
  const lowB = base.lowest(t0, t0 + WIF_LOW), lowA = alt.lowest(t0, t0 + WIF_LOW);
  const curLine = [], altLine = [];
  for (let i = 0; i <= WIF_CHART; i++) { curLine.push(base.balance[i]); altLine.push(alt.balance[i]); }
  const delta = lowA.balance - lowB.balance;
  const cmp = !extra.length ? 'Add a change to compare it with your current plan.'
    : Math.abs(delta) < 0.5 ? 'The lowest balance stays about the same.'
    : delta < 0 ? `The lowest balance drops by ${fmt(-delta)}.`
    : `The lowest balance rises by ${fmt(delta)}.`;
  const draft = ui.wifForm || { type: 'expense', amount: '', cur: disp(), cat: 'debt', freq: 'monthly', date: fd(t0), note: '', acc: ui.acc !== 'all' ? ui.acc : state.accounts[0].id, end: '' };
  const cats = Object.keys(CATS).map(k => `<option value="${k}" ${k === draft.cat ? 'selected' : ''}>${CATS[k].l}</option>`).join('');
  const rows = extra.map(item => `<div class="item"><div class="ei">${CATS[item.cat] ? esc(CATS[item.cat].l.slice(0, 1)) : '—'}</div><div class="grow"><div class="t">${esc(item.note || (CATS[item.cat] && CATS[item.cat].l) || 'Change')}</div><div class="s">${item.type === 'income' ? 'Income' : 'Expense'} · ${item.rec ? FREQ[item.rec.freq] : 'One time'} · ${fmtDate(pd(item.date))}</div></div><div class="amt ${item.type === 'income' ? 'pos' : 'neg'}">${item.type === 'income' ? '+' : '−'}${fmt(item.amount, undefined, item.cur)}</div><button class="iconbtn" data-a="wifdel" data-id="${item.id}" aria-label="Remove">Remove</button></div>`).join('');
  return `<button class="btn sm" data-a="screenback">Back</button>
  <h2 style="margin-top:16px">What-if</h2>
  <p class="small muted">Try a pay cut, a new loan, a big purchase or an extra remittance. This sandbox is not saved and does not change your calendar.</p>
  <div class="glass">
    <div class="row between small"><span>Current plan low</span><b>${fmt(lowB.balance)} · ${fmtDate(lowB.day)}</b></div>
    <div class="row between small" style="margin-top:4px"><span>With this scenario</span><b class="${delta < -0.5 ? 'neg' : delta > 0.5 ? 'pos' : ''}">${fmt(lowA.balance)} · ${fmtDate(lowA.day)}</b></div>
    <div class="small muted" style="margin:6px 0">${cmp} Looking ${WIF_LOW} days ahead. The line shows ${WIF_CHART} days.</div>
    ${balanceChart(curLine, altLine, t0)}
    <div class="legend"><span><i style="background:currentColor;opacity:.45"></i>Current plan</span><span><i style="background:#8a6232"></i>What-if</span></div>
  </div>
  <div class="glass"><h2>Scenario</h2>${rows || '<p class="muted small">No hypothetical changes yet.</p>'}
    ${extra.length ? '<button class="btn sm" data-a="wifclear">Clear scenario</button>' : ''}
  </div>
  <form id="wifForm" class="glass" autocomplete="off">
    <h2>Add a change</h2>
    <div class="chips" style="padding-bottom:4px">
      <button type="button" class="chip" data-a="wifpreset" data-k="loan">New loan</button>
      <button type="button" class="chip" data-a="wifpreset" data-k="cut">Pay cut</button>
      <button type="button" class="chip" data-a="wifpreset" data-k="buy">Big purchase</button>
      <button type="button" class="chip" data-a="wifpreset" data-k="remit">Extra remittance</button>
    </div>
    <div class="small muted">A pay cut is entered as a repeating expense equal to the pay you lose.</div>
    <label class="f">Amount</label>
    <div class="row"><input class="grow" name="amount" inputmode="decimal" placeholder="0.00" value="${esc(draft.amount)}" required style="min-width:0"><select name="cur" style="width:92px" aria-label="Currency">${curOpts(draft.cur || disp())}</select></div>
    <label class="f">Category</label><select name="cat">${cats}</select>
    <label class="f">Account</label><select name="acc">${state.accounts.map(a => `<option value="${a.id}" ${a.id === draft.acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
    <label class="f">Starts</label><input type="date" name="date" value="${draft.date || fd(t0)}" required>
    <label class="f">Repeat</label><select name="freq" id="wifFreq"><option value="none" ${draft.freq === 'none' ? 'selected' : ''}>One time</option>${Object.entries(FREQ).map(([k, v]) => `<option value="${k}" ${draft.freq === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <div id="wifEnd" ${draft.freq && draft.freq !== 'none' ? '' : 'hidden'}><label class="f">Ends on (optional)</label><input type="date" name="end" value="${draft.end || ''}"></div>
    <label class="f">Note</label><input name="note" maxlength="60" value="${esc(draft.note || '')}" placeholder="e.g. New loan payment">
    <button class="btn primary block" style="margin-top:14px" type="submit">Add to scenario</button>
  </form>`;
}

function allocParts(ids) {
  const t0 = todayN(), fc = forecast(ids, t0, t0 + 400), pay = fc.payday(t0);
  const until = pay ? pay - 1 : t0 + 30;
  const days = Math.max(1, (pay || (t0 + 30)) - t0);
  const prorate = Math.min(1, days / 30);
  let bills = 0, remit = 0, saved = 0, invest = 0, remitTo = (state.people && state.people[0]) || 'Family';
  for (const e of eventsIn(t0 + 1, until, ids)) {
    if (e.t.type !== 'expense') continue;
    const v = dAmt(e.t);
    if (e.t.cat === 'remit') { remit += v; if (e.t.remit && e.t.remit.to) remitTo = e.t.remit.to; }
    else if (e.t.cat === 'housing' || e.t.cat === 'bills' || e.t.cat === 'phone' || e.t.cat === 'debt') bills += v;
    else if (e.t.cat === 'savings') saved += v;
    else if (e.t.cat === 'invest') invest += v;
  }
  const goals = state.goals.map(g => ({ id: g.id, name: g.name, suggest: conv(g.monthly || 0, g.cur || disp()) * prorate }));
  const goalNeed = goals.reduce((s, g) => s + g.suggest, 0);
  const cut = Math.min(goalNeed, saved);
  if (goalNeed > 0 && cut > 0) for (const g of goals) g.suggest = Math.max(0, g.suggest - cut * g.suggest / goalNeed);
  const dcaMonthly = ((state.crypto && state.crypto.dca) || []).reduce((s, p) => s + conv(p.amount || 0, 'USD'), 0);
  return { pay, bills, remit, remitTo, goals, dcaNeed: Math.max(0, dcaMonthly * prorate - invest), invest };
}
function buildAlloc(amount, keep) {
  const ids = curIds(), parts = allocParts(ids);
  const needs = [{ key: 'bills', need: parts.bills }, { key: 'remit', need: parts.remit }];
  for (const g of parts.goals) needs.push({ key: 'goal:' + g.id, need: g.suggest });
  needs.push({ key: 'dca', need: parts.dcaNeed });
  const plan = suggestAllocation(amount, needs);
  const by = Object.fromEntries(plan.lines.map(l => [l.key, l]));
  const lines = [
    { key: 'bills', kind: 'bills', label: 'Bills before payday', detail: 'Housing, phone, debt and other bills already on the calendar', amount: by.bills.amount, save: false, locked: true },
    { key: 'remit', kind: 'remit', label: 'Remittance', detail: parts.remit ? `Scheduled ${fmt(parts.remit)} · tick to add another` : 'Nothing scheduled in this stretch', amount: by.remit.amount, save: !parts.remit && by.remit.amount > 0, to: parts.remitTo }
  ];
  for (const g of parts.goals) {
    const key = 'goal:' + g.id;
    lines.push({ key, kind: 'goal', label: g.name, detail: 'Savings goal', amount: by[key].amount, save: by[key].amount > 0, goal: g.id });
  }
  if (!parts.goals.length) lines.push({ key: 'goal:none', kind: 'goal', label: 'Savings', detail: 'No goal yet — this becomes a savings expense', amount: 0, save: false });
  lines.push({ key: 'dca', kind: 'dca', label: 'Crypto DCA', detail: parts.invest ? 'Investing is already on the calendar' : 'Set aside for the monthly buy', amount: by.dca.amount, save: by.dca.amount > 0 && !parts.invest });
  return { amount: round2(amount), date: (keep && keep.date) || fd(parts.pay || todayN()), acc: (keep && keep.acc) || (ui.acc !== 'all' ? ui.acc : state.accounts[0].id), pay: parts.pay, lines };
}
function ensureAlloc() {
  if (ui.allocDraft) return ui.allocDraft;
  const ids = curIds(), t0 = todayN();
  const next = eventsIn(t0 + 1, t0 + 400, ids).find(e => e.t.type === 'income' && e.t.cat === 'salary') || eventsIn(t0 + 1, t0 + 400, ids).find(e => e.t.type === 'income');
  const amount = next ? round2(conv(next.t.amount, txCur(next.t))) : 0;
  ui.allocDraft = buildAlloc(amount);
  return ui.allocDraft;
}
function viewAlloc() {
  const d = ensureAlloc();
  const left = allocationLeft(d.amount, d.lines.map(l => l.amount));
  const lines = d.lines.map((l, i) => `<div class="item" style="align-items:flex-start"><div class="grow"><div class="t">${esc(l.label)}</div><div class="s">${esc(l.detail)}</div>
      <div class="row" style="margin-top:6px"><input data-alloc="line" data-i="${i}" inputmode="decimal" value="${l.amount ? round2(l.amount) : ''}" aria-label="${esc(l.label)} amount" placeholder="0" style="max-width:140px" ${l.locked ? 'readonly' : ''}>
      ${l.locked ? '<span class="small muted">reserved</span>' : `<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-alloc="save" data-i="${i}" ${l.save ? 'checked' : ''}> Add</label>`}</div></div></div>`).join('');
  return `<button class="btn sm" data-a="screenback">Back</button>
  <h2 style="margin-top:16px">Split a payday</h2>
  <p class="small muted">Bills, then family, then savings goals, then crypto. Edit any amount. Ticked lines are saved as planned expenses. Bills already on the calendar are not added again.</p>
  <div class="glass">
    <label class="f">Amount to split (${esc(disp())})</label>
    <input data-alloc="amount" inputmode="decimal" value="${d.amount || ''}" aria-label="Amount to split">
    <div class="small muted" style="margin-top:6px">${d.pay ? `Next payday ${fmtDate(d.pay)} (${rel(d.pay)}).` : 'No payday found — using the next 30 days.'} Goals and DCA are scaled to that stretch.</div>
    <label class="f">Date for new planned items</label><input type="date" data-alloc="date" value="${d.date}">
    <label class="f">Account</label><select data-alloc="acc">${state.accounts.map(a => `<option value="${a.id}" ${a.id === d.acc ? 'selected' : ''}>${esc(a.name)} (${a.cur})</option>`).join('')}</select>
    <div id="allocLeft" class="${left < 0 ? 'neg' : 'pos'}" style="font-family:var(--serif);font-size:28px;margin-top:16px">${left < 0 ? 'Over by ' + fmt(-left) : 'Left to spend ' + fmt(left)}</div>
  </div>
  <div class="glass">${lines}</div>
  <div class="row"><button class="btn grow" data-a="allocagain">Suggest again</button><button class="btn primary grow" data-a="allocsave">Save ticked items</button></div>`;
}
function saveAlloc() {
  const d = ui.allocDraft; if (!d) return;
  if (!d.date) return toast('Pick a date');
  let n = 0;
  for (const line of d.lines) {
    if (line.locked || !line.save || !(line.amount > 0)) continue;
    const amount = round2(line.amount);
    const tx = { id: uid(), skip: [], type: 'expense', amount, cur: disp(), acc: d.acc, date: d.date, rec: null, plan: line.key };
    if (line.kind === 'remit') { tx.cat = 'remit'; tx.note = 'Payday remittance'; tx.remit = { to: line.to || (state.people[0] || 'Family'), method: 'Bank' }; }
    else if (line.kind === 'dca') { tx.cat = 'invest'; tx.note = 'Payday crypto DCA'; }
    else { tx.cat = 'savings'; tx.note = 'Payday → ' + line.label; }
    const prev = state.tx.find(x => x.plan === line.key && x.date === d.date);
    if (prev) Object.assign(prev, tx, { id: prev.id });
    else state.tx.push(tx);
    n++;
  }
  toast(n ? `Saved ${n} planned item${n > 1 ? 's' : ''}` : 'Tick a line to add it');
  if (n) { ui.screen = null; ui.allocDraft = null; changed(); }
}

function colSelect(key, label, value) {
  const c = ui.csv;
  const opts = [`<option value="-1">Not in file</option>`].concat(c.headers.map((h, i) => `<option value="${i}" ${Number(value) === i ? 'selected' : ''}>${esc(h || ('Column ' + (i + 1)))}</option>`));
  return `<label class="f">${label}</label><select data-csv="col" data-k="${key}">${opts.join('')}</select>`;
}
function loadCsvText(text) {
  const parsed = parseCsv(text);
  if (!parsed.rows.length) { toast('That file has no rows'); return; }
  let rows = parsed.rows;
  if (rows.length > 2001) { rows = rows.slice(0, 2001); toast('Using the first 2000 rows'); }
  let header = true, headers = rows[0].slice(), map = guessCsvMap(headers);
  if (map.date < 0 && (parseFlexDate(headers[0], 'DMY') || parseFlexDate(headers[0], 'MDY'))) {
    header = false;
    const width = Math.max(...rows.map(r => r.length));
    headers = Array.from({ length: width }, (_, i) => 'Column ' + (i + 1));
    map = { date: 0, description: width > 1 ? 1 : -1, amount: width > 2 ? 2 : -1, debit: -1, credit: -1, currency: -1 };
  }
  ui.csv = { rows, headers, map, header, order: 'DMY', spendPositive: false, acc: ui.acc !== 'all' ? ui.acc : state.accounts[0].id, use: {} };
  rebuildCsv();
}
function rebuildCsv() {
  const c = ui.csv; if (!c) return;
  const interpreted = interpretCsvRows(c.rows, Object.assign({ header: c.header, spendPositive: c.spendPositive }, c.map), c.order);
  const existing = state.tx.map(t => ({ date: t.date, type: t.type, amount: t.amount }));
  c.preview = markDuplicates(existing, interpreted).map(row => ({
    ...row,
    use: row.errors.length ? false : (c.use[row.index] != null ? c.use[row.index] : !row.duplicate)
  }));
}
function viewCsv() {
  const c = ui.csv;
  if (!c) return `<button class="btn sm" data-a="screenback">‹ Back</button>
    <h2 style="margin-top:10px">Import a bank CSV</h2>
    <p class="small muted">Choose a CSV from your bank. Map the columns, check the preview, then import. Nothing is uploaded — the file stays on this phone. Duplicates match the same date, direction and amount as something already here.</p>
    <button class="btn primary block" data-a="csvpick">Choose CSV file</button>
    <input type="file" id="csvFile" accept=".csv,text/csv,text/plain" hidden>`;
  const ready = c.preview.filter(r => r.use && !r.errors.length);
  const dups = c.preview.filter(r => r.duplicate).length;
  const bad = c.preview.filter(r => r.errors.length).length;
  const shown = c.preview.slice(0, 40);
  const accCur = (accOf(c.acc) || {}).cur || disp();
  const preview = shown.map(row => `<label class="previewrow"><input type="checkbox" data-csv="use" data-i="${row.index}" ${row.use ? 'checked' : ''} ${row.errors.length ? 'disabled' : ''}><div class="grow"><div class="t">${esc(row.description || '(no description)')}</div><div class="s">${row.date ? fmtDay(row.date) : 'Date not read'} · ${row.type}${row.duplicate ? ' · <span class="tag">Possible duplicate</span>' : ''}${row.errors.length ? ' · <span class="tag bad">' + esc(row.errors.join(', ')) + '</span>' : ''}</div></div><b class="${row.type === 'income' ? 'pos' : 'neg'}">${row.amount ? fmt(row.amount, undefined, (row.currency && currencyList().includes(row.currency)) ? row.currency : accCur) : ''}</b></label>`).join('');
  return `<button class="btn sm" data-a="screenback">‹ Back</button>
  <h2 style="margin-top:10px">Import a bank CSV</h2>
  <div class="glass">
    <div class="seg sm"><button type="button" class="${c.order === 'DMY' ? 'on' : ''}" data-a="csvorder" data-o="DMY">Day/month/year</button><button type="button" class="${c.order === 'MDY' ? 'on' : ''}" data-a="csvorder" data-o="MDY">Month/day/year</button></div>
    <button type="button" class="btn sm" style="margin-top:8px" data-a="csvspend">${c.spendPositive ? 'Positive numbers are spending' : 'Negative numbers are spending'}</button>
    ${colSelect('date', 'Date', c.map.date)}
    ${colSelect('description', 'Description', c.map.description)}
    ${colSelect('amount', 'Amount (signed)', c.map.amount)}
    ${colSelect('debit', 'Debit / money out', c.map.debit)}
    ${colSelect('credit', 'Credit / money in', c.map.credit)}
    ${colSelect('currency', 'Currency (optional)', c.map.currency)}
    <label class="f">Import into account</label><select data-csv="acc">${state.accounts.map(a => `<option value="${a.id}" ${a.id === c.acc ? 'selected' : ''}>${esc(a.name)} (${a.cur})</option>`).join('')}</select>
  </div>
  <div class="glass"><h2>Preview</h2>
    <div class="small muted" style="margin-bottom:6px">${c.preview.length} row${c.preview.length === 1 ? '' : 's'} · ${ready.length} selected · ${dups} possible duplicate${dups === 1 ? '' : 's'}${bad ? ' · ' + bad + ' unreadable' : ''}${c.preview.length > shown.length ? ' · showing the first ' + shown.length : ''}</div>
    ${preview || '<p class="muted">Nothing to show.</p>'}
  </div>
  <button class="btn primary block" data-a="csvimport" ${ready.length ? '' : 'disabled'}>Import ${ready.length} item${ready.length === 1 ? '' : 's'}</button>
  <button class="btn block" style="margin-top:8px" data-a="csvclear">Choose a different file</button>
  <input type="file" id="csvFile" accept=".csv,text/csv,text/plain" hidden>`;
}
function importCsvRows() {
  const c = ui.csv; if (!c) return;
  const acc = accOf(c.acc);
  let n = 0;
  for (const row of c.preview) {
    if (!row.use || row.errors.length) continue;
    const cur = row.currency && currencyList().includes(row.currency) ? row.currency : acc.cur;
    state.tx.push({ id: uid(), skip: [], type: row.type, amount: row.amount, cur, cat: row.type === 'income' ? 'inother' : 'other', acc: acc.id, date: row.date, note: (row.description || '').slice(0, 60), rec: null, imported: true });
    n++;
  }
  ui.csv = null; ui.screen = null;
  toast(n ? `Imported ${n}` : 'Nothing imported');
  changed();
}

const WIF_PRESETS = {
  loan: { amount: 200, cat: 'debt', freq: 'monthly', note: 'New loan payment' },
  cut: { amount: 300, cat: 'other', freq: 'monthly', note: 'Pay cut' },
  buy: { amount: 800, cat: 'shop', freq: 'none', note: 'Big purchase' },
  remit: { amount: 200, cat: 'remit', freq: 'monthly', note: 'Extra remittance' }
};
const TOOL_ACTIONS = {
  screen: d => { ui.screenFrom = ui.tab; ui.screen = d.s; if (d.s === 'alloc') ui.allocDraft = null; if (d.s === 'whatif' && !ui.whatIf) ui.whatIf = []; render(); setScroll(0); },
  screenback: () => { ui.screen = null; render(); },
  wifpreset: d => {
    const p = WIF_PRESETS[d.k]; if (!p) return;
    ui.wifForm = Object.assign({ cur: disp(), date: fd(todayN()), acc: ui.acc !== 'all' ? ui.acc : state.accounts[0].id, end: '' }, p);
    render();
  },
  wifdel: d => { ui.whatIf = (ui.whatIf || []).filter(x => x.id !== d.id); render(); },
  wifclear: () => { ui.whatIf = []; render(); },
  allocagain: () => { const prev = ui.allocDraft || { amount: 0 }; ui.allocDraft = buildAlloc(prev.amount, prev); render(); },
  allocsave: saveAlloc,
  csvpick: () => { const el = $('#csvFile'); if (el) el.click(); },
  csvorder: d => { if (!ui.csv) return; ui.csv.order = d.o; rebuildCsv(); render(); },
  csvspend: () => { if (!ui.csv) return; ui.csv.spendPositive = !ui.csv.spendPositive; rebuildCsv(); render(); },
  csvimport: importCsvRows,
  csvclear: () => { ui.csv = null; render(); },
  backuplater: () => { state.meta.backupSnooze = fd(todayN() + 7); save(); toast('Reminder snoozed for 7 days'); render(); }
};
function toolSubmit(f, v) {
  if (f.id !== 'wifForm') return false;
  const amount = num(v.get('amount'));
  if (!(amount > 0)) { toast('Enter an amount above 0'); return true; }
  const freq = v.get('freq') || 'none', date = v.get('date') || fd(todayN()), end = v.get('end') || '';
  if (freq !== 'none' && end && end < date) { toast('End date is before the start'); return true; }
  const cat = v.get('cat');
  const item = { id: uid(), type: (CATS[cat] && CATS[cat].t) || 'expense', amount: round2(amount), cur: v.get('cur') || disp(), cat, acc: v.get('acc'), date, note: (v.get('note') || '').trim(), rec: freq === 'none' ? null : { freq, end }, skip: [] };
  if (cat === 'remit') item.remit = { to: (state.people && state.people[0]) || 'Family', method: 'Bank' };
  (ui.whatIf = ui.whatIf || []).push(item);
  ui.wifForm = null;
  toast('Added to the sandbox');
  render();
  return true;
}
