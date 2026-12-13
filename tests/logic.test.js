'use strict';
/* Pure-logic tests for BalanceLeft. No browser, no network. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const context = vm.createContext({ console });
let passed = 0;

function load(file, names) {
  const code = fs.readFileSync(path.join(root, file), 'utf8')
    + `\n;globalThis.__ex = Object.assign(globalThis.__ex || {}, { ${names.join(', ')} });`;
  vm.runInContext(code, context, { filename: file });
  return context.__ex;
}

load('config.js', ['APP', 'appSlug', 'appCacheName', 'appManifest', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'syncConfigured', 'APP_CACHE_VERSION']);
load('logic.js', [
  'pd', 'fd', 'ymd', 'occurrences', 'projectSeries', 'cashForecast',
  'suggestAllocation', 'allocationLeft', 'applyRecurEdit', 'applyRecurDelete',
  'parseCsv', 'guessCsvMap', 'parseFlexDate', 'interpretCsvRows', 'markDuplicates',
  'validateBackup', 'mergeBackup', 'backupIsDue', 'round2', 'parseMoney',
  'convertAmount', 'parseOpenEr', 'mergeLiveRates', 'currencyCodes',
  'repairBudget', 'pushSnapshot', 'restoreSnapshot', 'planSync',
  'spendingPace', 'projectPace', 'paceAlertCopy'
]);

const L = context.__ex;
const {
  pd, fd, occurrences, projectSeries, cashForecast, suggestAllocation, allocationLeft,
  applyRecurEdit, applyRecurDelete, parseCsv, guessCsvMap, parseFlexDate, interpretCsvRows,
  markDuplicates, validateBackup, mergeBackup, backupIsDue, parseMoney, APP, appSlug, appCacheName, appManifest,
  SUPABASE_URL, SUPABASE_ANON_KEY, syncConfigured, APP_CACHE_VERSION,
  convertAmount, parseOpenEr, mergeLiveRates, currencyCodes, round2,
  repairBudget, pushSnapshot, restoreSnapshot, planSync,
  spendingPace, projectPace, paceAlertCopy
} = L;
/* Values built inside the vm have a different prototype, so compare by JSON. */
function same(actual, expected) {
  assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected));
}

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok  ' + name);
  } catch (e) {
    console.error('FAIL ' + name);
    console.error(e && e.stack || e);
    process.exitCode = 1;
  }
}

const money = {
  openingValue: a => a.opening,
  signedValue: t => (t.type === 'income' ? 1 : -1) * ((+t.amount || 0) + (+t.fee || 0)),
  reservedValue: t => {
    if (t.type !== 'expense') return 0;
    if (!['housing', 'bills', 'phone', 'debt', 'remit'].includes(t.cat)) return 0;
    return (+t.amount || 0) + (+t.fee || 0);
  },
  isSalary: t => t.type === 'income' && t.cat === 'salary',
  isIncome: t => t.type === 'income'
};

function cast(accounts, tx, from, to) {
  return cashForecast({ accounts, tx, from, to, ...money });
}

const acc = [{ id: 'a', opening: 1000, openingDate: '2026-06-01', cur: 'USD' }];
const baseTx = [
  { id: 'pay', type: 'income', amount: 2000, cat: 'salary', acc: 'a', date: '2026-05-28', rec: { freq: 'monthly', end: '' }, skip: [] },
  { id: 'bill', type: 'expense', amount: 100, cat: 'bills', acc: 'a', date: '2026-06-05', rec: { freq: 'monthly', end: '' }, skip: [] },
  { id: 'rem', type: 'expense', amount: 50, fee: 0, cat: 'remit', acc: 'a', date: '2026-06-10', rec: { freq: 'monthly', end: '' }, skip: [] },
  { id: 'fun', type: 'expense', amount: 20, cat: 'fun', acc: 'a', date: '2026-06-08', rec: null, skip: [] },
  { id: 'bonus', type: 'income', amount: 200, cat: 'bonus', acc: 'a', date: '2026-06-12', rec: null, skip: [] }
];

test('opening balance ignores items dated before the account opens', () => {
  const from = pd('2026-06-01');
  const fc = cast(acc, baseTx, from, pd('2026-08-31'));
  assert.strictEqual(fc.balance[0], 1000);
  assert.strictEqual(fc.balance[pd('2026-06-05') - from], 900);
  assert.strictEqual(fc.balance[pd('2026-06-08') - from], 880);
  assert.strictEqual(fc.balance[pd('2026-06-10') - from], 830);
  assert.strictEqual(fc.balance[pd('2026-06-12') - from], 1030);
  assert.strictEqual(fc.balance[pd('2026-06-28') - from], 3030);
});

test('free to spend subtracts bills and remittances before payday, not fun or future income', () => {
  const from = pd('2026-06-01');
  const fc = cast(acc, baseTx, from, pd('2026-08-31'));
  assert.strictEqual(fd(fc.payday(pd('2026-06-01'))), '2026-06-28');
  assert.strictEqual(fc.free(pd('2026-06-01')), 850);
  assert.strictEqual(fc.free(pd('2026-06-05')), 850);
  assert.strictEqual(fc.free(pd('2026-06-10')), 830);
  assert.strictEqual(fc.free(pd('2026-06-28')), 2880);
});

test('a bill that lands on payday is not taken out of free-to-spend before that payday', () => {
  const tx = baseTx.concat([{ id: 'due', type: 'expense', amount: 75, cat: 'debt', acc: 'a', date: '2026-06-28', rec: null, skip: [] }]);
  const from = pd('2026-06-01');
  const fc = cast(acc, tx, from, pd('2026-07-31'));
  assert.strictEqual(fc.free(pd('2026-06-01')), 850);
  assert.strictEqual(fc.balance[pd('2026-06-28') - from], 2955);
});

test('with no payday, free to spend reserves the next 30 days of bills and remittances', () => {
  const tx = baseTx.filter(t => t.id !== 'pay' && t.id !== 'bonus');
  const from = pd('2026-06-01');
  const fc = cast(acc, tx, from, pd('2026-08-15'));
  assert.strictEqual(fc.payday(from), null);
  assert.strictEqual(fc.free(from), 850);
});

test('when there is no salary, the next income is the payday', () => {
  const tx = baseTx.filter(t => t.id !== 'pay');
  const from = pd('2026-06-01');
  const fc = cast(acc, tx, from, pd('2026-08-15'));
  assert.strictEqual(fd(fc.payday(from)), '2026-06-12');
  assert.strictEqual(fc.free(from), 850);
});

test('what-if loan moves the lowest balance and its date without editing the real list', () => {
  const from = pd('2026-06-01'), to = pd('2026-08-31');
  const base = cast(acc, baseTx, from, to);
  const snapshot = JSON.stringify(baseTx);
  const loan = { id: 'loan', type: 'expense', amount: 300, cat: 'debt', acc: 'a', date: '2026-06-15', rec: { freq: 'monthly', end: '' }, skip: [] };
  const alt = cast(acc, baseTx.concat([loan]), from, to);
  same(base.lowest(from, to), { day: pd('2026-06-10'), balance: 830 });
  same(alt.lowest(from, to), { day: pd('2026-06-15'), balance: 730 });
  assert.strictEqual(JSON.stringify(baseTx), snapshot);
  assert.ok(alt.lowest(from, to).balance < base.lowest(from, to).balance);
});

test('monthly occurrences keep the anchor day across short months', () => {
  const t = { date: '2026-01-31', rec: { freq: 'monthly', end: '' }, skip: [] };
  const days = occurrences(t, pd('2026-01-01'), pd('2026-04-30')).map(fd);
  same(days, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});

test('a split series keeps the original day-of-month', () => {
  const t = { date: '2026-02-28', rec: { freq: 'monthly', end: '', dom: 31 }, skip: [] };
  const days = occurrences(t, pd('2026-02-01'), pd('2026-04-30')).map(fd);
  same(days, ['2026-02-28', '2026-03-31', '2026-04-30']);
});

test('skipped dates and series end dates drop out', () => {
  const t = { date: '2026-01-15', rec: { freq: 'monthly', end: '2026-03-01' }, skip: ['2026-02-15'] };
  same(occurrences(t, pd('2026-01-01'), pd('2026-06-01')).map(fd), ['2026-01-15']);
});

function rent() {
  return { id: 'rent', type: 'expense', amount: 100, cat: 'bills', acc: 'a', date: '2026-01-15', note: 'Rent', rec: { freq: 'monthly', end: '' }, skip: [] };
}
const today = pd('2026-06-10');
let seq = 0;
const uid = () => 'new' + (++seq);

test('edit this one only skips that day and leaves every other amount', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-06-15'), scope: 'one', today, patch: { amount: 5, note: 'One month' }, uid
  });
  assert.ok(!res.error);
  assert.strictEqual(tx[0].amount, 100);
  assert.ok(tx[0].skip.includes('2026-06-15'));
  same(occurrences(tx[0], pd('2026-05-01'), pd('2026-07-31')).map(fd), ['2026-05-15', '2026-07-15']);
  const ex = res.tx.find(t => t.id === res.createdId);
  assert.strictEqual(ex.amount, 5);
  assert.strictEqual(ex.date, '2026-06-15');
  assert.strictEqual(ex.rec, null);
  assert.strictEqual(ex.exceptionOf, 'rent');
});

test('edit this one only refuses a past day and does not touch history', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, { id: 'rent', occ: pd('2026-05-15'), scope: 'one', today, patch: { amount: 5 }, uid });
  assert.ok(res.error);
  assert.strictEqual(tx[0].amount, 100);
  same(tx[0].skip, []);
  assert.strictEqual(res.tx.length, 1);
});

test('edit this and future splits at the occurrence and keeps past amounts', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-06-15'), scope: 'future', today,
    patch: { amount: 80, note: 'New rent', rec: { freq: 'monthly', end: '' } }, uid
  });
  assert.ok(!res.error);
  assert.strictEqual(tx[0].amount, 100);
  assert.strictEqual(tx[0].rec.end, '2026-06-14');
  same(occurrences(tx[0], pd('2026-01-01'), pd('2026-08-01')).map(fd), ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15']);
  const created = res.tx.find(t => t.id === res.createdId);
  assert.strictEqual(created.amount, 80);
  assert.strictEqual(created.date, '2026-06-15');
  assert.strictEqual(created.rec.dom, 15);
  same(occurrences(created, pd('2026-06-01'), pd('2026-08-31')).map(fd), ['2026-06-15', '2026-07-15', '2026-08-15']);
});

test('edit this and future from a past row starts at today and keeps the past row', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-05-15'), scope: 'future', today,
    patch: { amount: 70, rec: { freq: 'monthly', end: '' } }, uid
  });
  assert.ok(!res.error);
  assert.ok(occurrences(tx[0], pd('2026-05-15'), pd('2026-05-15')).length === 1);
  assert.ok(!occurrences(tx[0], pd('2026-06-15'), pd('2026-06-15')).length);
  const created = res.tx.find(t => t.id === res.createdId);
  assert.ok(occurrences(created, pd('2026-06-01'), pd('2026-06-30')).map(fd).includes('2026-06-15'));
  assert.strictEqual(created.amount, 70);
});

test('edit all future from a chosen date leaves earlier future months alone', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-06-15'), scope: 'from', fromDate: '2026-08-01', today,
    patch: { amount: 60, rec: { freq: 'monthly', end: '' } }, uid
  });
  same(occurrences(tx[0], pd('2026-06-01'), pd('2026-07-31')).map(fd), ['2026-06-15', '2026-07-15']);
  const created = res.tx.find(t => t.id === res.createdId);
  same(occurrences(created, pd('2026-06-01'), pd('2026-09-30')).map(fd), ['2026-08-15', '2026-09-15']);
  assert.strictEqual(created.rec.dom, 15);
});

test('all future from a past date is rejected', () => {
  const tx = [rent()];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-06-15'), scope: 'from', fromDate: '2026-05-01', today,
    patch: { amount: 60, rec: { freq: 'monthly', end: '' } }, uid
  });
  assert.ok(res.error);
  assert.strictEqual(tx[0].amount, 100);
  assert.strictEqual(tx[0].rec.end, '');
});

test('delete this one only skips that day', () => {
  const tx = [rent()];
  const res = applyRecurDelete(tx, { id: 'rent', occ: pd('2026-06-15'), scope: 'one', today });
  assert.ok(!res.error);
  same(occurrences(tx[0], pd('2026-05-01'), pd('2026-07-31')).map(fd), ['2026-05-15', '2026-07-15']);
  assert.strictEqual(tx[0].amount, 100);
});

test('delete this and future keeps past history and drops the future', () => {
  const tx = [rent()];
  const res = applyRecurDelete(tx, { id: 'rent', occ: pd('2026-06-15'), scope: 'future', today });
  assert.strictEqual(res.tx.length, 1);
  same(occurrences(tx[0], pd('2026-01-01'), pd('2026-12-31')).map(fd), ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15']);
});

test('delete all future from a date keeps months before it', () => {
  const tx = [rent()];
  applyRecurDelete(tx, { id: 'rent', occ: pd('2026-06-15'), scope: 'from', fromDate: '2026-08-01', today });
  same(occurrences(tx[0], pd('2026-06-01'), pd('2026-09-30')).map(fd), ['2026-06-15', '2026-07-15']);
});

test('delete this and future removes a series that has not started yet', () => {
  const tx = [{ id: 'rent', type: 'expense', amount: 100, cat: 'bills', acc: 'a', date: '2026-07-01', rec: { freq: 'monthly', end: '' }, skip: [] }];
  const res = applyRecurDelete(tx, { id: 'rent', occ: pd('2026-07-01'), scope: 'future', today });
  assert.strictEqual(res.tx.length, 0);
});

test('delete this one only refuses a past occurrence', () => {
  const tx = [rent()];
  const res = applyRecurDelete(tx, { id: 'rent', occ: pd('2026-05-15'), scope: 'one', today });
  assert.ok(res.error);
  same(tx[0].skip, []);
});

test('future skips move to the new series and past skips stay', () => {
  const tx = [rent()];
  tx[0].skip = ['2026-03-15', '2026-07-15'];
  const res = applyRecurEdit(tx, {
    id: 'rent', occ: pd('2026-06-15'), scope: 'future', today,
    patch: { amount: 80, rec: { freq: 'monthly', end: '' } }, uid
  });
  same(tx[0].skip, ['2026-03-15']);
  const created = res.tx.find(t => t.id === res.createdId);
  same(created.skip, ['2026-07-15']);
  assert.ok(!occurrences(created, pd('2026-07-01'), pd('2026-07-31')).length);
});

test('payday split pays bills, then remittance, then goals, then DCA', () => {
  const plan = suggestAllocation(1000, [
    { key: 'bills', need: 400 },
    { key: 'remit', need: 300 },
    { key: 'goal', need: 200 },
    { key: 'dca', need: 250 }
  ]);
  const got = Object.fromEntries(plan.lines.map(l => [l.key, l.amount]));
  same(got, { bills: 400, remit: 300, goal: 200, dca: 100 });
  assert.strictEqual(plan.lines.find(l => l.key === 'dca').short, 150);
  assert.strictEqual(plan.left, 0);
});

test('payday split leaves the remainder when commitments fit', () => {
  const plan = suggestAllocation(2000, [
    { key: 'bills', need: 100 },
    { key: 'remit', need: 400 },
    { key: 'goal', need: 300 },
    { key: 'dca', need: 200 }
  ]);
  assert.strictEqual(plan.left, 1000);
  assert.strictEqual(allocationLeft(2000, [100, 400, 300, 200]), 1000);
  assert.strictEqual(allocationLeft(500, [400, 300]), -200);
});

test('common bank dates parse, with DMY as the default when ambiguous', () => {
  assert.strictEqual(parseFlexDate('2026-06-01', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('2026/06/01', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('01/06/2026', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('01/06/2026', 'MDY'), '2026-01-06');
  assert.strictEqual(parseFlexDate('13/06/2026', 'MDY'), '2026-06-13');
  assert.strictEqual(parseFlexDate('06/13/2026', 'DMY'), '2026-06-13');
  assert.strictEqual(parseFlexDate('1 Jun 2026', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('Jun 1, 2026', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('01-06-26', 'DMY'), '2026-06-01');
  assert.strictEqual(parseFlexDate('31/02/2026', 'DMY'), null);
  assert.strictEqual(parseMoney('(45.20)'), -45.2);
  assert.strictEqual(parseMoney('1.234,50'), 1234.5);
  assert.strictEqual(parseMoney('1,234.50'), 1234.5);
});

test('CSV maps columns, parses rows, and flags duplicates', () => {
  const text = 'Date,Description,Debit,Credit,Currency\n2026-06-01,"Shop, port",12.50,,USD\n01/06/2026,Salary,,2000,USD\n2026-06-01,Shop port,12.50,,USD\n';
  const parsed = parseCsv(text);
  assert.strictEqual(parsed.delimiter, ',');
  const map = guessCsvMap(parsed.rows[0]);
  assert.strictEqual(map.date, 0);
  assert.strictEqual(map.description, 1);
  assert.ok(map.debit >= 0 && map.credit >= 0);
  const rows = interpretCsvRows(parsed.rows, { ...map, header: true }, 'DMY');
  assert.strictEqual(rows[0].type, 'expense');
  assert.strictEqual(rows[0].amount, 12.5);
  assert.strictEqual(rows[0].description, 'Shop, port');
  assert.strictEqual(rows[1].type, 'income');
  assert.strictEqual(rows[1].amount, 2000);
  assert.strictEqual(rows[1].date, '2026-06-01');
  const marked = markDuplicates([{ date: '2026-06-01', type: 'expense', amount: 12.5 }], rows);
  assert.strictEqual(marked[0].duplicate, true);
  assert.strictEqual(marked[1].duplicate, false);
  assert.strictEqual(marked[2].duplicate, true);
});

test('semicolon CSV and headerless rows still map', () => {
  const parsed = parseCsv('01/06/2026;Tea;3.5\n02/06/2026;Bus;1.2\n');
  assert.strictEqual(parsed.delimiter, ';');
  const map = { date: 0, description: 1, amount: 2, debit: -1, credit: -1, currency: -1, header: false };
  const rows = interpretCsvRows(parsed.rows, map, 'DMY');
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].date, '2026-06-01');
  assert.strictEqual(rows[0].amount, 3.5);
  assert.strictEqual(rows[0].type, 'income');
  const spent = interpretCsvRows(parsed.rows, { ...map, spendPositive: true }, 'DMY');
  assert.strictEqual(spent[0].type, 'expense');
});

test('backup validation rejects a bad file and accepts an older export', () => {
  const bad = validateBackup({ data: { accounts: [], tx: [] } });
  assert.strictEqual(bad.ok, false);
  const old = validateBackup({
    app: 'budgetpulse', v: 2,
    data: {
      accounts: [{ id: 'a', name: 'Main' }],
      tx: [{ id: 't1', type: 'expense', amount: 10, date: '2026-06-01', acc: 'a' }]
    }
  });
  assert.strictEqual(old.ok, true);
  assert.strictEqual(old.summary.tx, 1);
  const ugly = validateBackup({ hello: true });
  assert.strictEqual(ugly.ok, false);
});

test('merge adds new ids and keeps the copy already on this phone', () => {
  const current = {
    accounts: [{ id: 'a', name: 'Main', opening: 5 }],
    tx: [{ id: 't1', type: 'expense', amount: 10, date: '2026-06-01', acc: 'a', note: 'local' }],
    goals: [], ious: [], people: ['Mother'],
    settings: { currency: 'USD', rates: { USD: 1, MMK: 4000 }, ratesCustom: { MMK: true } },
    crypto: { coins: [], trades: [], dca: [], target: {}, manual: {}, snaps: [] }
  };
  const incoming = {
    accounts: [{ id: 'a', name: 'Other', opening: 9 }, { id: 'b', name: 'Wallet' }],
    tx: [
      { id: 't1', type: 'expense', amount: 99, date: '2026-06-01', acc: 'a', note: 'file' },
      { id: 't2', type: 'income', amount: 20, date: '2026-06-02', acc: 'a' }
    ],
    goals: [{ id: 'g', name: 'Car', target: 1 }],
    ious: [], people: ['Mother', 'Sister'],
    settings: { rates: { USD: 1, MMK: 9999 } },
    crypto: { coins: [{ sym: 'BTC', id: 'bitcoin', name: 'Bitcoin' }], trades: [{ id: 'tr', sym: 'BTC' }], dca: [], target: {}, manual: {}, snaps: [] }
  };
  const merged = mergeBackup(current, incoming);
  assert.strictEqual(merged.state.accounts.length, 2);
  assert.strictEqual(merged.state.accounts[0].name, 'Main');
  assert.strictEqual(merged.state.tx.length, 2);
  assert.strictEqual(merged.state.tx[0].note, 'local');
  assert.strictEqual(merged.added.tx, 1);
  assert.ok(merged.state.people.includes('Sister'));
  assert.strictEqual(merged.state.settings.rates.MMK, 4000);
  assert.strictEqual(merged.state.crypto.coins[0].sym, 'BTC');
  assert.strictEqual(merged.state.goals.length, 1);
});

test('backup reminder is due after 30 days and waits out a snooze', () => {
  const now = Date.UTC(2026, 5, 10);
  const today = pd('2026-06-10');
  assert.strictEqual(backupIsDue({ created: now }, today, now), false);
  assert.strictEqual(backupIsDue({ created: now - 31 * 86400000 }, today, now), true);
  assert.strictEqual(backupIsDue({ lastBackup: '2026-05-01', created: now }, today, now), true);
  assert.strictEqual(backupIsDue({ lastBackup: '2026-06-01', created: now }, today, now), false);
  assert.strictEqual(backupIsDue({ lastBackup: '2026-04-01', backupSnooze: '2026-06-20', created: now }, today, now), false);
  assert.strictEqual(backupIsDue({ lastBackup: '2026-04-01', backupSnooze: '2026-06-10', created: now }, today, now), true);
});

test('the app name, short name and tagline live in one constant', () => {
  assert.strictEqual(APP.name, 'BalanceLeft');
  assert.strictEqual(APP.shortName, 'BalanceLeft');
  assert.ok(APP.tagline && APP.tagline.length > 3);
  assert.strictEqual(appSlug(), 'balanceleft');
  assert.strictEqual(APP_CACHE_VERSION, 8);
  assert.strictEqual(appCacheName(), 'balanceleft-v8');
  const manifest = appManifest();
  assert.ok(manifest.name.includes(APP.name));
  assert.strictEqual(manifest.short_name, APP.shortName);
  assert.strictEqual(manifest.description, APP.tagline);
  for (const key of ['start_url', 'scope']) assert.ok(!manifest[key].startsWith('/'), key + ' must stay relative');
  assert.strictEqual(manifest.start_url, './');
  assert.strictEqual(manifest.scope, './');
  for (const icon of manifest.icons) assert.ok(!icon.src.startsWith('/'));
});

test('first-load manifest, page and service worker follow the same name and relative paths', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  same(manifest, appManifest());
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(!html.includes('BudgetPulse'), 'page still says BudgetPulse');
  assert.ok(!html.includes('CrewPulse'), 'page still says CrewPulse');
  assert.ok(html.includes('config.js'));
  assert.ok(!/href="\//.test(html) && !/src="\//.test(html), 'absolute asset paths');
  assert.ok(sw.includes("importScripts('config.js')"));
  assert.ok(sw.includes('appCacheName()'));
  assert.ok(!sw.includes('budgetpulse-v'));
  assert.ok(sw.includes('logic.js') && sw.includes('tools.js') && sw.includes('sync.js'));
  assert.ok(html.includes('sync.js'));
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes('BalanceLeft'));
  assert.ok(!readme.includes('CrewPulse'));
  assert.ok(readme.includes('budgetpulse.*'));
});

test('an update takes over on the next open and still falls back to cache offline', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.ok(/addEventListener\('install'[\s\S]{0,500}skipWaiting\(/.test(sw), 'install must skip waiting');
  assert.ok(sw.includes('clients.claim()'));
  assert.ok(sw.includes("mode === 'navigate'"));
  assert.ok(sw.includes('.catch(') && sw.includes("caches.match('index.html')"));
  assert.ok(app.includes("updateViaCache: 'none'"));
  assert.ok(app.includes('visibilitychange'));
  assert.ok(app.includes('.update()'));
  assert.ok(app.includes('controllerchange'));
  assert.ok(app.includes('budgetpulse.sw-reload'));
  assert.ok(app.includes("'budgetpulse.v1'"));
  assert.ok(app.includes('swReloaded'));
});

const RATES = { USD: 1, SGD: 1.3, MYR: 4.13, AED: 3.6725, MMK: 4500 };

test('amounts convert between currencies using USD-based rates', () => {
  assert.strictEqual(convertAmount(100, 'USD', 'MMK', RATES), 450000);
  assert.strictEqual(convertAmount(4500, 'MMK', 'USD', RATES), 1);
  assert.strictEqual(convertAmount(100, 'SGD', 'MYR', RATES), round2(100 / 1.3 * 4.13));
  assert.strictEqual(convertAmount(10, 'usd', 'USD', RATES), 10);
  assert.strictEqual(convertAmount(50, 'AED', 'AED', RATES), 50);
  assert.strictEqual(convertAmount(10, 'THB', 'USD', RATES), null);
  assert.strictEqual(convertAmount('nope', 'USD', 'SGD', RATES), 0);
});

test('a live rate feed is parsed and manual overrides are kept', () => {
  const parsed = parseOpenEr({
    result: 'success',
    base_code: 'USD',
    time_last_update_unix: Date.UTC(2026, 11, 12) / 1000,
    rates: { USD: 1, MMK: 2100, SGD: 1.27, xxx: 0, 'nope!': 4 }
  });
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.asOf, '2026-12-12');
  assert.strictEqual(parsed.rates.MMK, 2100);
  assert.strictEqual(parsed.rates.xxx, undefined);
  assert.strictEqual(parseOpenEr({ result: 'error' }).ok, false);
  const merged = mergeLiveRates(
    { USD: 1, MMK: 4500, SGD: 1.3 },
    { USD: 1, MMK: 2100, SGD: 1.28, AED: 3.67 },
    { MMK: true }
  );
  assert.strictEqual(merged.MMK, 4500);
  assert.strictEqual(merged.SGD, 1.28);
  assert.strictEqual(merged.AED, 3.67);
  assert.strictEqual(merged.USD, 1);
  same(currencyCodes(['thb', 'SGD', 'no', 'JPY']), ['USD', 'SGD', 'AED', 'MYR', 'MMK', 'THB', 'JPY']);
});

test('spending pace ignores repeating bills and projectPace names the shortfall', () => {
  const today = pd('2026-06-10');
  const tx = [
    { type: 'expense', amount: 120, acc: 'a', date: '2026-06-08', rec: null },
    { type: 'expense', amount: 120, acc: 'a', date: '2026-06-09', rec: null },
    { type: 'expense', amount: 120, acc: 'a', date: '2026-06-10', rec: null },
    { type: 'expense', amount: 500, acc: 'a', date: '2026-06-07', rec: { freq: 'monthly', end: '' } },
    { type: 'income', amount: 2000, acc: 'a', date: '2026-06-09', rec: null },
    { type: 'expense', amount: 80, acc: 'b', date: '2026-06-10', rec: null }
  ];
  const pace = spendingPace(tx, { today, days: 5, accountIds: ['a'] });
  assert.strictEqual(pace.spent, 360);
  assert.strictEqual(pace.perDay, 72);
  const payday = pd('2026-06-20');
  const balance = new Array(payday - today + 1).fill(480);
  const result = projectPace({ balance, from: today, today, payday, pacePerDay: 120, buffer: 0 });
  assert.strictEqual(result.alert, true);
  assert.strictEqual(fd(result.runsOut.day), '2026-06-15');
  assert.strictEqual(result.runsOut.shortfall, 120);
  assert.strictEqual(result.runsOut.daysBefore, 5);
  assert.strictEqual(paceAlertCopy(result, n => '$' + n), "At this pace you'll be $120 short 5 days before payday");
});

test('a scheduled drop below the buffer is a shortfall even with no extra pace', () => {
  const today = pd('2026-06-01');
  const payday = pd('2026-06-09');
  const balance = [];
  for (let d = today; d <= payday; d++) balance.push(d < today + 3 ? 500 : 80);
  const result = projectPace({ balance, from: today, today, payday, pacePerDay: 0, buffer: 100 });
  assert.strictEqual(fd(result.runsOut.day), '2026-06-04');
  assert.strictEqual(result.runsOut.daysBefore, 5);
  assert.strictEqual(result.runsOut.shortfall, 20);
  assert.strictEqual(paceAlertCopy(result, n => '$' + n), "At this pace you'll be $20 short 5 days before payday");
  const safe = projectPace({ balance: [500, 500, 500, 500, 500, 500], from: today, today, payday: today + 5, pacePerDay: 0, buffer: 100 });
  assert.strictEqual(safe.alert, false);
  assert.strictEqual(paceAlertCopy(safe, n => '$' + n), '');
  assert.strictEqual(projectPace({ balance: [10], from: today, today, payday: null, pacePerDay: 1, buffer: 0 }).ok, false);
});

test('a negative balance alerts even when the buffer is below zero', () => {
  const today = pd('2026-06-01');
  const payday = today + 3;
  const result = projectPace({ balance: [50, 50, 50, -10], from: today, today, payday, pacePerDay: 0, buffer: -100 });
  assert.strictEqual(result.alert, true);
  assert.strictEqual(result.runsOut.daysBefore, 0);
  assert.strictEqual(paceAlertCopy(result, n => '$' + n), "At this pace you'll be $10 short on payday");
});

test('damaged saved data is repaired, and an unusable copy falls back to a snapshot', () => {
  const fixed = repairBudget({
    accounts: [{ id: 'a', name: 'Main' }, { name: 'Nope' }, null],
    tx: [
      { id: 't', type: 'expense', amount: 10, date: '2026-06-01', acc: 'a' },
      { id: 'x', type: 'nope', amount: 5, date: '2026-06-01', acc: 'a' },
      { id: 'y', type: 'expense', amount: 5, date: 'bad', acc: 'a' },
      { id: 'z', type: 'expense', amount: 5, date: '2026-06-02', acc: 'missing' }
    ],
    goals: 'nope',
    ious: [{ id: 'i', dir: 'owed', who: 'Ko', amount: 20 }, { id: 'bad' }]
  });
  assert.strictEqual(fixed.ok, true);
  assert.strictEqual(fixed.repaired, true);
  assert.strictEqual(fixed.state.accounts.length, 1);
  assert.strictEqual(fixed.state.tx.length, 1);
  assert.ok(Array.isArray(fixed.state.goals) && fixed.state.goals.length === 0);
  assert.strictEqual(fixed.state.ious.length, 1);
  assert.strictEqual(repairBudget(null).ok, false);
  assert.strictEqual(repairBudget({ accounts: [] }).ok, false);
  let list = [];
  list = pushSnapshot(list, { at: 1, data: { accounts: [{ id: 'a', name: 'Main' }] } });
  list = pushSnapshot(list, { at: 2, data: { accounts: [{ id: 'a', name: 'Main' }] } });
  list = pushSnapshot(list, { at: 3, data: { accounts: [{ id: 'a', name: 'Two' }] } });
  list = pushSnapshot(list, { at: 4, data: { accounts: [{ id: 'a', name: 'Three' }] } });
  list = pushSnapshot(list, { at: 5, data: { accounts: [{ id: 'a', name: 'Four' }] } });
  assert.strictEqual(list.length, 3);
  assert.strictEqual(list[0].data.accounts[0].name, 'Two');
  assert.strictEqual(list[2].data.accounts[0].name, 'Four');
  const back = restoreSnapshot([
    { at: 1, data: { accounts: [{ id: 'a', name: 'Main' }], tx: [] } },
    { at: 2, data: 'corrupt' }
  ]);
  assert.strictEqual(back.state.accounts[0].name, 'Main');
  assert.strictEqual(restoreSnapshot([{ at: 1, data: null }]), null);
});

test('sync uploads, downloads, or asks when both sides changed', () => {
  assert.strictEqual(planSync({ localRev: 1, syncedRev: 0, remoteExists: false }).action, 'upload');
  assert.strictEqual(planSync({ localRev: 2, syncedRev: 2, remoteUpdatedAt: 100, syncedAt: 100, remoteExists: true }).action, 'noop');
  assert.strictEqual(planSync({ localRev: 3, syncedRev: 2, remoteUpdatedAt: 100, syncedAt: 100, remoteExists: true }).action, 'upload');
  assert.strictEqual(planSync({ localRev: 2, syncedRev: 2, remoteUpdatedAt: 200, syncedAt: 100, remoteExists: true }).action, 'download');
  assert.strictEqual(planSync({ localRev: 4, syncedRev: 2, remoteUpdatedAt: 200, syncedAt: 100, remoteExists: true }).action, 'conflict');
});

test('cloud sync stays off until a URL and anon key are set', () => {
  assert.strictEqual(SUPABASE_URL, '');
  assert.strictEqual(SUPABASE_ANON_KEY, '');
  assert.strictEqual(syncConfigured(), false);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'SYNC.md')));
  assert.ok(fs.existsSync(path.join(root, 'supabase', 'migrations')));
  const sql = fs.readFileSync(fs.readdirSync(path.join(root, 'supabase', 'migrations')).map(f => path.join(root, 'supabase', 'migrations', f))[0], 'utf8');
  assert.ok(/enable row level security/i.test(sql));
  assert.ok(/auth\.uid\(\)/.test(sql));
  assert.ok(/to authenticated/i.test(sql));
  assert.ok(sql.includes('user_id'));
  assert.ok(!sql.includes('sb_secret') && !/eyJ/.test(sql));
});

console.log(process.exitCode ? 'failed' : `passed ${passed}`);
