'use strict';
/* Pure budget math for BalanceLeft. No DOM, no storage.
   Loaded before crypto.js and app.js. Date helpers stay global on purpose. */

const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
function pd(s) { const [y, m, d] = String(s).split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; }
function ymd(n) { const d = new Date(n * DAY); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), w: d.getUTCDay() }; }
function fd(n) { const o = ymd(n); return `${o.y}-${pad(o.m + 1)}-${pad(o.d)}`; }
function dim(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
function dayNum(y, m, d) { return Date.UTC(y, m, d) / DAY; }
function todayN() { const d = new Date(); return dayNum(d.getFullYear(), d.getMonth(), d.getDate()); }
function round2(n) { const x = Number(n); if (!isFinite(x)) return 0; return Math.round((x + Number.EPSILON) * 100) / 100; }

/* ---------- occurrences (same rules as before, plus optional rec.dom) ---------- */
function occurrences(t, from, to) {
  const start = pd(t.date), out = [];
  const end = t.rec && t.rec.end ? Math.min(to, pd(t.rec.end)) : to;
  if (!t.rec) { if (start >= from && start <= to) out.push(start); }
  else {
    const f = t.rec.freq;
    if (f === 'daily' || f === 'weekly' || f === 'biweekly') {
      const step = f === 'daily' ? 1 : f === 'weekly' ? 7 : 14;
      let n = start < from ? start + Math.ceil((from - start) / step) * step : start;
      for (; n <= end; n += step) out.push(n);
    } else {
      const s = ymd(start), stepM = f === 'monthly' ? 1 : 12, sm = s.y * 12 + s.m, fm = ymd(from), fmm = fm.y * 12 + fm.m;
      const dom = t.rec.dom || s.d;
      let k = 0; if (fmm > sm) k = Math.max(0, Math.floor((fmm - sm) / stepM) * stepM - stepM);
      for (; ; k += stepM) {
        const mm = sm + k, y = Math.floor(mm / 12), m = mm % 12, n = dayNum(y, m, Math.min(dom, dim(y, m)));
        if (n > end) break; if (n >= from && n >= start) out.push(n);
      }
    }
  }
  return t.skip && t.skip.length ? out.filter(n => !t.skip.includes(fd(n))) : out;
}

function projectSeries({ accounts, tx, from, to, openingValue, signedValue }) {
  const out = new Array(Math.max(0, to - from + 1)).fill(0);
  for (const a of accounts) {
    const od = pd(a.openingDate);
    let run = openingValue(a);
    const delta = new Map();
    for (const t of tx) {
      if (t.acc !== a.id) continue;
      const signed = signedValue(t);
      for (const n of occurrences(t, od, to)) {
        if (n < from) run += signed;
        else if (n <= to) delta.set(n, (delta.get(n) || 0) + signed);
      }
    }
    for (let d = from; d <= to; d++) { run += delta.get(d) || 0; out[d - from] += run; }
  }
  return out;
}

function nextAfter(days, day) {
  let lo = 0, hi = days.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (days[mid] <= day) lo = mid + 1; else hi = mid; }
  return lo < days.length ? days[lo] : null;
}

/* Cleared balance is the series value on that day.
   Free to spend subtracts housing, bills, phone, debt and remittances
   after that day and before the next payday (salary, else any income).
   No payday in range: the next 30 days of those items. */
function cashForecast(opts) {
  const { accounts, tx, from, to } = opts;
  const balance = projectSeries(opts);
  const len = balance.length;
  const res = new Array(len).fill(0);
  const salaries = [], incomes = [];
  const ids = new Set(accounts.map(a => a.id));
  for (const t of tx) {
    if (!ids.has(t.acc)) continue;
    const rv = opts.reservedValue(t) || 0;
    if (rv) for (const n of occurrences(t, from, to)) if (n >= from && n <= to) res[n - from] += rv;
    if (opts.isSalary(t)) for (const n of occurrences(t, from, to)) salaries.push(n);
    else if (opts.isIncome(t)) for (const n of occurrences(t, from, to)) incomes.push(n);
  }
  salaries.sort((a, b) => a - b);
  incomes.sort((a, b) => a - b);
  const prefix = new Array(len + 1).fill(0);
  for (let i = 0; i < len; i++) prefix[i + 1] = prefix[i] + res[i];
  const payday = day => nextAfter(salaries, day) ?? nextAfter(incomes, day);
  function sumReserved(lo, hi) {
    if (hi < lo) return 0;
    const L = Math.max(lo, from), R = Math.min(hi, to);
    if (R < L) return 0;
    return prefix[R - from + 1] - prefix[L - from];
  }
  const free = day => {
    const p = payday(day);
    const sub = p == null ? sumReserved(day + 1, day + 30) : sumReserved(day + 1, p - 1);
    return balance[day - from] - sub;
  };
  const lowest = (start, end) => {
    let best = null;
    const a = Math.max(start, from), b = Math.min(end, to);
    for (let d = a; d <= b; d++) {
      const bal = balance[d - from];
      if (!best || bal < best.balance) best = { day: d, balance: bal };
    }
    return best;
  };
  return { balance, free, payday, lowest };
}

function suggestAllocation(amount, needs) {
  let cents = Math.round(Math.max(0, Number(amount) || 0) * 100);
  const lines = (needs || []).map(n => {
    const need = Math.max(0, Math.round((Number(n.need) || 0) * 100));
    const give = Math.min(need, Math.max(cents, 0));
    cents -= give;
    return { key: n.key, need: need / 100, amount: give / 100, short: (need - give) / 100 };
  });
  return { lines, left: Math.max(cents, 0) / 100 };
}
function allocationLeft(amount, lines) {
  const used = (lines || []).reduce((s, n) => s + (Number(n) || 0), 0);
  return round2((Number(amount) || 0) - used);
}

/* ---------- repeating edits: never rewrite a day before today ---------- */
function clampFrom(scope, occ, fromDate, today) {
  if (scope === 'one') {
    if (!(occ >= today)) return { error: 'Past days stay in your history' };
    return { from: occ };
  }
  if (scope === 'future') {
    if (!isFinite(occ)) return { error: 'Pick a date' };
    return { from: Math.max(occ, today) };
  }
  if (scope === 'from') {
    const n = pd(fromDate);
    if (!fromDate || !isFinite(n)) return { error: 'Pick a date' };
    if (n < today) return { error: 'Past days stay in your history' };
    return { from: n };
  }
  return { error: 'Choose how far this change goes' };
}
function copyFields(t, patch) {
  const o = { type: t.type, amount: t.amount, cat: t.cat, acc: t.acc, note: t.note || '' };
  if (t.cur) o.cur = t.cur;
  if (t.fee) o.fee = t.fee;
  if (t.remit) o.remit = { ...t.remit };
  if (patch) for (const k of ['type', 'amount', 'cat', 'acc', 'note', 'cur', 'fee', 'remit']) if (patch[k] !== undefined) o[k] = k === 'remit' && patch[k] ? { ...patch[k] } : patch[k];
  if (!o.remit) delete o.remit;
  if (!o.fee) delete o.fee;
  return o;
}
function recFor(t, patch, dom, prevEnd, from) {
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'rec') && !patch.rec) return null;
  if (patch && patch.rec) return { freq: patch.rec.freq, end: patch.rec.end || '', dom: patch.rec.dom || dom };
  if (prevEnd && pd(prevEnd) < from) return null;
  return { freq: t.rec.freq, end: prevEnd || '', dom };
}
function applyRecurEdit(tx, op) {
  const t = tx.find(x => x.id === op.id);
  if (!t) return { error: 'Item not found', tx };
  if (!t.rec) { Object.assign(t, op.patch || {}); return { tx, createdId: t.id }; }
  const c = clampFrom(op.scope, op.occ, op.fromDate, op.today);
  if (c.error) return { error: c.error, tx };
  const from = c.from, start = pd(t.date), dom = t.rec.dom || ymd(start).d, prevEnd = t.rec.end || '';
  if (op.scope === 'one') {
    const ds = fd(from);
    t.skip = (t.skip || []).slice();
    if (!t.skip.includes(ds)) t.skip.push(ds);
    const created = { ...copyFields(t, op.patch), id: op.uid(), date: ds, rec: null, skip: [], exceptionOf: t.id };
    tx.push(created);
    return { tx, createdId: created.id };
  }
  if (prevEnd && pd(prevEnd) < from) return { error: 'This repeat already ended', tx };
  if (from <= start) {
    const fields = copyFields(t, op.patch);
    Object.assign(t, fields);
    const rec = recFor(t, op.patch, dom, prevEnd, from);
    t.rec = rec;
    if (!rec) t.skip = [];
    delete t.demo;
    return { tx, createdId: t.id };
  }
  const ds = fd(from);
  t.rec = { ...t.rec, end: fd(from - 1) };
  const skips = t.skip || [];
  t.skip = skips.filter(d => d < ds);
  const rec = recFor(t, op.patch, dom, prevEnd, from);
  const created = { ...copyFields(t, op.patch), id: op.uid(), date: ds, rec, skip: skips.filter(d => d >= ds) };
  /* copyFields read t after rec.end changed; amount on t is still the original. */
  tx.push(created);
  return { tx, createdId: created.id };
}
function applyRecurDelete(tx, op) {
  const idx = tx.findIndex(x => x.id === op.id);
  if (idx < 0) return { error: 'Item not found', tx };
  const t = tx[idx];
  if (!t.rec) { tx.splice(idx, 1); return { tx }; }
  const c = clampFrom(op.scope, op.occ, op.fromDate, op.today);
  if (c.error) return { error: c.error, tx };
  const from = c.from, start = pd(t.date);
  if (op.scope === 'one') {
    const ds = fd(from);
    t.skip = (t.skip || []).slice();
    if (!t.skip.includes(ds)) t.skip.push(ds);
    return { tx };
  }
  if (from <= start) { tx.splice(idx, 1); return { tx }; }
  const prevEnd = t.rec.end || '';
  if (prevEnd && pd(prevEnd) < from) return { tx };
  t.rec = { ...t.rec, end: fd(from - 1) };
  const ds = fd(from);
  if (t.skip) t.skip = t.skip.filter(d => d < ds);
  return { tx };
}

/* ---------- CSV ---------- */
const MONTH_IDX = {};
['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].forEach((name, i) => {
  MONTH_IDX[name] = i + 1; MONTH_IDX[name.slice(0, 3)] = i + 1;
});
function ymdOk(y, m, d) {
  if (!y || m < 1 || m > 12 || d < 1 || d > dim(y, m - 1)) return null;
  return y + '-' + pad(m) + '-' + pad(d);
}
function parseFlexDate(raw, order) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let m;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) return ymdOk(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s))) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    let day, month;
    if (a > 12 && b > 12) return null;
    if (a > 12) { day = a; month = b; }
    else if (b > 12) { day = b; month = a; }
    else if (order === 'MDY') { month = a; day = b; }
    else { day = a; month = b; }
    return ymdOk(y, month, day);
  }
  if ((m = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{2,4})$/.exec(s))) {
    let y = +m[3]; if (y < 100) y += 2000;
    const month = MONTH_IDX[m[2].toLowerCase()];
    return month ? ymdOk(y, month, +m[1]) : null;
  }
  if ((m = /^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(s))) {
    let y = +m[3]; if (y < 100) y += 2000;
    const month = MONTH_IDX[m[1].toLowerCase()];
    return month ? ymdOk(y, month, +m[2]) : null;
  }
  return null;
}
function parseMoney(s) {
  if (s == null) return NaN;
  let t = String(s).trim();
  if (!t) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1).trim(); }
  if (/[-−]$/.test(t)) { neg = true; t = t.slice(0, -1).trim(); }
  if (/^[-−]/.test(t)) { neg = true; t = t.slice(1).trim(); }
  t = t.replace(/[^\d.,]/g, '');
  if (!t) return NaN;
  const lastComma = t.lastIndexOf(','), lastDot = t.lastIndexOf('.');
  if (lastComma >= 0 && lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = parseFloat(t);
  if (!isFinite(n)) return NaN;
  return neg ? -Math.abs(n) : n;
}
function detectDelimiter(line) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (!q && counts[c] != null) counts[c]++;
  }
  let best = ',', n = 0;
  for (const k of Object.keys(counts)) if (counts[k] > n) { best = k; n = counts[k]; }
  return best;
}
function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!src.trim()) return { delimiter: ',', rows: [] };
  const delimiter = detectDelimiter(src.split('\n')[0]);
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return { delimiter, rows: rows.filter(r => r.some(c => String(c).trim() !== '')) };
}
function bestCol(headers, aliases) {
  const norm = headers.map(h => String(h || '').trim().toLowerCase());
  let best = -1, score = 0;
  for (let i = 0; i < norm.length; i++) {
    for (const a of aliases) {
      const s = norm[i] === a ? 3 : norm[i].includes(a) ? 1 : 0;
      if (s > score) { score = s; best = i; }
    }
  }
  return best;
}
function guessCsvMap(headers) {
  return {
    date: bestCol(headers, ['transaction date', 'posted date', 'posting date', 'value date', 'date', 'posted']),
    description: bestCol(headers, ['description', 'narrative', 'details', 'memo', 'payee', 'particulars']),
    amount: bestCol(headers, ['amount', 'value', 'sum']),
    debit: bestCol(headers, ['debit', 'withdrawal', 'money out', 'outflow']),
    credit: bestCol(headers, ['credit', 'deposit', 'money in', 'inflow']),
    currency: bestCol(headers, ['currency', 'ccy'])
  };
}
function interpretCsvRows(rows, map, order) {
  const start = map.header === false ? 0 : 1;
  const out = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i] || [];
    const date = map.date >= 0 ? parseFlexDate(r[map.date], order) : null;
    const description = map.description >= 0 ? String(r[map.description] || '').trim() : '';
    const currency = map.currency >= 0 ? String(r[map.currency] || '').trim().toUpperCase() : '';
    const debit = map.debit >= 0 ? parseMoney(r[map.debit]) : NaN;
    const credit = map.credit >= 0 ? parseMoney(r[map.credit]) : NaN;
    const rawAmt = map.amount >= 0 ? parseMoney(r[map.amount]) : NaN;
    let amount = NaN, type = 'expense';
    const debitOn = isFinite(debit) && debit !== 0;
    const creditOn = isFinite(credit) && credit !== 0;
    if (debitOn && !creditOn) { amount = Math.abs(debit); type = 'expense'; }
    else if (creditOn && !debitOn) { amount = Math.abs(credit); type = 'income'; }
    else if (isFinite(rawAmt) && rawAmt !== 0) {
      amount = Math.abs(rawAmt);
      type = map.spendPositive ? (rawAmt < 0 ? 'income' : 'expense') : (rawAmt < 0 ? 'expense' : 'income');
    }
    const errors = [];
    if (!date) errors.push('date');
    if (!(amount > 0)) errors.push('amount');
    out.push({ index: i, date, description, amount: amount > 0 ? round2(amount) : 0, type, currency, errors });
  }
  return out;
}
function markDuplicates(existing, rows) {
  const seen = new Set((existing || []).map(t => t.date + '|' + t.type + '|' + round2(t.amount).toFixed(2)));
  return rows.map(row => {
    if (row.errors && row.errors.length) return { ...row, duplicate: false };
    const k = row.date + '|' + row.type + '|' + round2(row.amount).toFixed(2);
    const duplicate = seen.has(k);
    seen.add(k);
    return { ...row, duplicate };
  });
}

/* ---------- backup ---------- */
function validateBackup(j) {
  const errors = [];
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, errors: ['File is not a backup object'], summary: { accounts: 0, tx: 0, goals: 0, ious: 0 } };
  const d = j.data && typeof j.data === 'object' ? j.data : j;
  if (!Array.isArray(d.accounts) || !d.accounts.length) errors.push('Backup needs at least one account');
  else d.accounts.forEach((a, i) => {
    if (!a || typeof a !== 'object') errors.push('Account ' + (i + 1) + ' is invalid');
    else {
      if (!a.id) errors.push('Account ' + (i + 1) + ' has no id');
      if (!a.name) errors.push('Account ' + (i + 1) + ' has no name');
    }
  });
  if (!Array.isArray(d.tx)) errors.push('Backup has no transaction list');
  else d.tx.forEach((t, i) => {
    if (!t || typeof t !== 'object') { errors.push('Item ' + (i + 1) + ' is invalid'); return; }
    if (t.type !== 'income' && t.type !== 'expense') errors.push('Item ' + (i + 1) + ' has a bad type');
    if (!(Number(t.amount) > 0)) errors.push('Item ' + (i + 1) + ' has a bad amount');
    if (typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) errors.push('Item ' + (i + 1) + ' has a bad date');
    if (!t.acc) errors.push('Item ' + (i + 1) + ' has no account');
  });
  if (d.goals != null && !Array.isArray(d.goals)) errors.push('Goals must be a list');
  if (d.ious != null && !Array.isArray(d.ious)) errors.push('Borrow records must be a list');
  if (d.people != null && !Array.isArray(d.people)) errors.push('People must be a list');
  return { ok: !errors.length, errors, data: d, summary: { accounts: (d.accounts || []).length, tx: (d.tx || []).length, goals: (d.goals || []).length, ious: (d.ious || []).length } };
}
function mergeById(dst, src) {
  const ids = new Set(dst.map(x => x && x.id));
  let added = 0, skipped = 0;
  for (const item of src || []) {
    if (!item || item.id == null || item.id === '') { skipped++; continue; }
    if (ids.has(item.id)) { skipped++; continue; }
    dst.push(JSON.parse(JSON.stringify(item)));
    ids.add(item.id);
    added++;
  }
  return { added, skipped };
}
function mergeBackup(current, incoming) {
  const next = JSON.parse(JSON.stringify(current));
  const inc = incoming || {};
  next.accounts = next.accounts || [];
  next.tx = next.tx || [];
  next.goals = next.goals || [];
  next.ious = next.ious || [];
  const accounts = mergeById(next.accounts, inc.accounts);
  const tx = mergeById(next.tx, inc.tx);
  const goals = mergeById(next.goals, inc.goals || []);
  const ious = mergeById(next.ious, inc.ious || []);
  const people = new Set(next.people || []);
  let peopleAdded = 0;
  for (const p of inc.people || []) if (p && !people.has(p)) { people.add(p); peopleAdded++; }
  next.people = [...people];
  next.settings = next.settings || {};
  if (inc.settings && inc.settings.rates) {
    next.settings.rates = Object.assign({}, inc.settings.rates, next.settings.rates || {});
    next.settings.ratesCustom = next.settings.ratesCustom || {};
  }
  next.crypto = next.crypto || { coins: [], trades: [], dca: [], target: {}, manual: {}, snaps: [] };
  const c = next.crypto, ic = inc.crypto || {};
  c.coins = c.coins || []; c.trades = c.trades || []; c.dca = c.dca || []; c.snaps = c.snaps || [];
  c.manual = c.manual || {}; c.target = c.target || {};
  const haveSym = new Set(c.coins.map(x => x.sym));
  let coins = 0;
  for (const coin of ic.coins || []) if (coin && coin.sym && !haveSym.has(coin.sym)) { c.coins.push(coin); haveSym.add(coin.sym); coins++; }
  const trades = mergeById(c.trades, ic.trades || []);
  const dca = mergeById(c.dca, ic.dca || []);
  for (const [k, v] of Object.entries(ic.manual || {})) if (c.manual[k] == null && v > 0) c.manual[k] = v;
  for (const [k, v] of Object.entries(ic.target || {})) if (c.target[k] == null && v > 0) c.target[k] = v;
  const snapDays = new Set(c.snaps.map(s => s.d));
  for (const s of ic.snaps || []) if (s && s.d && !snapDays.has(s.d)) { c.snaps.push(s); snapDays.add(s.d); }
  return { state: next, added: { accounts: accounts.added, tx: tx.added, goals: goals.added, ious: ious.added, people: peopleAdded, coins, trades: trades.added, dca: dca.added }, skipped: { accounts: accounts.skipped, tx: tx.skipped } };
}
function backupIsDue(meta, today, now) {
  meta = meta || {};
  if (meta.backupSnooze) {
    const s = pd(meta.backupSnooze);
    if (isFinite(s) && today < s) return false;
  }
  if (meta.lastBackup) {
    const l = pd(meta.lastBackup);
    return !isFinite(l) || today - l >= 30;
  }
  if (!meta.created) return false;
  return now - meta.created >= 30 * DAY;
}

/* ---------- currency ---------- */
/* Rates are units of that currency for 1 USD (USD is always 1). */
function currencyCodes(extra) {
  const out = ['USD', 'SGD', 'AED', 'MYR', 'MMK'];
  for (const raw of extra || []) {
    const code = String(raw || '').trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code) && out.indexOf(code) < 0) out.push(code);
  }
  return out;
}
function convertAmount(amount, from, to, rates) {
  const n = Number(amount);
  if (!isFinite(n)) return 0;
  const src = String(from || to || 'USD').trim().toUpperCase();
  const dst = String(to || src).trim().toUpperCase();
  if (src === dst) return round2(n);
  const rf = Number(rates && rates[src]);
  const rt = Number(rates && rates[dst]);
  if (!(rf > 0) || !(rt > 0)) return null;
  return round2(n / rf * rt);
}
function parseOpenEr(payload) {
  if (!payload || payload.result !== 'success' || !payload.rates || typeof payload.rates !== 'object') {
    return { ok: false, error: 'Rates response was not usable' };
  }
  const rates = {};
  for (const [raw, v] of Object.entries(payload.rates)) {
    const code = String(raw).toUpperCase();
    const n = Number(v);
    if (/^[A-Z]{3}$/.test(code) && n > 0) rates[code] = n;
  }
  if (!(rates.USD > 0)) rates.USD = 1;
  let asOf = null;
  const unix = Number(payload.time_last_update_unix);
  if (unix > 0) asOf = fd(Math.floor(unix / 86400));
  return { ok: true, rates, asOf, base: payload.base_code || 'USD' };
}
function mergeLiveRates(current, incoming, custom) {
  const next = Object.assign({ USD: 1 }, current || {});
  const keep = custom || {};
  for (const [raw, v] of Object.entries(incoming || {})) {
    const code = String(raw).toUpperCase();
    const n = Number(v);
    if (!/^[A-Z]{3}$/.test(code) || !(n > 0) || code === 'USD') continue;
    if (keep[code]) continue;
    next[code] = n;
  }
  next.USD = 1;
  return next;
}

/* ---------- payday pace ---------- */
/* Repeating items are already on the calendar, so the pace is only
   one-off spending over the recent window. */
function spendingPace(tx, opts) {
  opts = opts || {};
  const today = opts.today;
  const days = Math.max(1, opts.days || 14);
  const start = today - days + 1;
  const ids = opts.accountIds ? new Set(opts.accountIds) : null;
  const amountOf = opts.amountOf || (t => (+t.amount || 0) + (+t.fee || 0));
  let spent = 0;
  for (const t of tx || []) {
    if (!t || t.type !== 'expense' || t.rec) continue;
    if (ids && !ids.has(t.acc)) continue;
    for (const n of occurrences(t, start, today)) {
      if (n >= start && n <= today) spent += amountOf(t);
    }
  }
  return { spent: round2(spent), days, perDay: spent / days };
}
function projectPace(opts) {
  const balance = opts.balance || [];
  const from = opts.from;
  const today = opts.today;
  const payday = opts.payday;
  if (payday == null || !(payday > today)) return { ok: false, reason: 'no-payday', alert: false, runsOut: null };
  if (today < from || payday - from >= balance.length) return { ok: false, reason: 'range', alert: false, runsOut: null };
  const pace = Math.max(0, Number(opts.pacePerDay) || 0);
  const line = Math.max(Number(opts.buffer) || 0, 0);
  let runsOut = null;
  for (let d = today + 1; d <= payday; d++) {
    const projected = balance[d - from] - pace * (d - today);
    if (runsOut == null && projected < line - 1e-9) {
      runsOut = { day: d, balance: round2(projected), shortfall: round2(line - projected), daysBefore: payday - d };
    }
  }
  return {
    ok: true,
    payday,
    pacePerDay: pace,
    line,
    atPayday: round2(balance[payday - from] - pace * (payday - today)),
    runsOut,
    alert: !!runsOut
  };
}
function paceAlertCopy(result, formatMoney) {
  if (!result || !result.runsOut) return '';
  const money = formatMoney(result.runsOut.shortfall);
  const n = result.runsOut.daysBefore;
  const when = n === 0 ? 'on payday' : (n === 1 ? '1 day before payday' : n + ' days before payday');
  return "At this pace you'll be " + money + ' short ' + when;
}

/* ---------- local repair and snapshots ---------- */
function repairBudget(raw) {
  const issues = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, repaired: false, issues: ['not an object'], state: null };
  let st;
  try { st = JSON.parse(JSON.stringify(raw)); }
  catch (e) { return { ok: false, repaired: false, issues: ['not serializable'], state: null }; }
  if (!st.meta || typeof st.meta !== 'object' || Array.isArray(st.meta)) { st.meta = { demo: false, created: Date.now() }; issues.push('meta'); }
  if (!st.settings || typeof st.settings !== 'object' || Array.isArray(st.settings)) { st.settings = {}; issues.push('settings'); }
  if (!Array.isArray(st.accounts)) { st.accounts = []; issues.push('accounts'); }
  const accounts = st.accounts.filter(a => a && typeof a === 'object' && a.id && a.name);
  if (accounts.length !== st.accounts.length) issues.push('accounts dropped');
  st.accounts = accounts;
  if (!st.accounts.length) return { ok: false, repaired: false, issues: issues.concat(['no accounts']), state: null };
  const ids = new Set(st.accounts.map(a => a.id));
  if (!Array.isArray(st.tx)) { st.tx = []; issues.push('tx'); }
  const tx = st.tx.filter(t => t && typeof t === 'object' && (t.type === 'income' || t.type === 'expense') && Number(t.amount) > 0 && typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && ids.has(t.acc));
  if (tx.length !== st.tx.length) issues.push('tx dropped');
  st.tx = tx;
  if (!Array.isArray(st.goals)) { st.goals = []; issues.push('goals'); }
  else {
    const goals = st.goals.filter(g => g && g.id && g.name && Number(g.target) > 0);
    if (goals.length !== st.goals.length) issues.push('goals dropped');
    st.goals = goals;
  }
  if (!Array.isArray(st.ious)) { st.ious = []; issues.push('ious'); }
  else {
    const ious = st.ious.filter(i => i && i.id && i.who && (i.dir === 'owed' || i.dir === 'owe') && Number(i.amount) > 0);
    if (ious.length !== st.ious.length) issues.push('ious dropped');
    st.ious = ious;
  }
  if (!Array.isArray(st.people)) { st.people = []; issues.push('people'); }
  else st.people = st.people.filter(p => typeof p === 'string' && p.trim());
  if (!st.crypto || typeof st.crypto !== 'object' || Array.isArray(st.crypto)) {
    st.crypto = { coins: [], trades: [], dca: [], target: {}, manual: {}, snaps: [] };
    issues.push('crypto');
  }
  return { ok: true, repaired: issues.length > 0, issues, state: st };
}
function pushSnapshot(list, entry, limit) {
  const cap = limit || 3;
  const prev = Array.isArray(list) ? list.slice() : [];
  if (!entry || entry.data == null) return prev.slice(-cap);
  let stamp;
  try { stamp = JSON.stringify(entry.data); }
  catch (e) { return prev.slice(-cap); }
  if (prev.length && JSON.stringify(prev[prev.length - 1].data) === stamp) return prev.slice(-cap);
  prev.push({ at: entry.at, data: JSON.parse(stamp) });
  return prev.slice(-cap);
}
function restoreSnapshot(list) {
  const rows = Array.isArray(list) ? list : [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const repaired = repairBudget(rows[i] && rows[i].data);
    if (repaired.ok) return { snapshot: rows[i], state: repaired.state, issues: repaired.issues };
  }
  return null;
}

/* ---------- cloud sync decision (no network) ---------- */
function planSync(s) {
  s = s || {};
  if (!s.remoteExists) return { action: 'upload' };
  const localDirty = (s.localRev || 0) > (s.syncedRev || 0);
  const remoteNewer = (s.remoteUpdatedAt || 0) > (s.syncedAt || 0);
  if (localDirty && remoteNewer) return { action: 'conflict' };
  if (remoteNewer) return { action: 'download' };
  if (localDirty) return { action: 'upload' };
  return { action: 'noop' };
}
