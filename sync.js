'use strict';
/* Optional Supabase sync. Does nothing — and contacts nobody — until
   SUPABASE_URL and SUPABASE_ANON_KEY are set in config.js. */

const SYNC_KEY = 'budgetpulse.sync';

function syncRead() {
  try { const v = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch (e) { return {}; }
}
function syncWrite(s) {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(s)); }
  catch (e) { toast('Could not store the sign-in on this phone'); }
}
function syncRoot() { return String(SUPABASE_URL || '').replace(/\/$/, ''); }
function syncHeaders(token) {
  const key = String(SUPABASE_ANON_KEY || '').trim();
  return { apikey: key, Authorization: 'Bearer ' + (token || key), 'Content-Type': 'application/json', Accept: 'application/json' };
}
function bytesToB64(bytes) {
  let s = '';
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
function b64ToBytes(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function b64url(bytes) {
  return bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function jwtSub(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return '';
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.sub === 'string' ? json.sub : '';
  } catch (e) { return ''; }
}
async function deriveKey(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
async function sealDoc(obj, passphrase) {
  if (!passphrase) return { enc: false, body: obj };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { enc: true, salt: bytesToB64(salt), iv: bytesToB64(iv), ct: bytesToB64(ct) };
}
async function openDoc(packed, passphrase) {
  if (!packed || typeof packed !== 'object') throw new Error('Cloud copy was empty');
  if (!packed.enc) return packed.body;
  if (!passphrase) throw new Error('This cloud copy is encrypted. Enter the passphrase on this phone.');
  const key = await deriveKey(passphrase, b64ToBytes(packed.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(packed.iv) }, key, b64ToBytes(packed.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}
function storeSession(data) {
  const store = syncRead();
  store.access_token = data.access_token;
  if (data.refresh_token) store.refresh_token = data.refresh_token;
  store.expires_at = Date.now() + ((Number(data.expires_in) || 3600) * 1000) - 60000;
  delete store.pkce;
  syncWrite(store);
}
async function ensureToken() {
  if (!syncConfigured()) return null;
  const store = syncRead();
  if (!store.access_token) return null;
  if (!store.expires_at || Date.now() < store.expires_at) return store.access_token;
  if (!store.refresh_token) return null;
  const res = await fetch(syncRoot() + '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', headers: syncHeaders(), body: JSON.stringify({ refresh_token: store.refresh_token })
  });
  if (!res.ok) { toast('Sign in again. The session expired.'); return null; }
  const data = await res.json();
  storeSession(data);
  return data.access_token;
}
async function sendMagicLink() {
  if (!syncConfigured()) { toast('Cloud sync is off'); return; }
  const email = (($('#syncEmail') && $('#syncEmail').value) || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Enter an email address'); return; }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const store = syncRead();
  store.pkce = verifier;
  store.email = email;
  syncWrite(store);
  const redirect = location.href.split('#')[0].split('?')[0];
  let res;
  try {
    res = await fetch(syncRoot() + '/auth/v1/otp?redirect_to=' + encodeURIComponent(redirect), {
      method: 'POST',
      headers: syncHeaders(),
      body: JSON.stringify({ email, create_user: true, code_challenge: b64url(new Uint8Array(digest)), code_challenge_method: 's256' })
    });
  } catch (e) { toast('Could not reach the sign-in service'); return; }
  if (!res.ok) { toast('Could not send the sign-in link'); return; }
  toast('Check your email for the sign-in link');
}
async function exchangeCode(code) {
  const store = syncRead();
  const res = await fetch(syncRoot() + '/auth/v1/token?grant_type=pkce', {
    method: 'POST', headers: syncHeaders(), body: JSON.stringify({ auth_code: code, code_verifier: store.pkce || '' })
  });
  if (!res.ok) throw new Error('link');
  storeSession(await res.json());
}
async function fetchRemote(token, uid) {
  const res = await fetch(syncRoot() + '/rest/v1/budgets?select=doc,updated_at&user_id=eq.' + encodeURIComponent(uid), { headers: syncHeaders(token) });
  if (!res.ok) throw new Error('read');
  const rows = await res.json();
  return rows && rows[0] ? rows[0] : null;
}
async function uploadDoc(token, uid) {
  const pass = (syncRead().passphrase || '').trim();
  const doc = await sealDoc(JSON.parse(JSON.stringify(state)), pass);
  const res = await fetch(syncRoot() + '/rest/v1/budgets?on_conflict=user_id', {
    method: 'POST',
    headers: Object.assign(syncHeaders(token), { Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify({ user_id: uid, doc })
  });
  if (!res.ok) { toast('Could not save to the cloud'); return; }
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : rows;
  state.meta.syncedAt = row && row.updated_at ? Date.parse(row.updated_at) : Date.now();
  state.meta.syncedRev = state.meta.localRev || 0;
  ui.syncConflict = null;
  save({ quiet: true });
  toast('Saved to the cloud');
  render();
}
async function downloadDoc(remote) {
  let doc;
  try { doc = await openDoc(remote.doc, (syncRead().passphrase || '').trim()); }
  catch (e) { toast(e.message || 'Could not open the cloud copy'); return; }
  const repaired = repairBudget(doc);
  if (!repaired.ok) { toast('The cloud copy could not be used'); return; }
  state = migrate(repaired.state);
  state.meta.syncedAt = remote.updated_at ? Date.parse(remote.updated_at) : Date.now();
  state.meta.syncedRev = state.meta.localRev || 0;
  ui.syncConflict = null;
  save({ quiet: true });
  toast('Loaded the cloud copy');
  render();
}
async function syncNow() {
  if (!syncConfigured()) { toast('Cloud sync is off'); return; }
  let token;
  try { token = await ensureToken(); }
  catch (e) { toast('Could not reach the cloud'); return; }
  if (!token) { toast('Sign in with the email link first'); return; }
  const uid = jwtSub(token);
  if (!uid) { toast('Sign-in was not valid'); return; }
  let remote;
  try { remote = await fetchRemote(token, uid); }
  catch (e) { toast('Could not read the cloud copy'); return; }
  const plan = planSync({
    localRev: state.meta.localRev || 0,
    syncedRev: state.meta.syncedRev || 0,
    remoteExists: !!remote,
    remoteUpdatedAt: remote && remote.updated_at ? Date.parse(remote.updated_at) : 0,
    syncedAt: state.meta.syncedAt || 0
  });
  if (plan.action === 'noop') { toast('Already up to date'); return; }
  if (plan.action === 'upload') return uploadDoc(token, uid);
  if (plan.action === 'download') return downloadDoc(remote);
  ui.syncConflict = remote;
  render();
  toast('This phone and the cloud both changed');
}
async function resolveConflict(which) {
  const remote = ui.syncConflict;
  if (!remote) return;
  if (which === 'remote') return downloadDoc(remote);
  const token = await ensureToken();
  const uid = token ? jwtSub(token) : '';
  if (!token || !uid) { toast('Sign in again'); return; }
  return uploadDoc(token, uid);
}
function syncBoot() {
  if (!syncConfigured()) return;
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const hash = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  if (code) {
    exchangeCode(code).then(() => {
      history.replaceState({}, '', location.pathname);
      return syncNow();
    }).catch(() => toast('That sign-in link did not work'));
    return;
  }
  if (hash.get('access_token')) {
    storeSession({
      access_token: hash.get('access_token'),
      refresh_token: hash.get('refresh_token'),
      expires_in: hash.get('expires_in')
    });
    history.replaceState({}, '', location.pathname);
    syncNow();
  }
}
function syncSectionHtml() {
  if (typeof syncConfigured !== 'function' || !syncConfigured()) {
    return `<section class="glass"><h2>Cloud sync</h2><p class="small muted">Off. ${esc(APP.name)} keeps everything on this phone and works with no account. Nothing is sent anywhere until a Supabase URL and anon key are added in config.js. The setup notes ship with the app as docs/SYNC.md.</p></section>`;
  }
  const store = syncRead();
  const signed = !!store.access_token;
  const when = state.meta && state.meta.syncedAt ? new Date(state.meta.syncedAt).toLocaleString() : 'not yet';
  const conflict = ui.syncConflict ? `<div class="warn amber"><div><b>Both copies changed</b> since the last sync. Keep this phone, or replace it with the cloud copy.</div></div><div class="row" style="margin-top:8px"><button type="button" class="btn primary grow" data-a="syncmine">Keep this phone</button><button type="button" class="btn grow" data-a="synccloud">Use cloud copy</button></div>` : '';
  return `<section class="glass"><h2>Cloud sync</h2>
    <p class="small muted">${signed ? 'Signed in' + (store.email ? ' as ' + esc(store.email) : '') + '.' : 'Sign in with an email link. No password.'} Last sync: ${esc(when)}.</p>
    ${signed ? '' : `<label class="f">Email</label><div class="row"><input id="syncEmail" class="grow" type="email" autocomplete="email" value="${esc(store.email || '')}" placeholder="you@example.com"><button type="button" class="btn" data-a="synclink">Send link</button></div>`}
    <label class="f">Passphrase (optional)</label>
    <input id="syncPass" type="password" autocomplete="off" placeholder="${store.passphrase ? 'Saved on this phone. Type a new one to replace it, or clear and save.' : 'Leave blank to store the cloud copy in plain JSON'}">
    <div class="row wrap" style="margin-top:12px"><button type="button" class="btn" data-a="syncpass">Save passphrase</button>${store.passphrase ? '<button type="button" class="btn" data-a="syncpassclear">Remove passphrase</button>' : ''}<button type="button" class="btn primary" data-a="syncnow">Sync now</button>${signed ? '<button type="button" class="btn" data-a="syncout">Sign out</button>' : ''}</div>
    <p class="small muted" style="margin-top:8px">The passphrase never leaves this phone. Without it, the row is readable by anyone who has the project secret. With it, another phone needs the same passphrase.</p>
    ${conflict}
  </section>`;
}
const SYNC_ACTIONS = {
  synclink: () => { sendMagicLink(); },
  syncnow: () => { syncNow(); },
  syncout: () => {
    const pass = syncRead().passphrase || '';
    const email = syncRead().email || '';
    syncWrite({ passphrase: pass, email });
    toast('Signed out on this phone');
    render();
  },
  syncpass: () => {
    const next = (($('#syncPass') && $('#syncPass').value) || '').trim();
    if (!next) { toast('Type a passphrase to replace the saved one'); return; }
    const store = syncRead();
    store.passphrase = next;
    syncWrite(store);
    toast('Passphrase saved on this phone only');
    render();
  },
  syncpassclear: () => {
    const store = syncRead();
    store.passphrase = '';
    syncWrite(store);
    toast('Cloud copy will be stored as plain JSON');
    render();
  },
  syncmine: () => { resolveConflict('local'); },
  synccloud: () => { resolveConflict('remote'); }
};
