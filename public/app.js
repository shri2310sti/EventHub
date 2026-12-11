/* EventHub frontend: plain JS single-page app.
   Organizer screens use hash routes (#/dashboard ...). Public pages live at /event/:slug. */
const app = document.getElementById('app');
const g = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const set = (o, p, v) => { const ks = p.split('.'), l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };
const FONTS = ['system-ui,sans-serif', 'Georgia,serif', 'Courier New,monospace', 'Trebuchet MS,sans-serif'];
const TYPES = { about: 'About the Event', schedule: 'Event Schedule', speakers: 'Speakers / Guests', sponsors: 'Sponsors', venue: 'Venue Details', faqs: 'FAQs', contact: 'Contact Information' };
const ITEMS = { schedule: ['Time / session', 'Details'], speakers: ['Name', 'Bio'], sponsors: ['Sponsor', 'About'], faqs: ['Question', 'Answer'] };
const PRESETS = { 'College / University': ['TEXT'], 'Course / Branch': ['TEXT'], 'Year of study': ['SELECT', ['1st', '2nd', '3rd', '4th']], Company: ['TEXT'], Designation: ['TEXT'], Age: ['NUMBER'], Gender: ['RADIO', ['Male', 'Female', 'Other']], Address: ['TEXTAREA'], Phone: ['PHONE'], 'Resume / document': ['FILE'], 'Custom field': ['TEXT'] };
const FTYPES = { FILE: 'File upload', TEXT: 'Short text', TEXTAREA: 'Long text', EMAIL: 'Email', PHONE: 'Phone', NUMBER: 'Number', SELECT: 'Dropdown', RADIO: 'Radio', CHECKBOX: 'Checkbox', DATE: 'Date' };

let S = null, ME = null, E = null, D = () => {}, A = {};   // S = object currently being edited, A = click actions, D = redraw

async function api(url, o = {}) {
  const opt = { method: o.method || (o.body ? 'POST' : 'GET'), headers: {} };
  if (o.body instanceof FormData) opt.body = o.body;
  else if (o.body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(o.body); }
  const r = await fetch(url, opt), d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
  return d;
}
function toast(m, err) {
  const t = document.createElement('div'); t.className = 't' + (err ? ' err' : ''); t.textContent = m;
  g('toast').append(t); setTimeout(() => t.remove(), 3500);
}
const loading = () => app.innerHTML = '<div class="center muted">Loading…</div>';
const bind = (root = app) => root.querySelectorAll('[data-k]').forEach(el =>
  el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input',
    () => set(S, el.dataset.k, el.type === 'checkbox' ? el.checked : el.value)));
const inp = (l, p, a = '') => `<label>${l}<input data-k="${p}" value="${esc(get(S, p))}" ${a}></label>`;
const area = (l, p, a = '') => `<label>${l}<textarea data-k="${p}" ${a}>${esc(get(S, p))}</textarea></label>`;
const sel = (l, p, opts) => `<label>${l}<select data-k="${p}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${get(S, p) == v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const stat = (l, v) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
const save = async (url, body, msg = 'Saved') => { try { await api(url, { method: 'PUT', body }); toast(msg); return true; } catch (x) { toast(x.message, 1); } };
function modal(h) { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="card">${h}<p><button class="btn" data-a="closeModal">Close</button></p></div>`; document.body.append(m); }

document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) A[b.dataset.a]?.(b.dataset, b); });
document.addEventListener('change', async e => {            // image uploads
  const k = e.target.dataset.up; if (!k || !e.target.files[0]) return;
  const fd = new FormData(); fd.append('file', e.target.files[0]);
  try { S[k] = (await api('/api/upload', { body: fd })).url; D(); } catch (x) { toast(x.message, 1); }
});
let DG = null;
document.addEventListener('dragstart', e => { const h = e.target.closest?.('[data-dg]'); if (h) { DG = { l: h.dataset.dg, i: +h.dataset.i }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'x'); } });
document.addEventListener('dragover', e => { if (DG && e.target.closest?.('[data-dz]')) e.preventDefault(); });
document.addEventListener('drop', e => {
  const z = e.target.closest?.('[data-dz]'); if (!DG || !z || z.dataset.dz !== DG.l) return;
  e.preventDefault(); const list = S[DG.l], [m] = list.splice(DG.i, 1); list.splice(+z.dataset.i, 0, m); DG = null; D();
});
document.addEventListener('change', async e => {            // gallery uploads (multiple)
  if (e.target.dataset.gal === undefined) return;
  try { for (const f of [...e.target.files]) { if (S.gallery.length >= 8) break; const fd = new FormData(); fd.append('file', f); S.gallery.push((await api('/api/upload', { body: fd })).url); } D(); } catch (x) { toast(x.message, 1); }
});
A.rmGal = d => { S.gallery.splice(+d.i, 1); D(); };
A.print = () => window.print();
A.closeModal = () => document.querySelector('.modal')?.remove();
A.logout = async () => { await api('/api/auth/logout', { method: 'POST' }); ME = null; location.hash = ''; route(); };

function shell(inner) {
  app.innerHTML = `<header class="nav"><a class="brand" href="#/dashboard">EventHub</a><nav><a href="#/dashboard">Dashboard</a><a href="#/new">New event</a><button class="link" data-a="logout">Log out (${esc(ME.name)})</button></nav></header><main class="wrap">${inner}</main>`;
}

/* ---------- routing ---------- */
async function route() {
  if (location.pathname.startsWith('/event/')) return publicView(location.pathname.split('/')[2]);
  loading();
  try {
    ME = await api('/api/me').catch(() => null);
    if (!ME) return authView();
    if (ME.role === 'admin') return adminView();
    const [r, id, tab] = location.hash.slice(2).split('/');
    if (r === 'new') return newView();
    if (r === 'manage') return manageView(id, tab || 'overview');
    if (r === 'preview') return previewView(id);
    return dashView();
  } catch (x) { app.innerHTML = `<div class="wrap"><div class="card">${esc(x.message)} <a href="#/dashboard">Back to dashboard</a></div></div>`; }
}
addEventListener('hashchange', () => { if (!location.pathname.startsWith('/event/')) route(); });

/* ---------- auth ---------- */
function authView(mode = 'login') {
  const su = mode === 'signup';
  app.innerHTML = `<div class="card auth"><h1>${su ? 'Create your organization account' : 'Log in to EventHub'}</h1>
  <form id="af">${su ? `<label>Organization name<input name="name" required minlength="2"></label>` : ''}
  <label>Email<input name="email" type="email" required></label>
  ${su ? `<label>Phone<input name="phone" type="tel" required pattern="\\+?[0-9\\s\\-]{7,15}" title="7-15 digits"></label>` : ''}
  <label>Password<input name="password" type="password" required minlength="${su ? 8 : 1}"></label>
  ${su ? `<label>Description<textarea name="description" maxlength="1000"></textarea></label><label>Logo<input name="logo" type="file" accept="image/*"></label>` : ''}
  <button class="btn" style="width:100%">${su ? 'Create account' : 'Log in'}</button></form>
  <p class="muted">${su ? 'Already registered?' : 'New here?'} <a href="#" data-a="toggle">${su ? 'Log in' : 'Create an account'}</a></p></div>`;
  A.toggle = () => authView(su ? 'login' : 'signup');
  g('af').onsubmit = async e => {
    e.preventDefault(); const b = e.submitter; b.disabled = true;
    try {
      const fd = new FormData(e.target);
      await api(su ? '/api/auth/signup' : '/api/auth/login', { body: su ? fd : Object.fromEntries(fd) });
      location.hash = '#/dashboard'; route();
    } catch (x) { toast(x.message, 1); b.disabled = false; }
  };
}

/* ---------- dashboard ---------- */
async function dashView() {
  const d = await api('/api/dashboard');
  const list = (a, empty) => a.length ? a.map(e => `<a class="row" href="#/manage/${e.id}"><b>${esc(e.name)}</b><span class="muted">${e.date} · ${e.regs} registrations</span><span class="badge ${e.status}">${e.status}</span></a>`).join('') : `<p class="muted">${empty}</p>`;
  shell(`<div class="head"><h1>Dashboard</h1><a class="btn" href="#/new">+ Create event</a></div>
  <div class="stats">${stat('Total events', d.total)}${stat('Active events', d.active)}${stat('Total registrations', d.registrations)}</div>
  <div class="grid2"><section class="card"><h3>Upcoming events</h3>${list(d.upcoming, 'No upcoming events. Create one to get started.')}</section>
  <section class="card"><h3>Past events</h3>${list(d.past, 'No past events yet.')}</section></div>
  <section class="card scroll"><h3>Recent registrations</h3>${d.recent.length ? `<table><tr><th>Name</th><th>Email</th><th>Event</th><th>When</th></tr>${d.recent.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td><a href="#/manage/${r.event_id}/participants">${esc(r.event)}</a></td><td>${r.created}</td></tr>`).join('')}</table>` : '<p class="muted">No registrations yet. Publish an event and share its link.</p>'}</section>`);
}

/* ---------- create event (3-step flow) + shared detail fields ---------- */
const basics = () => `${inp('Event name', 'name', 'required')}${inp('Category (e.g. Tech, Cultural, Workshop)', 'category', 'required')}${area('Description', 'description', 'required')}
<div class="g3">${inp('Date', 'date', 'type="date" required')}${inp('Start time', 'start_time', 'type="time" required')}${inp('End time', 'end_time', 'type="time" required')}</div>
<div class="g2">${sel('Mode', 'mode', [['OFFLINE', 'Offline'], ['ONLINE', 'Online']])}${inp('Venue / meeting link', 'venue')}</div>`;
const media = k => `<label>${k === 'banner' ? 'Event banner' : 'Event logo'}<input type="file" accept="image/*" data-up="${k}"></label>${S[k] ? `<img class="thumb" src="${esc(S[k])}" alt="">` : ''}`;
const organizer = () => `<div class="g2">${inp('Organizer name', 'organizer', 'required')}${inp('Contact email', 'contact_email', 'type="email" required')}</div>${inp('Contact phone', 'contact_phone', 'type="tel"')}<div class="g2"><div>${media('banner')}</div><div>${media('logo')}</div></div>`;

function newView() {
  S = { name: '', description: '', category: '', date: '', start_time: '', end_time: '', mode: 'OFFLINE', venue: '', organizer: ME.name, contact_email: ME.email, contact_phone: '', banner: null, logo: null };
  let step = 1;
  const need = [['name', 'category', 'description', 'date', 'start_time', 'end_time'], ['organizer', 'contact_email']];
  D = () => {
    shell(`<h1>Create event</h1><div class="steps">${['Basics', 'Organizer & media', 'Review'].map((s, i) => `<span class="${step === i + 1 ? 'on' : ''}">${i + 1}. ${s}</span>`).join('')}</div>
    <div class="card">${step === 1 ? basics() : step === 2 ? organizer() : `<h3>${esc(S.name)}</h3><p class="muted">${S.date} · ${S.start_time}-${S.end_time} · ${S.mode === 'ONLINE' ? 'Online' : esc(S.venue || 'Venue TBA')}</p><p class="pre">${esc(S.description)}</p><p>Organizer: ${esc(S.organizer)} (${esc(S.contact_email)})</p><p class="muted">Next you'll build the landing page, registration form and tickets.</p>`}
    <div class="actions">${step > 1 ? '<button class="btn ghost" data-a="back">Back</button>' : ''}<button class="btn" data-a="next">${step === 3 ? 'Create event' : 'Next'}</button></div></div>`);
    bind();
  };
  A.back = () => { step--; D(); };
  A.next = async () => {
    if (step < 3) { const miss = need[step - 1].find(k => !S[k]?.trim()); if (miss) return toast(`${miss.replace('_', ' ')} is required`, 1); step++; return D(); }
    try { const r = await api('/api/events', { body: S }); toast('Event created'); location.hash = `#/manage/${r.id}/page`; } catch (x) { toast(x.message, 1); }
  };
  D();
}

/* ---------- manage event ---------- */
const TABS = ['overview', 'participants', 'details', 'page', 'form', 'tickets'];
const T = {};
const $tab = h => { g('tab').innerHTML = h; bind(g('tab')); };
async function manageView(id, tab) {
  E = await api('/api/events/' + id); S = E;
  const st = E.status, b = (s, t, c = '') => `<button class="btn sm ${c}" data-a="status" data-s="${s}">${t}</button>`;
  shell(`<div class="head"><div><h1 style="margin:0">${esc(E.name)} <span class="badge ${st}">${st}</span>${E.takedown ? ' <span class="badge CANCELLED">TAKEN DOWN BY ADMIN</span>' : ''}</h1>
  ${st === 'PUBLISHED' || st === 'CLOSED' ? `<a href="/event/${E.slug}" target="_blank">${location.origin}/event/${esc(E.slug)}</a>` : '<span class="muted">Not public yet. Publish to get a link.</span>'}</div>
  <div class="acts"><a class="btn sm ghost" href="#/preview/${E.id}">Preview</a>
  ${st === 'DRAFT' ? b('PUBLISHED', 'Publish') : ''}${st === 'PUBLISHED' ? b('CLOSED', 'Close registrations', 'ghost') + b('DRAFT', 'Unpublish', 'ghost') : ''}${st === 'CLOSED' ? b('PUBLISHED', 'Reopen') + b('DRAFT', 'Unpublish', 'ghost') : ''}
  ${st === 'CANCELLED' ? b('DRAFT', 'Restore', 'ghost') : b('CANCELLED', 'Cancel event', 'ghost')}<button class="btn sm red" data-a="del">Delete</button></div></div>
  <div class="tabs">${TABS.map(t => `<a class="${t === tab ? 'on' : ''}" href="#/manage/${id}/${t}">${t[0].toUpperCase() + t.slice(1)}</a>`).join('')}</div><div id="tab"></div>`);
  T[tab] ? T[tab]() : T.overview();
}
A.status = async d => { try { await api(`/api/events/${E.id}/status`, { body: { status: d.s } }); toast('Status updated'); manageView(E.id, location.hash.split('/')[3] || 'overview'); } catch (x) { toast(x.message, 1); } };
A.del = async () => { if (!confirm('Delete this event and all its registrations? This cannot be undone.')) return; await api('/api/events/' + E.id, { method: 'DELETE' }); toast('Event deleted'); location.hash = '#/dashboard'; };

T.overview = () => {
  const sold = E.tickets.reduce((a, t) => a + t.sold, 0), qty = E.tickets.reduce((a, t) => a + t.quantity, 0);
  const rem = Math.max(0, Math.min(E.max_regs ? E.max_regs - sold : Infinity, qty - sold));
  $tab(`<div class="stats">${stat('Total registrations', sold)}${stat('Seats remaining', rem === Infinity ? 'Unlimited' : rem)}${stat('Ticket categories', E.tickets.length)}</div>
  <div class="card scroll"><h3>Registrations per ticket category</h3>${E.tickets.length ? `<table><tr><th>Category</th><th>Registered</th><th>Capacity</th><th>Remaining</th></tr>${E.tickets.map(t => `<tr><td>${esc(t.name)}</td><td>${t.sold}</td><td>${t.quantity}</td><td>${t.quantity - t.sold}</td></tr>`).join('')}</table>` : '<p class="muted">No ticket categories yet. Add them in the Tickets tab.</p>'}</div><div class="card"><h3>Registrations over time</h3><div id="chart" class="muted">Loading…</div></div>`);
  chartLoad();
};

let P = {}, REGS = [];
T.participants = () => {
  $tab(`<div class="card"><div class="g4"><label>Search<input id="pq" placeholder="Name, email or phone"></label>
  <label>Ticket<select id="pt"><option value="">All</option>${E.tickets.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
  <label>Registered from<input type="date" id="pf"></label><label>Registered to<input type="date" id="pto"></label></div>
  <a id="exp" class="btn ghost sm">Export CSV</a></div><div class="card scroll" id="tbl"></div>`);
  let tm; const go = () => { clearTimeout(tm); tm = setTimeout(loadRegs, 250); };
  ['pq', 'pt', 'pf', 'pto'].forEach(i => g(i).addEventListener('input', go));
  loadRegs();
};
async function loadRegs() {
  P = { q: g('pq').value, ticket: g('pt').value, from: g('pf').value, to: g('pto').value };
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(P).filter(([, v]) => v))).toString();
  g('exp').href = `/api/events/${E.id}/export.csv?${qs}`; g('tbl').innerHTML = '<p class="muted">Loading…</p>';
  try {
    REGS = await api(`/api/events/${E.id}/regs?${qs}`);
    g('tbl').innerHTML = REGS.length ? `<table><tr><th>ID</th><th>Name</th><th>Email</th><th>Phone</th><th>Ticket</th><th>Registered</th><th></th></tr>${REGS.map((r, i) => `<tr><td>${r.code}</td><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${esc(r.phone || '')}</td><td>${esc(r.ticket)}</td><td>${r.created}</td><td><button class="btn sm ghost" data-a="viewReg" data-i="${i}">Details</button></td></tr>`).join('')}</table>` : '<p class="muted">No participants match. Share your event link to get registrations.</p>';
  } catch (x) { g('tbl').innerHTML = `<p>${esc(x.message)}</p>`; }
}
A.viewReg = d => { const r = REGS[d.i]; modal(`<h3>${esc(r.name)}</h3><p class="muted">${r.code} · ${esc(r.ticket)} · ${r.created}</p><p>Email: ${esc(r.email)}<br>Phone: ${esc(r.phone || '-')}</p>${Object.entries(r.answers).map(([k, v]) => `<p><b>${esc(k)}</b><br>${typeof v === 'string' && v.startsWith('/uploads/') ? `<a href="${esc(v)}" target="_blank" rel="noopener">View file</a>` : esc(Array.isArray(v) ? v.join(', ') : v)}</p>`).join('')}`); };

T.details = () => {
  D = () => { $tab(`<div class="card">${basics()}${organizer()}<button class="btn" data-a="saveDetails">Save changes</button></div>`); };
  A.saveDetails = () => save(`/api/events/${E.id}`, S);
  D();
};

T.page = () => {
  S.theme = S.theme || {}; S.gallery = S.gallery || [];
  const itemsEd = (s, i) => ITEMS[s.type] ? (s.items || []).map((it, j) => `<div class="itm">${inp(ITEMS[s.type][0], `sections.${i}.items.${j}.title`)}${inp(ITEMS[s.type][1], `sections.${i}.items.${j}.text`)}<button class="btn sm red" style="margin-bottom:12px" data-a="rmItem" data-i="${i}" data-j="${j}">Remove</button></div>`).join('') + `<button class="btn sm ghost" data-a="addItem" data-i="${i}">+ Add entry</button>` : '';
  D = () => {
    $tab(`<div class="card"><h3>Look and feel</h3><p class="muted">Template: Classic (banner hero, stacked sections, registration at the bottom).</p>
    <div class="g2">${inp('Page headline (defaults to event name)', 'theme.hero_title')}${inp('Tagline', 'theme.tagline')}</div>
    <div class="g3">${sel('Template', 'theme.template', [['classic', 'Classic'], ['minimal', 'Minimal'], ['dark', 'Dark']])}${inp('Accent color', 'theme.color', 'type="color"')}${sel('Font', 'theme.font', FONTS.map(f => [f, f.split(',')[0]]))}</div>
    ${inp('Promo video link (optional)', 'video', 'type="url" placeholder="https://..."')}
    <label>Event photos (up to 8)<input type="file" accept="image/*" multiple data-gal></label>
    <div class="acts">${(S.gallery || []).map((u, i) => `<span><img class="thumb" src="${esc(u)}" alt=""><button class="btn sm red" data-a="rmGal" data-i="${i}">Remove</button></span>`).join('')}</div>
    <div class="g2"><div>${media('banner')}</div><div>${media('logo')}</div></div></div>
    <div class="card"><h3>Sections</h3>${S.sections.map((s, i) => `<div class="sec" data-dz="sections" data-i="${i}"><div class="head"><b><span class="grip" draggable="true" data-dg="sections" data-i="${i}" title="Drag to reorder">⠿</span> ${TYPES[s.type]}</b><span class="acts"><button class="btn sm ghost" data-a="mv" data-i="${i}" data-d="-1" aria-label="Move up">↑</button><button class="btn sm ghost" data-a="mv" data-i="${i}" data-d="1" aria-label="Move down">↓</button><button class="btn sm red" data-a="rmSec" data-i="${i}">Remove</button></span></div>
    ${inp('Heading', `sections.${i}.title`)}${area('Text', `sections.${i}.body`)}${itemsEd(s, i)}</div>`).join('') || '<p class="muted">No sections yet. Add one below.</p>'}
    <div class="acts"><select id="nt" style="width:auto">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button class="btn ghost" data-a="addSec">+ Add section</button></div></div>
    <div class="acts"><button class="btn" data-a="savePage">Save page</button><a class="btn ghost" href="#/preview/${E.id}">Preview</a></div><p class="muted">Save before previewing.</p>`);
  };
  A.mv = d => { const i = +d.i, j = i + +d.d; if (j < 0 || j >= S.sections.length) return; [S.sections[i], S.sections[j]] = [S.sections[j], S.sections[i]]; D(); };
  A.rmSec = d => { S.sections.splice(+d.i, 1); D(); };
  A.addSec = () => { const t = g('nt').value; S.sections.push({ type: t, title: TYPES[t], body: '', items: [] }); D(); };
  A.addItem = d => { (S.sections[+d.i].items ||= []).push({ title: '', text: '' }); D(); };
  A.rmItem = d => { S.sections[+d.i].items.splice(+d.j, 1); D(); };
  A.savePage = async () => { if (await save(`/api/events/${E.id}/page`, { theme: S.theme, sections: S.sections, gallery: S.gallery, video: S.video })) save(`/api/events/${E.id}`, { banner: S.banner, logo: S.logo }, 'Page saved'); };
  D();
};

T.form = () => {
  S.fields.forEach(f => { f.opt ??= f.options.join('\n'); f.rules ??= {}; });
  D = () => {
    $tab(`<div class="card"><h3>Registration form</h3><p class="muted">Name and email are always collected. Add anything else you need below.</p>
    ${S.fields.map((f, i) => `<div class="sec" data-dz="fields" data-i="${i}"><div class="acts"><span class="grip" draggable="true" data-dg="fields" data-i="${i}" title="Drag to reorder">⠿ drag</span></div><div class="g3">${inp('Label', `fields.${i}.label`)}${sel('Type', `fields.${i}.type`, Object.entries(FTYPES))}<label><br><input type="checkbox" data-k="fields.${i}.required" ${f.required ? 'checked' : ''}> Required</label></div>
    ${['SELECT', 'RADIO', 'CHECKBOX'].includes(f.type) ? area('Options (one per line)', `fields.${i}.opt`) : ''}
    ${['TEXT', 'TEXTAREA', 'NUMBER'].includes(f.type) ? `<div class="g2">${inp(f.type === 'NUMBER' ? 'Min value (optional)' : 'Min length (optional)', `fields.${i}.rules.min`, 'type="number"')}${inp(f.type === 'NUMBER' ? 'Max value (optional)' : 'Max length (optional)', `fields.${i}.rules.max`, 'type="number"')}</div>` : ''}
    <div class="acts"><button class="btn sm ghost" data-a="fmv" data-i="${i}" data-d="-1" aria-label="Move up">↑</button><button class="btn sm ghost" data-a="fmv" data-i="${i}" data-d="1" aria-label="Move down">↓</button><button class="btn sm red" data-a="frm" data-i="${i}">Remove</button></div></div>`).join('') || '<p class="muted">No extra fields. Only name and email will be collected.</p>'}
    <div class="acts"><select id="fp" style="width:auto">${Object.keys(PRESETS).map(k => `<option>${k}</option>`).join('')}</select><button class="btn ghost" data-a="fadd">+ Add field</button></div></div>
    <button class="btn" data-a="fsave">Save form</button>`);
  };
  A.fmv = d => { const i = +d.i, j = i + +d.d; if (j < 0 || j >= S.fields.length) return; [S.fields[i], S.fields[j]] = [S.fields[j], S.fields[i]]; D(); };
  A.frm = d => { S.fields.splice(+d.i, 1); D(); };
  A.fadd = () => { const k = g('fp').value, [type, o = []] = PRESETS[k]; S.fields.push({ label: k === 'Custom field' ? '' : k, type, required: false, options: o, opt: o.join('\n'), rules: {} }); D(); };
  A.fsave = () => save(`/api/events/${E.id}/form`, { fields: S.fields.map(f => ({ label: f.label, type: f.type, required: f.required, options: (f.opt || '').split('\n'), rules: f.rules })) }, 'Form saved');
  D();
};

T.tickets = () => {
  D = () => {
    $tab(`<div class="card"><h3>Ticket categories</h3><p class="muted">Registration is free. Categories decide who can register and how many seats each has.</p>
    ${S.tickets.map((t, i) => `<div class="g3">${inp('Category name', `tickets.${i}.name`)}${inp('Quantity', `tickets.${i}.quantity`, 'type="number" min="1"')}<div><br>${t.sold ? `<span class="muted">${t.sold} registered</span>` : `<button class="btn sm red" data-a="trm" data-i="${i}">Remove</button>`}</div></div>`).join('')}
    <button class="btn ghost sm" data-a="tadd">+ Add category</button></div>
    <div class="card"><h3>Limits and dates</h3><div class="g3">${inp('Max registrations for the event (blank = no limit)', 'max_regs', 'type="number" min="1"')}${inp('Registration opens', 'reg_start', 'type="datetime-local"')}${inp('Registration closes', 'reg_end', 'type="datetime-local"')}</div></div>
    <button class="btn" data-a="tsave">Save tickets</button>`);
  };
  A.trm = d => { S.tickets.splice(+d.i, 1); D(); };
  A.tadd = () => { S.tickets.push({ name: '', quantity: 50, sold: 0 }); D(); };
  A.tsave = async () => {
    if (await save(`/api/events/${E.id}/tickets`, { tickets: S.tickets.map(({ id, name, quantity }) => ({ id, name, quantity })) }, 'Tickets saved'))
      await save(`/api/events/${E.id}`, { max_regs: S.max_regs, reg_start: S.reg_start, reg_end: S.reg_end }, 'Tickets and limits saved');
    manageView(E.id, 'tickets');
  };
  D();
};

async function chartLoad() {
  try {
    const rows = await api(`/api/events/${E.id}/timeline`), el = g('chart'); if (!el) return;
    if (!rows.length) return el.textContent = 'No registrations yet.';
    const mx = Math.max(...rows.map(r => r.count)), w = Math.max(300, rows.length * 46);
    el.innerHTML = `<div class="scroll"><svg viewBox="0 0 ${w} 180" width="${w}" height="180" role="img" aria-label="Registrations per day">${rows.map((r, i) => { const h = Math.round(r.count / mx * 110), x = i * 46; return `<rect x="${x + 8}" y="${140 - h}" width="30" height="${h}" fill="var(--c)" rx="3"/><text x="${x + 23}" y="${134 - h}" font-size="11" text-anchor="middle">${r.count}</text><text x="${x + 23}" y="160" font-size="10" text-anchor="middle" fill="#68716d">${r.day.slice(5)}</text>`; }).join('')}</svg></div>`;
  } catch { /* chart is optional */ }
}

/* ---------- admin ---------- */
async function adminView() {
  const d = await api('/api/admin/overview');
  app.innerHTML = `<header class="nav"><span class="brand">EventHub Admin</span><nav><button class="link" data-a="logout">Log out</button></nav></header><main class="wrap"><h1>Platform overview</h1>
  <div class="stats">${stat('Organizations', d.totals.orgs)}${stat('Events', d.totals.events)}${stat('Total registrations', d.totals.registrations)}</div>
  <section class="card scroll"><h3>Organizations</h3>${d.orgs.length ? `<table><tr><th>Name</th><th>Email</th><th>Phone</th><th>Events</th><th>Status</th><th></th></tr>${d.orgs.map(o => `<tr><td>${esc(o.name)}</td><td>${esc(o.email)}</td><td>${esc(o.phone)}</td><td>${o.events}</td><td><span class="badge ${o.active ? 'PUBLISHED' : 'CANCELLED'}">${o.active ? 'ACTIVE' : 'DEACTIVATED'}</span></td><td><button class="btn sm ${o.active ? 'red' : ''}" data-a="orgToggle" data-id="${o.id}" data-on="${o.active ? 0 : 1}">${o.active ? 'Deactivate' : 'Activate'}</button></td></tr>`).join('')}</table>` : '<p class="muted">No organizations have signed up yet.</p>'}</section>
  <section class="card scroll"><h3>Events</h3>${d.events.length ? `<table><tr><th>Event</th><th>Organization</th><th>Date</th><th>Registrations</th><th>Status</th><th></th></tr>${d.events.map(e => `<tr><td>${['PUBLISHED', 'CLOSED'].includes(e.status) && !e.takedown ? `<a href="/event/${esc(e.slug)}" target="_blank">${esc(e.name)}</a>` : esc(e.name)}</td><td>${esc(e.org)}</td><td>${e.date}</td><td>${e.regs}</td><td><span class="badge ${e.takedown ? 'CANCELLED' : e.status}">${e.takedown ? 'TAKEN DOWN' : e.status}</span></td><td><button class="btn sm ${e.takedown ? '' : 'red'}" data-a="evTake" data-id="${e.id}" data-on="${e.takedown ? 0 : 1}">${e.takedown ? 'Restore' : 'Take down'}</button></td></tr>`).join('')}</table>` : '<p class="muted">No events yet.</p>'}</section></main>`;
}
A.orgToggle = async d => { try { await api(`/api/admin/orgs/${d.id}/active`, { method: 'PUT', body: { active: d.on === '1' } }); toast('Updated'); adminView(); } catch (x) { toast(x.message, 1); } };
A.evTake = async d => { if (d.on === '1' && !confirm('Take this event offline for everyone?')) return; try { await api(`/api/admin/events/${d.id}/takedown`, { method: 'PUT', body: { takedown: d.on === '1' } }); toast('Updated'); adminView(); } catch (x) { toast(x.message, 1); } };

async function previewView(id) {
  const ev = await api('/api/events/' + id);
  app.innerHTML = `<div class="pv">Preview, nothing here is public or submittable. <a href="#/manage/${id}/page">Back to editor</a></div>` + landing(ev, true);
}

/* ---------- landing page (used by preview and public page) ---------- */
function landing(ev, pv) {
  const t = ev.theme || {}, c = /^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#2f5d50', font = FONTS.includes(t.font) ? t.font : FONTS[0];
  const chips = [ev.date, `${ev.start_time}-${ev.end_time}`, ev.mode === 'ONLINE' ? 'Online' : ev.venue, ev.remaining != null ? `${ev.remaining} seats left` : ''].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
  const secs = (ev.sections || []).map(s => `<section class="lsec"><h2>${esc(s.title || TYPES[s.type])}</h2>${s.body ? `<p class="pre">${esc(s.body)}</p>` : ''}
  ${s.type === 'venue' ? `<p>${ev.mode === 'ONLINE' ? 'Online event. ' : ''}${esc(ev.venue || '')}</p>` : ''}
  ${s.type === 'contact' ? `<p>${esc(ev.organizer)}: <a href="mailto:${esc(ev.contact_email)}">${esc(ev.contact_email)}</a> ${esc(ev.contact_phone || '')}</p>` : ''}
  ${(s.items || []).length ? `<div class="items">${s.items.map(i => `<div class="item"><b>${esc(i.title)}</b><p class="pre">${esc(i.text)}</p></div>`).join('')}</div>` : ''}</section>`).join('');
  const tp = ['classic', 'minimal', 'dark'].includes(t.template) ? t.template : 'classic';
  const extra = `${(ev.gallery || []).length ? `<section class="lsec"><h2>Gallery</h2><div class="gal">${ev.gallery.map(u => `<img src="${esc(u)}" alt="Event photo">`).join('')}</div></section>` : ''}${ev.video && /^https?:\/\//.test(ev.video) ? `<section class="lsec"><h2>Promo video</h2><p><a href="${esc(ev.video)}" target="_blank" rel="noopener">Watch the promo video</a></p></section>` : ''}`;
  return `<div class="lp t-${tp}" style="--c:${c};font-family:${font}"><div class="hero" ${ev.banner ? `style="background-image:linear-gradient(#0005,#0008),url(${esc(ev.banner)})"` : ''}>
  ${ev.logo ? `<img class="lg" src="${esc(ev.logo)}" alt="">` : ''}<h1>${esc(t.hero_title || ev.name)}</h1><p>${esc(t.tagline || '')}</p><div class="chips">${chips}</div>
  <button class="btn light" data-a="goreg">Register now</button></div>
  <div class="lpw">${secs}${extra}<section class="lsec" id="register" style="border:0"><h2>Register</h2>${regForm(ev, pv)}</section></div></div>`;
}
A.goreg = () => g('register').scrollIntoView({ behavior: 'smooth' });

function fieldHtml(f) {
  const n = 'f_' + f.id, r = f.required ? 'required' : '', R = f.rules || {}, L = `${esc(f.label)}${f.required ? ' *' : ''}`;
  const lim = f.type === 'NUMBER' ? `${R.min != null ? `min="${R.min}"` : ''} ${R.max != null ? `max="${R.max}"` : ''}`
    : ['TEXT', 'TEXTAREA'].includes(f.type) ? `${R.min != null ? `minlength="${R.min}"` : ''} maxlength="${R.max != null ? R.max : 2000}"` : '';
  if (f.type === 'TEXTAREA') return `<label>${L}<textarea name="${n}" ${r} ${lim}></textarea></label>`;
  if (f.type === 'FILE') return `<label>${L} <small class="muted">(PNG, JPG, WEBP or PDF, max 3 MB)</small><input type="file" name="${n}" accept=".png,.jpg,.jpeg,.webp,.pdf" ${r}></label>`;
  if (f.type === 'SELECT') return `<label>${L}<select name="${n}" ${r}><option value="">Select…</option>${f.options.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>`;
  if (f.type === 'RADIO') return `<fieldset><legend>${L}</legend>${f.options.map(o => `<label class="inl"><input type="radio" name="${n}" value="${esc(o)}" ${r}>${esc(o)}</label>`).join('')}</fieldset>`;
  if (f.type === 'CHECKBOX') return `<fieldset><legend>${L}</legend>${f.options.length ? f.options.map(o => `<label class="inl"><input type="checkbox" name="${n}" value="${esc(o)}">${esc(o)}</label>`).join('') : `<label class="inl"><input type="checkbox" name="${n}" ${r}>Yes</label>`}</fieldset>`;
  const ty = { EMAIL: 'email', PHONE: 'tel', NUMBER: 'number', DATE: 'date' }[f.type] || 'text';
  return `<label>${L}<input name="${n}" type="${ty}" ${r} ${lim} ${f.type === 'PHONE' ? 'pattern="\\+?[0-9\\s\\-]{7,15}" title="7-15 digits"' : ''} ${f.type === 'NUMBER' ? 'step="any"' : ''}></label>`;
}
function regForm(ev, pv) {
  if (!pv && ev.reason) return `<p class="notice">${esc(ev.reason)}.</p>`;
  const tk = ev.tickets.map(t => { const r = t.remaining ?? t.quantity - t.sold; return `<label class="tk"><input type="radio" name="ticket" value="${t.id}" required ${r <= 0 ? 'disabled' : ''}>${esc(t.name)} <small class="muted">${r > 0 ? r + ' seats left' : 'Sold out'}</small></label>`; }).join('');
  return `<form id="rf" ${pv ? 'onsubmit="return false"' : ''}><fieldset><legend>Ticket category *</legend>${tk || '<p class="muted">No tickets available.</p>'}</fieldset>
  <label>Full name *<input name="name" required minlength="2" maxlength="100"></label><label>Email *<input name="email" type="email" required></label>
  ${ev.fields.map(fieldHtml).join('')}<button class="btn" ${pv ? 'disabled' : ''}>${pv ? 'Registration disabled in preview' : 'Complete registration'}</button></form>`;
}

async function publicView(slug) {
  const q = new URLSearchParams(location.search);
  loading();
  try {
    if (q.get('confirmed')) {
      const r = await api('/api/public/reg/' + encodeURIComponent(q.get('confirmed')));
      document.title = 'Registered: ' + r.event;
      return app.innerHTML = `<div class="card auth center"><div class="ok">✓</div><h1>You're registered, ${esc(r.name)}</h1><p>Registration ID</p><h2>${esc(r.code)}</h2>
      <p>${esc(r.event)}<br>${r.date}, ${r.start_time}-${r.end_time}<br>${r.mode === 'ONLINE' ? 'Online' : esc(r.venue || '')}<br>Ticket: ${esc(r.ticket)}</p><img src="/api/public/reg/${encodeURIComponent(r.code)}/qr.png" alt="QR code for ${esc(r.code)}" width="200" height="200"><p><a class="btn" href="/api/public/reg/${encodeURIComponent(r.code)}/qr.png" download="ticket-${esc(r.code)}.png">Download QR ticket</a> <button class="btn ghost" data-a="print">Print ticket</button></p><p class="muted">A confirmation email with your QR ticket has been sent.</p><a class="btn ghost" href="/event/${esc(r.slug)}">Back to event</a></div>`;
    }
    const ev = await api('/api/public/events/' + encodeURIComponent(slug));
    document.title = ev.name; app.innerHTML = landing(ev, false);
    g('rf')?.addEventListener('submit', async e => {
      e.preventDefault(); const fd = new FormData(e.target), b = e.submitter; b.disabled = true;
      const answers = {};
      try {
        for (const f of ev.fields) {
          const n = 'f_' + f.id;
          if (f.type === 'FILE') { const file = fd.get(n); if (file && file.size) { const u = new FormData(); u.append('file', file); answers[f.id] = (await api('/api/public/upload', { body: u })).url; } }
          else answers[f.id] = f.type === 'CHECKBOX' ? (f.options.length ? fd.getAll(n) : fd.has(n)) : fd.get(n);
        }
        const r = await api(`/api/public/events/${ev.slug}/register`, { body: { name: fd.get('name'), email: fd.get('email'), ticketId: fd.get('ticket'), answers } });
        location.href = `/event/${ev.slug}?confirmed=${r.code}`;
      } catch (x) { toast(x.message, 1); b.disabled = false; }
    });
  } catch (x) { app.innerHTML = `<div class="card auth center"><h1>Event not found</h1><p class="muted">${esc(x.message)}. The link may be wrong, or the event is not published.</p></div>`; }
}

route();
