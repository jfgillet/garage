'use strict';
/* Garage tracker - vanilla JS, no build step. Data lives in GitHub via /api. */

const TYPES = ['Car', 'Truck', 'Boat', 'Motor', 'ATV', 'Snowmobile', 'Golf Cart', 'Trailer', 'Tractor', 'Property', 'Building', 'Other'];
const PLACE = (t) => t === 'Property' || t === 'Building';
const STATUSES = ['Active', 'Sold', 'Traded', 'Stored', 'Gone'];
const DOC_KINDS = ['Title', 'Registration', 'Insurance', 'Bill of sale', 'Receipt', 'Manual', 'Photo', 'Deed', 'Tax statement', 'Survey / plat', 'Other'];
const REG_WARN_DAYS = 60, DUE_WARN_DAYS = 30, METER_WARN = 500;

const S = { data: null, sha: null, pw: null, filter: { type: 'All', status: 'Active', q: '', sort: 'type' } };
const $ = (s, el = document) => el.querySelector(s);
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)).replace(/-/g, '').slice(0, 8);
const today = () => new Date().toISOString().slice(0, 10);
const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const money = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }));
const fmtDate = (s) => (isISO(s) ? new Date(s + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : s || '');
const daysUntil = (iso) => Math.round((new Date(iso + 'T12:00') - new Date(today() + 'T12:00')) / 86400000);
const sortKey = (d) => (isISO(d) ? d : /\d{4}/.test(d || '') ? (d.match(/\d{4}/)[0] + '-13') : '0000');
const num = (s) => { const m = String(s ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

const assets = () => S.data.assets;
const byId = (id) => assets().find((a) => a.id === id);
const label = (a) => [a.year, a.make, a.model].filter(Boolean).join(' ');
const children = (a) => assets().filter((c) => c.parentId === a.id);
const active = (a) => a.status === 'Active' || a.status === 'Stored';

/* ---------------- API ---------------- */
async function api(path, opts = {}) {
  const r = await fetch('/api/' + path, { ...opts, headers: { 'x-app-password': S.pw, ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
  if (r.status === 401) { logout(); throw new Error('Signed out'); }
  if (!r.ok) { let m = r.statusText; try { const j = await r.json(); m = j.message || j.error || m; } catch {} throw new Error(m); }
  return r;
}
async function load() {
  setSave('Loading...');
  const { data, sha } = await (await api('data')).json();
  S.data = data; S.sha = sha;
  S.data.assets.forEach((a) => { a.specs ||= {}; a.maintenance ||= []; a.docs ||= []; });
  setSave('');
}
let saveChain = Promise.resolve();
function save(message) {
  saveChain = saveChain.then(async () => {
    setSave('Saving...');
    try {
      const r = await api('data', { method: 'PUT', body: JSON.stringify({ data: S.data, sha: S.sha, message }) });
      S.sha = (await r.json()).sha; setSave('Saved');
      setTimeout(() => setSave(''), 2000);
    } catch (e) { setSave('Save failed'); alert('Save failed: ' + e.message + '\n\nYour change is still on screen. Use "Reload from GitHub" if someone else edited.'); }
  });
  return saveChain;
}
function setSave(t) { $('#saveState').textContent = t; }

/* ---------------- auth ---------------- */
async function start() {
  S.pw = store.get('garage_pw');
  if (!S.pw) return showLogin();
  try { await load(); showApp(); } catch (e) { showLogin(e.message); }
}
function showLogin(msg) { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#loginErr').textContent = msg && msg !== 'Signed out' ? msg : ''; }
function showApp() { $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); route(); }
function logout() { store.set('garage_pw', null); S.pw = null; showLogin(); }
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); S.pw = $('#pw').value; $('#loginErr').textContent = '';
  try { await load(); store.set('garage_pw', S.pw); showApp(); } catch (err) { $('#loginErr').textContent = err.message === 'Signed out' ? 'Wrong password' : err.message; }
});

/* ---------------- routing ---------------- */
window.addEventListener('hashchange', route);
function route() {
  if (!S.data) return;
  const [, page, id] = location.hash.split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === (page === 'list' || page === 'a' ? 'list' : 'dash')));
  if (page === 'a' && byId(id)) renderAsset(byId(id));
  else if (page === 'list') renderList();
  else renderDash();
  window.scrollTo(0, 0);
}

/* ---------------- alerts ---------------- */
function lastEntry(a) { return [...a.maintenance].filter((m) => m.date).sort((x, y) => sortKey(y.date).localeCompare(sortKey(x.date)))[0]; }
function alerts() {
  const out = [];
  for (const a of assets().filter(active)) {
    for (const m of a.maintenance) {
      if (m.open) out.push({ a, lvl: 'bad', tag: 'To do', text: m.description, sort: 0 });
      else if (m.nextDueDate && m === lastOfKind(a, m)) {
        const d = daysUntil(m.nextDueDate);
        if (d <= DUE_WARN_DAYS) out.push({ a, lvl: d < 0 ? 'bad' : 'warn', tag: d < 0 ? 'Overdue' : 'Due soon', text: `${m.description} - due ${fmtDate(m.nextDueDate)}`, sort: 1 + d / 1e4 });
      }
    }
    // meter-based due (miles/hours) against the asset's current reading
    if (a.meter) {
      const last = lastEntry(a), due = last && /mile|hour|hrs/i.test(last.nextDue || '') ? num(last.nextDue) : null;
      if (due && num(a.meter) >= due - METER_WARN) out.push({ a, lvl: num(a.meter) >= due ? 'bad' : 'warn', tag: num(a.meter) >= due ? 'Overdue' : 'Due soon', text: `${last.description} - due at ${due.toLocaleString()} (now ${num(a.meter).toLocaleString()})`, sort: 1.5 });
    }
    if (isISO(a.regExp)) {
      const d = daysUntil(a.regExp);
      if (d <= REG_WARN_DAYS) out.push({ a, lvl: d < 0 ? 'bad' : 'warn', tag: d < 0 ? 'Reg expired' : 'Reg expiring', text: `Registration ${d < 0 ? 'expired' : 'expires'} ${fmtDate(a.regExp)}`, sort: 2 + d / 1e5 });
    }
  }
  return out.sort((x, y) => x.sort - y.sort);
}
function lastOfKind(a, m) { // only alert on the newest entry with the same description
  const same = a.maintenance.filter((x) => (x.description || '').toLowerCase() === (m.description || '').toLowerCase() && x.date);
  return same.sort((x, y) => sortKey(y.date).localeCompare(sortKey(x.date)))[0] || m;
}

/* ---------------- dashboard ---------------- */
function renderDash() {
  const act = assets().filter(active);
  const counts = {}; act.forEach((a) => (counts[a.type] = (counts[a.type] || 0) + 1));
  const invested = act.reduce((s, a) => s + (Number(a.purchasePrice) || 0), 0);
  const yr = String(new Date().getFullYear());
  const svcYear = assets().flatMap((a) => a.maintenance.filter((m) => (m.date || '').startsWith(yr)).map((m) => Number(m.cost) || 0));
  const al = alerts();
  const noIns = act.filter((a) => !a.insurance && !['Motor', 'Tractor', 'Building'].includes(a.type));
  const recent = assets().flatMap((a) => a.maintenance.filter((m) => m.date).map((m) => ({ a, m })))
    .sort((x, y) => sortKey(y.m.date).localeCompare(sortKey(x.m.date))).slice(0, 8);

  $('#view').innerHTML = `
  <div class="grid">
    <div class="stats">
      <div class="card stat"><div class="n">${act.length}</div><div class="l">Active items</div></div>
      ${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<a class="card stat" href="#/list" data-type="${h(t)}"><div class="n">${n}</div><div class="l">${h(t)}${n > 1 && !/s$/.test(t) ? 's' : ''}</div></a>`).join('')}
      <div class="card stat"><div class="n">${money(invested)}</div><div class="l">Recorded purchase cost (active)</div></div>
      <div class="card stat"><div class="n">${svcYear.length}</div><div class="l">Services logged in ${yr}${svcYear.some(Boolean) ? ' - ' + money(svcYear.reduce((s, n) => s + n, 0)) : ''}</div></div>
    </div>
    <div class="grid cols-2">
      <div class="card"><h2>Needs attention</h2>
        ${al.length ? `<ul class="alert-list">${al.map((x) => `<li><span class="tag ${x.lvl}">${h(x.tag)}</span><div><a href="#/a/${x.a.id}">${h(label(x.a))}</a><div class="muted">${h(x.text)}</div></div></li>`).join('')}</ul>` : '<div class="empty">Nothing flagged.</div>'}
      </div>
      <div class="card"><h2>Recent service</h2>
        ${recent.length ? `<ul class="alert-list">${recent.map(({ a, m }) => `<li><span class="tag">${h(fmtDate(m.date))}</span><div><a href="#/a/${a.id}">${h(label(a))}</a><div class="muted">${h(m.description)}</div></div></li>`).join('')}</ul>` : '<div class="empty">No service logged yet.</div>'}
      </div>
    </div>
    ${noIns.length ? `<div class="card"><h2>No insurance on file</h2><p class="muted">Active items with the Insurance field blank. Fill it in, or enter "Not insured" to clear it from this list.</p>
      <div class="chips">${noIns.map((a) => `<a class="chip" href="#/a/${a.id}">${h(label(a))}</a>`).join('')}</div></div>` : ''}
  </div>`;
  document.querySelectorAll('[data-type]').forEach((el) => el.addEventListener('click', () => { S.filter.type = el.dataset.type; S.filter.status = 'Active'; }));
}

/* ---------------- inventory ---------------- */
function matches(a) {
  const f = S.filter;
  if (f.type !== 'All' && a.type !== f.type) return false;
  if (f.status === 'Active' && !active(a)) return false;
  if (f.status === 'Inactive' && active(a)) return false;
  if (f.q) {
    const hay = [label(a), a.type, a.serial, a.notes, a.insurance, ...Object.values(a.specs), ...a.maintenance.map((m) => m.description)].join(' ').toLowerCase();
    return f.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
  }
  return true;
}
function renderList() {
  const f = S.filter;
  const pool = assets().filter((a) => f.status === 'All' || (f.status === 'Active') === active(a));
  const typeCounts = {}; pool.forEach((a) => (typeCounts[a.type] = (typeCounts[a.type] || 0) + 1));
  const sorters = {
    type: (a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || (a.year || 0) - (b.year || 0),
    year: (a, b) => (b.year || 0) - (a.year || 0),
    name: (a, b) => label(a).localeCompare(label(b)),
    purchased: (a, b) => (b.purchaseDate || '').localeCompare(a.purchaseDate || ''),
  };
  const rows = assets().filter(matches).sort(sorters[f.sort]);
  $('#view').innerHTML = `
  <div class="toolbar">
    <input type="search" id="q" placeholder="Search make, model, serial, notes..." value="${h(f.q)}">
    <select id="st">${['Active', 'Inactive', 'All'].map((s) => `<option ${s === f.status ? 'selected' : ''} value="${s}">${s === 'Inactive' ? 'Sold / traded' : s}</option>`).join('')}</select>
    <span class="muted">${rows.length} shown</span>
  </div>
  <div class="chips" style="margin-bottom:.8rem">
    ${['All', ...TYPES.filter((t) => typeCounts[t])].map((t) => `<button class="chip ${t === f.type ? 'on' : ''}" data-t="${h(t)}">${h(t)}${t === 'All' ? '' : ' ' + typeCounts[t]}</button>`).join('')}
  </div>
  <div class="card table-wrap"><table>
    <thead><tr><th data-s="name">Item</th><th data-s="type">Type</th><th class="hide-sm">Serial / VIN</th><th class="hide-sm">Insurance</th><th class="hide-sm">Reg exp</th><th class="hide-sm" data-s="purchased">Purchased</th><th>Last service</th></tr></thead>
    <tbody>${rows.map((a) => { const p = a.parentId && byId(a.parentId), l = lastEntry(a); return `
      <tr class="click ${active(a) ? '' : 'inactive'}" data-id="${a.id}">
        <td><strong>${h(label(a))}</strong>${p ? `<span class="sub">on ${h(label(p))}</span>` : ''}${!active(a) ? ` <span class="tag">${h(a.status)}</span>` : ''}</td>
        <td>${h(a.type)}</td><td class="hide-sm mono">${h(a.serial)}</td><td class="hide-sm">${h(a.insurance)}</td>
        <td class="hide-sm">${regCell(a)}</td><td class="hide-sm">${h(fmtDate(a.purchaseDate))}${a.purchasePrice ? `<span class="sub">${money(a.purchasePrice)}</span>` : ''}</td>
        <td>${l ? `${h(fmtDate(l.date))}<span class="sub">${h(l.description)}</span>` : '<span class="muted">-</span>'}</td></tr>`; }).join('')}
    </tbody></table>${rows.length ? '' : '<div class="empty">No matches.</div>'}</div>`;
  const q = $('#q'); q.addEventListener('input', () => { f.q = q.value; const pos = q.selectionStart; renderList(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); });
  $('#st').addEventListener('change', (e) => { f.status = e.target.value; renderList(); });
  document.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => { f.type = b.dataset.t; renderList(); }));
  document.querySelectorAll('th[data-s]').forEach((th) => th.addEventListener('click', () => { f.sort = th.dataset.s; renderList(); }));
  document.querySelectorAll('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => (location.hash = '#/a/' + tr.dataset.id)));
}
function regCell(a) {
  if (!a.regExp) return '';
  if (!isISO(a.regExp)) return h(a.regExp);
  const d = daysUntil(a.regExp);
  return `${h(fmtDate(a.regExp))}${active(a) && d <= REG_WARN_DAYS ? ` <span class="tag ${d < 0 ? 'bad' : 'warn'}">${d < 0 ? 'expired' : 'soon'}</span>` : ''}`;
}

/* ---------------- asset detail ---------------- */
function renderAsset(a) {
  const parent = a.parentId && byId(a.parentId), kids = children(a);
  const log = [...a.maintenance].sort((x, y) => (y.open ? 1 : 0) - (x.open ? 1 : 0) || sortKey(y.date).localeCompare(sortKey(x.date)));
  const spend = a.maintenance.reduce((s, m) => s + (Number(m.cost) || 0), 0);
  const F = (k, v) => `<div><dt>${k}</dt><dd>${v || '<span class="muted">-</span>'}</dd></div>`;
  $('#view').innerHTML = `
  <div class="detail-head">
    <div><div class="muted">${h(a.type)}${parent ? ` on <a href="#/a/${parent.id}">${h(label(parent))}</a>` : ''}</div>
      <h1>${h(label(a))}</h1>
      <span class="tag ${active(a) ? 'ok' : ''}">${h(a.status)}</span></div>
    <div class="actions"><button class="btn" id="editA">Edit</button><button class="btn primary" id="logBtn">Log service</button></div>
  </div>
  <div class="grid">
    <div class="card"><dl class="fields">
      ${F(PLACE(a.type) ? 'Address / parcel #' : 'Serial / VIN / Lic #', a.serial ? `<span class="mono">${h(a.serial)}</span>` : '')}
      ${F('Insurance', h(a.insurance))}${F('Registration expires', regCell(a))}
      ${F('Purchased', h(fmtDate(a.purchaseDate)))}${F('Purchase price', money(a.purchasePrice))}
      ${F('Current miles / hours', a.meter ? `${h(a.meter)}${a.meterDate ? ` <span class="muted">as of ${h(fmtDate(a.meterDate))}</span>` : ''}` : '')}
      ${!active(a) || a.saleDate ? F('Sold / traded', h(fmtDate(a.saleDate)) + (a.salePrice ? ' - ' + money(a.salePrice) : '')) : ''}
      ${F('Service spend logged', spend ? money(spend) : '')}
      ${a.notes ? `<div style="grid-column:1/-1"><dt>Notes</dt><dd>${h(a.notes).replace(/\n/g, '<br>')}</dd></div>` : ''}
    </dl></div>

    <div class="grid cols-2">
      <div class="card">
        <div class="section-head"><h2>Specs &amp; parts</h2><button class="btn small" id="addSpec">+ Add</button></div>
        ${Object.keys(a.specs).length ? `<div class="kv">${Object.entries(a.specs).map(([k, v]) => `<div class="k">${h(k)}</div><div>${/^https?:\/\//.test(v) ? `<a href="${h(v)}" target="_blank" rel="noopener">${h(v.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40))}</a>` : h(v)}</div><div><button class="icon-btn" data-spec="${h(k)}" title="Edit">&#9998;</button></div>`).join('')}</div>` : '<div class="empty">Oil type, filters, plugs, tire sizes, belt numbers...</div>'}
      </div>
      <div class="card">
        <div class="section-head"><h2>Documents</h2><button class="btn small" id="addDoc">+ Upload</button></div>
        ${a.docs.length ? a.docs.map((d, i) => `<div class="doc-row"><span class="tag">${h(d.kind)}</span><a href="#" data-doc="${i}">${h(d.name)}</a><span class="muted">${Math.max(1, Math.round((d.size || 0) / 1024))} KB</span><button class="icon-btn" data-deldoc="${i}" title="Remove">&#10005;</button></div>`).join('') : '<div class="empty">Titles, registrations, receipts, manuals.</div>'}
      </div>
    </div>

    ${kids.length || ['Boat', 'Trailer', 'Property'].includes(a.type) ? `<div class="card"><div class="section-head"><h2>Attached</h2><button class="btn small" id="addKid">${a.type === 'Property' ? '+ Add building' : '+ Add motor / trailer'}</button></div>
      ${kids.length ? kids.map((k) => `<div class="doc-row"><span class="tag">${h(k.type)}</span><a href="#/a/${k.id}">${h(label(k))}</a><span class="muted mono">${h(k.serial)}</span></div>`).join('') : '<div class="empty">Nothing attached.</div>'}</div>` : ''}

    <div class="card">
      <div class="section-head"><h2>Service log</h2></div>
      ${log.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Work</th><th class="hide-sm">Miles / hrs</th><th>Next due</th><th class="hide-sm">Cost</th><th></th></tr></thead><tbody>
        ${log.map((m) => `<tr><td>${m.open ? '<span class="tag bad">To do</span>' : h(fmtDate(m.date))}</td>
          <td>${h(m.description)}${m.vendor ? `<span class="sub">${h(m.vendor)}</span>` : ''}${m.notes ? `<span class="sub">${h(m.notes)}</span>` : ''}</td>
          <td class="hide-sm">${h(m.meter)}</td><td>${h(m.nextDue)}${m.nextDueDate ? `<span class="sub">${h(fmtDate(m.nextDueDate))}</span>` : ''}</td>
          <td class="hide-sm">${money(m.cost)}</td><td><button class="icon-btn" data-log="${m.id}" title="Edit">&#9998;</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No service logged.</div>'}
    </div>
  </div>`;
  $('#editA').onclick = () => editAsset(a);
  $('#logBtn').onclick = () => editLog(a);
  $('#addSpec').onclick = () => editSpec(a);
  $('#addDoc').onclick = () => uploadDoc(a);
  if ($('#addKid')) $('#addKid').onclick = () => editAsset({ type: a.type === 'Property' ? 'Building' : 'Motor', status: 'Active', parentId: a.id }, true);
  document.querySelectorAll('[data-spec]').forEach((b) => (b.onclick = () => editSpec(a, b.dataset.spec)));
  document.querySelectorAll('[data-log]').forEach((b) => (b.onclick = () => editLog(a, a.maintenance.find((m) => m.id === b.dataset.log))));
  document.querySelectorAll('[data-doc]').forEach((l) => (l.onclick = (e) => { e.preventDefault(); openDoc(a.docs[l.dataset.doc]); }));
  document.querySelectorAll('[data-deldoc]').forEach((b) => (b.onclick = () => deleteDoc(a, Number(b.dataset.deldoc))));
}

/* ---------------- dialogs ---------------- */
function dialog(title, body, { onSave, onDelete, saveText = 'Save' } = {}) {
  const dlg = $('#dlg'), form = $('#dlgForm');
  form.innerHTML = `<h2>${h(title)}</h2>${body}<div class="dlg-actions">${onDelete ? '<button type="button" class="btn danger left" id="dDel">Delete</button>' : ''}<button type="button" class="btn" id="dCancel">Cancel</button><button type="submit" class="btn primary" id="dSave">${h(saveText)}</button></div>`;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const vals = Object.fromEntries(new FormData(form).entries());
    form.querySelectorAll('input[type=checkbox]').forEach((c) => (vals[c.name] = c.checked));
    $('#dSave').disabled = true;
    try { if ((await onSave(vals, form)) !== false) dlg.close(); } finally { if ($('#dSave')) $('#dSave').disabled = false; }
  };
  $('#dCancel').onclick = () => dlg.close();
  if (onDelete) $('#dDel').onclick = async () => { if (confirm('Delete this?')) { await onDelete(); dlg.close(); } };
  dlg.showModal();
  const first = form.querySelector('input:not([type=hidden]),select,textarea'); if (first) first.focus();
}
const inp = (name, lbl, val, attrs = '') => `<div ${attrs.includes('wide') ? 'class="wide"' : ''}><label>${lbl}</label><input name="${name}" value="${h(val)}" ${attrs.replace('wide', '')}></div>`;
const sel = (name, lbl, opts, val) => `<div><label>${lbl}</label><select name="${name}">${opts.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${h(v)}" ${String(v) === String(val ?? '') ? 'selected' : ''}>${h(t)}</option>`; }).join('')}</select></div>`;
const dateInp = (name, lbl, val, extra = '') => inp(name, lbl, val, (!val || isISO(val) ? 'type="date"' : '') + ' ' + extra);
const clean = (v) => (v === '' || v == null ? null : String(v).trim());

function editAsset(a, isNew = !a.id) {
  const parents = assets().filter((p) => p.id !== a.id && ['Boat', 'Truck', 'Car', 'ATV', 'Tractor', 'Trailer', 'Property', 'Building'].includes(p.type) && active(p));
  const types = TYPES.includes(a.type) || !a.type ? TYPES : [a.type, ...TYPES];
  dialog(isNew ? 'Add item' : 'Edit ' + label(a), `<div class="form-grid">
    ${sel('type', 'Type', types, a.type)}${sel('status', 'Status', STATUSES, a.status || 'Active')}
    ${inp('year', 'Year (built)', a.year, 'inputmode="numeric"')}${inp('make', 'Make / name', a.make, 'required')}
    ${inp('model', 'Model / description', a.model, 'wide required')}
    ${inp('serial', 'Serial / VIN / Lic # (or address / parcel # for property)', a.serial, 'wide')}
    ${inp('insurance', 'Insurance', a.insurance, 'list="insList"')}
    ${dateInp('regExp', 'Registration expires', a.regExp)}
    ${dateInp('purchaseDate', 'Purchase date', a.purchaseDate)}${inp('purchasePrice', 'Purchase price', a.purchasePrice, 'inputmode="decimal"')}
    ${inp('meter', 'Current miles / hours', a.meter, 'inputmode="numeric"')}${dateInp('meterDate', 'Reading date', a.meterDate)}
    ${dateInp('saleDate', 'Sold / traded date', a.saleDate)}${inp('salePrice', 'Sale price', a.salePrice, 'inputmode="decimal"')}
    ${sel('parentId', 'Mounted on / goes with / located at', [['', '-'], ...parents.map((p) => [p.id, label(p)])], a.parentId)}
    <div class="wide"><label>Notes</label><textarea name="notes">${h(a.notes)}</textarea></div>
    <datalist id="insList">${[...new Set(assets().map((x) => x.insurance).filter(Boolean))].map((i) => `<option value="${h(i)}">`).join('')}</datalist>
  </div>${!a.regExp || isISO(a.regExp) ? '' : '<p class="muted">Registration is free text ("Permanent"). Clear it to get a date picker.</p>'}`, {
    onSave: async (v) => {
      const prevMeter = a.meter;
      Object.assign(a, { type: v.type, status: v.status, year: v.year ? Number(v.year) || v.year : null, make: clean(v.make), model: clean(v.model),
        serial: clean(v.serial), insurance: clean(v.insurance), regExp: clean(v.regExp), purchaseDate: clean(v.purchaseDate),
        purchasePrice: v.purchasePrice ? Number(String(v.purchasePrice).replace(/[$,]/g, '')) : null, meter: clean(v.meter),
        meterDate: clean(v.meterDate) || (v.meter && v.meter !== prevMeter ? today() : a.meterDate || null),
        saleDate: clean(v.saleDate), salePrice: v.salePrice ? Number(String(v.salePrice).replace(/[$,]/g, '')) : null,
        parentId: v.parentId || null, notes: clean(v.notes) });
      if (isNew) { a.id = uid(); a.specs = {}; a.maintenance = []; a.docs = []; assets().push(a); }
      await save(`${isNew ? 'Add' : 'Edit'} ${label(a)}`);
      location.hash = '#/a/' + a.id; route();
    },
    onDelete: isNew ? null : async () => {
      if (a.docs.length && !confirm('This item has documents. They will stay in GitHub under docs/ but be unlinked. Continue?')) return;
      children(a).forEach((k) => (k.parentId = null));
      S.data.assets = assets().filter((x) => x !== a);
      await save(`Delete ${label(a)}`); location.hash = '#/list';
    },
  });
}

function editLog(a, m) {
  const isNew = !m; m = m || { date: today() };
  const prev = lastEntry(a);
  dialog(isNew ? 'Log service - ' + label(a) : 'Edit service entry', `<div class="form-grid">
    ${dateInp('date', 'Date', m.date)}
    ${inp('meter', 'Miles / hours at service', m.meter ?? (isNew ? a.meter : ''), 'inputmode="numeric"')}
    <div class="wide"><label>Work done</label><input name="description" value="${h(m.description)}" list="workList" required></div>
    ${inp('nextDue', 'Next due (text)', m.nextDue, 'placeholder="Spring 2027, 5000 miles..."')}
    ${dateInp('nextDueDate', 'Next due date (for reminders)', m.nextDueDate, 'type="date"')}
    ${inp('cost', 'Cost', m.cost, 'inputmode="decimal"')}${inp('vendor', 'Done by / vendor', m.vendor, 'placeholder="DIY, Halberg Marine..."')}
    <div class="wide"><label>Notes / parts used</label><textarea name="notes">${h(m.notes)}</textarea></div>
    <label class="check wide"><input type="checkbox" name="open" ${m.open ? 'checked' : ''}> Still to do (shows on dashboard until unchecked)</label>
    <datalist id="workList">${[...new Set(assets().flatMap((x) => x.maintenance.map((e) => e.description)).filter(Boolean))].slice(0, 80).map((d) => `<option value="${h(d)}">`).join('')}</datalist>
  </div>${isNew && prev ? `<p class="muted">Last: ${h(fmtDate(prev.date))} - ${h(prev.description)}${prev.nextDue ? ' (next due ' + h(prev.nextDue) + ')' : ''}</p>` : ''}`, {
    onSave: async (v) => {
      Object.assign(m, { date: v.open && !v.date ? null : clean(v.date), meter: clean(v.meter), description: clean(v.description), nextDue: clean(v.nextDue),
        nextDueDate: clean(v.nextDueDate), cost: v.cost ? Number(String(v.cost).replace(/[$,]/g, '')) : null, vendor: clean(v.vendor), notes: clean(v.notes), open: !!v.open || undefined });
      if (isNew) { m.id = uid(); a.maintenance.push(m); }
      if (m.meter && (!a.meter || num(m.meter) > num(a.meter))) { a.meter = m.meter; a.meterDate = m.date; }
      await save(`Service: ${label(a)} - ${m.description}`); route();
    },
    onDelete: isNew ? null : async () => { a.maintenance = a.maintenance.filter((x) => x !== m); await save(`Remove service entry: ${label(a)}`); route(); },
  });
}

function editSpec(a, key) {
  dialog(key ? 'Edit spec' : 'Add spec / part number', `<div class="form-grid">
    <div><label>Name</label><input name="k" value="${h(key)}" list="specList" required placeholder="Oil Filter"></div>
    <div><label>Value</label><input name="v" value="${h(key ? a.specs[key] : '')}" required placeholder="CH11955"></div>
    <datalist id="specList">${[...new Set(assets().flatMap((x) => Object.keys(x.specs)))].map((k) => `<option value="${h(k)}">`).join('')}</datalist></div>`, {
    onSave: async (v) => {
      const entries = Object.entries(a.specs).map(([k, val]) => (k === key ? [v.k.trim(), v.v.trim()] : [k, val]));
      if (!key) entries.push([v.k.trim(), v.v.trim()]);
      a.specs = Object.fromEntries(entries);
      await save(`Spec: ${label(a)} - ${v.k}`); route();
    },
    onDelete: key ? async () => { delete a.specs[key]; await save(`Remove spec: ${label(a)} - ${key}`); route(); } : null,
  });
}

/* ---------------- documents ---------------- */
function uploadDoc(a) {
  dialog('Upload document - ' + label(a), `<div class="form-grid">
    ${sel('kind', 'Kind', DOC_KINDS, 'Title')}
    <div class="wide"><label>File (PDF, image, etc. - 4 MB max)</label><input type="file" name="file" required accept=".pdf,image/*,.doc,.docx,.xls,.xlsx,.txt"></div>
    <p class="muted wide">Tip: phone camera photos are often over 4 MB. Scan to PDF or shrink first.</p></div>`, {
    saveText: 'Upload',
    onSave: async (v, form) => {
      const file = form.querySelector('input[type=file]').files[0];
      if (!file) return false;
      if (file.size > 4 * 1024 * 1024) { alert('That file is over 4 MB.'); return false; }
      $('#dSave').textContent = 'Uploading...';
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
      try {
        const out = await (await api('docs', { method: 'POST', body: JSON.stringify({ assetId: a.id, name: file.name, contentBase64: b64 }) })).json();
        a.docs.push({ kind: v.kind, name: file.name, path: out.path, size: file.size, added: today() });
        await save(`Doc: ${label(a)} - ${v.kind}`); route();
      } catch (e) { alert('Upload failed: ' + e.message); return false; }
    },
  });
}
async function openDoc(d) {
  const w = window.open('', '_blank');
  try {
    const blob = await (await api('docs?path=' + encodeURIComponent(d.path))).blob();
    // GitHub sends raw files as text/plain, so set the type from the file name
    const type = guessType(d.name);
    const url = URL.createObjectURL(new Blob([blob], { type }));
    if (type === 'application/octet-stream') { // can't preview: download with its real name
      if (w) w.close();
      const el = Object.assign(document.createElement('a'), { href: url, download: d.name }); document.body.appendChild(el); el.click(); el.remove();
    } else if (w) w.location = url; else location.href = url;
  } catch (e) { if (w) w.close(); alert('Could not open: ' + e.message); }
}
const guessType = (n) => ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', txt: 'text/plain', csv: 'text/csv' }[n.split('.').pop().toLowerCase()] || 'application/octet-stream');
async function deleteDoc(a, i) {
  const d = a.docs[i];
  if (!confirm(`Remove ${d.name}? (It stays recoverable in GitHub history.)`)) return;
  try { await api('docs?path=' + encodeURIComponent(d.path), { method: 'DELETE' }); } catch (e) { if (!confirm('Could not delete the file (' + e.message + '). Unlink it anyway?')) return; }
  a.docs.splice(i, 1); await save(`Remove doc: ${label(a)} - ${d.name}`); route();
}

/* ---------------- export ---------------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const el = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.appendChild(el); el.click(); el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCSV() {
  const cols = ['status', 'type', 'year', 'make', 'model', 'serial', 'purchaseDate', 'purchasePrice', 'insurance', 'regExp', 'meter', 'saleDate', 'salePrice', 'notes'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [[...cols, 'mountedOn', 'lastService', 'lastServiceDate', 'specs'].join(',')];
  for (const a of assets()) { const l = lastEntry(a), p = a.parentId && byId(a.parentId);
    lines.push([...cols.map((c) => q(a[c])), q(p ? label(p) : ''), q(l?.description), q(l?.date), q(Object.entries(a.specs).map(([k, v]) => `${k}: ${v}`).join('; '))].join(',')); }
  download(`garage-${today()}.csv`, lines.join('\r\n'), 'text/csv');
}

/* ---------------- top bar ---------------- */
$('#addBtn').onclick = () => editAsset({ status: 'Active', type: S.filter.type !== 'All' ? S.filter.type : 'Car' }, true);
$('#menuBtn').onclick = (e) => { e.stopPropagation(); $('#menu').classList.toggle('hidden'); };
document.addEventListener('click', () => $('#menu').classList.add('hidden'));
$('#menu').onclick = async (e) => {
  const act = e.target.dataset.act;
  if (act === 'csv') exportCSV();
  if (act === 'json') download(`garage-backup-${today()}.json`, JSON.stringify(S.data, null, 2), 'application/json');
  if (act === 'reload') { await load(); route(); }
  if (act === 'logout') logout();
};

start();
