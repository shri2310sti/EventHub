require('dotenv').config();
const express = require('express'), Database = require('better-sqlite3'), bcrypt = require('bcryptjs'),
  jwt = require('jsonwebtoken'), cookie = require('cookie-parser'), multer = require('multer'),
  path = require('path'), fs = require('fs'), crypto = require('crypto'), QR = require('qrcode');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const PROD = process.env.NODE_ENV === 'production';
fs.mkdirSync('uploads', { recursive: true });
const db = new Database(process.env.DB_FILE || 'data.db');
db.pragma('foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS orgs(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,phone TEXT,pass TEXT,logo TEXT,description TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,slug TEXT UNIQUE,name TEXT,description TEXT,category TEXT,date TEXT,start_time TEXT,end_time TEXT,mode TEXT,venue TEXT,organizer TEXT,contact_email TEXT,contact_phone TEXT,banner TEXT,logo TEXT,status TEXT DEFAULT 'DRAFT',max_regs INTEGER,reg_start TEXT,reg_end TEXT,theme TEXT DEFAULT '{}',sections TEXT DEFAULT '[]',created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,name TEXT,quantity INTEGER);
CREATE TABLE IF NOT EXISTS fields(id INTEGER PRIMARY KEY,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,label TEXT,type TEXT,required INTEGER DEFAULT 0,options TEXT DEFAULT '[]',pos INTEGER);
CREATE TABLE IF NOT EXISTS regs(id INTEGER PRIMARY KEY,code TEXT UNIQUE,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,ticket_id INTEGER NOT NULL REFERENCES tickets(id),name TEXT,email TEXT,phone TEXT,answers TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(event_id,email));
CREATE INDEX IF NOT EXISTS idx_events_org ON events(org_id);
CREATE INDEX IF NOT EXISTS idx_regs_event ON regs(event_id,created);
`);
const addCol = (t, c, d) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); };
addCol('orgs', 'role', "TEXT DEFAULT 'org'"); addCol('orgs', 'active', 'INTEGER DEFAULT 1');
addCol('events', 'takedown', 'INTEGER DEFAULT 0'); addCol('events', 'video', 'TEXT'); addCol('events', 'gallery', "TEXT DEFAULT '[]'");
addCol('fields', 'rules', "TEXT DEFAULT '{}'");
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {   // platform admin is created from env on startup
  const ae = process.env.ADMIN_EMAIL.toLowerCase();
  if (!db.prepare('SELECT 1 FROM orgs WHERE email=?').get(ae))
    db.prepare("INSERT INTO orgs(name,email,phone,pass,role) VALUES('Platform Admin',?,'0000000000',?,'admin')").run(ae, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10));
}

// ---------- helpers ----------
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/, phoneRe = /^\+?[0-9\s-]{7,15}$/;
const FONTS = ['system-ui,sans-serif', 'Georgia,serif', 'Courier New,monospace', 'Trebuchet MS,sans-serif'];
const TEMPLATES = ['classic', 'minimal', 'dark'];
const SEC_TYPES = ['about', 'schedule', 'speakers', 'sponsors', 'venue', 'faqs', 'contact'];
const FIELD_TYPES = ['TEXT', 'TEXTAREA', 'EMAIL', 'PHONE', 'NUMBER', 'SELECT', 'RADIO', 'CHECKBOX', 'DATE', 'FILE'];
const str = v => (typeof v === 'string' ? v.trim() : '');
const bad = (res, m, c = 400) => res.status(c).json({ error: m });
const attempt = (res, fn) => { try { fn(); } catch (x) { bad(res, x.message); } };
const hits = new Map();   // tiny in-memory rate limiter (per IP + path)
const limit = (max, ms) => (req, res, next) => {
  const k = req.ip + req.path, now = Date.now(), a = (hits.get(k) || []).filter(t => now - t < ms);
  if (a.length >= max) return bad(res, 'Too many requests. Please try again later.', 429);
  a.push(now); hits.set(k, a); next();
};
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'event';
function uniqueSlug(n) { const b = slugify(n); let s = b, i = 2; while (db.prepare('SELECT 1 FROM events WHERE slug=?').get(s)) s = b + '-' + i++; return s; }

const IMG = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const DOC = { ...IMG, 'application/pdf': '.pdf' };
const uploader = map => multer({
  storage: multer.diskStorage({ destination: 'uploads', filename: (r, f, cb) => cb(null, crypto.randomBytes(8).toString('hex') + map[f.mimetype]) }),
  limits: { fileSize: 3e6 }, fileFilter: (r, f, cb) => cb(null, !!map[f.mimetype]),
});
const up = uploader(IMG), upPublic = uploader(DOC);

const tx = process.env.SMTP_HOST ? require('nodemailer').createTransport({
  host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }) : null;
function mail(to, subject, text, attachments) {
  if (!tx) return console.log('[email not sent: SMTP not configured]\n', to, subject, '\n' + text);
  tx.sendMail({ from: process.env.MAIL_FROM, to, subject, text, attachments }).catch(e => console.error('mail error:', e.message));
}

// ---------- auth ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookie());
const setTok = (res, id) => res.cookie('t', jwt.sign({ id }, SECRET, { expiresIn: '7d' }),
  { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 7 * 864e5 });
const auth = (req, res, next) => {
  try {
    const { id } = jwt.verify(req.cookies.t, SECRET);
    req.org = db.prepare('SELECT * FROM orgs WHERE id=?').get(id);
    if (!req.org || req.org.active === 0) throw 0;
    next();
  } catch { bad(res, 'Please log in', 401); }
};
// Ownership guard: an org can only ever load its OWN event (org_id check lives in the SQL)
const own = (req, res, next) => {
  const e = db.prepare('SELECT * FROM events WHERE id=? AND org_id=?').get(req.params.id, req.org.id);
  if (!e) return bad(res, 'Event not found', 404);
  req.ev = e; next();
};

app.post('/api/auth/signup', limit(10, 36e5), up.single('logo'), (req, res) => {
  const b = req.body, name = str(b.name), email = str(b.email).toLowerCase(), phone = str(b.phone);
  if (name.length < 2) return bad(res, 'Organization name is required');
  if (!emailRe.test(email)) return bad(res, 'Enter a valid email');
  if (!phoneRe.test(phone)) return bad(res, 'Enter a valid phone number');
  if (typeof b.password !== 'string' || b.password.length < 8) return bad(res, 'Password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM orgs WHERE email=?').get(email)) return bad(res, 'This email is already registered', 409);
  const r = db.prepare('INSERT INTO orgs(name,email,phone,pass,logo,description) VALUES(?,?,?,?,?,?)')
    .run(name, email, phone, bcrypt.hashSync(b.password, 10), req.file ? '/uploads/' + req.file.filename : null, str(b.description).slice(0, 1000));
  setTok(res, r.lastInsertRowid); res.json({ ok: true });
});
app.post('/api/auth/login', limit(15, 9e5), (req, res) => {
  const o = db.prepare('SELECT * FROM orgs WHERE email=?').get(str(req.body.email).toLowerCase());
  if (!o || !bcrypt.compareSync(String(req.body.password || ''), o.pass)) return bad(res, 'Invalid email or password', 401);
  if (o.active === 0) return bad(res, 'This account has been deactivated', 403);
  setTok(res, o.id); res.json({ ok: true });
});
app.post('/api/auth/logout', (req, res) => { res.clearCookie('t'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => { const { id, name, email, logo, role } = req.org; res.json({ id, name, email, logo, role }); });
app.post('/api/upload', auth, up.single('file'), (req, res) =>
  req.file ? res.json({ url: '/uploads/' + req.file.filename }) : bad(res, 'Upload a PNG, JPG, WEBP or GIF under 3 MB'));

// ---------- events ----------
const COLS = ['name', 'description', 'category', 'date', 'start_time', 'end_time', 'mode', 'venue', 'organizer', 'contact_email', 'contact_phone', 'banner', 'logo', 'max_regs', 'reg_start', 'reg_end'];
const REQ = ['name', 'description', 'category', 'date', 'start_time', 'end_time', 'mode', 'organizer', 'contact_email'];
function clean(b, create) {
  const o = {};
  for (const c of COLS) if (b[c] !== undefined) o[c] = typeof b[c] === 'string' ? b[c].trim() : b[c];
  for (const c of ['max_regs', 'reg_start', 'reg_end', 'banner', 'logo']) if (o[c] === '') o[c] = null;
  for (const c of REQ) if ((create || c in o) && !o[c]) return { err: `${c.replace('_', ' ')} is required` };
  if (o.name && (o.name.length < 3 || o.name.length > 120)) return { err: 'Event name must be 3-120 characters' };
  if (o.date && !/^\d{4}-\d\d-\d\d$/.test(o.date)) return { err: 'Invalid date' };
  for (const c of ['start_time', 'end_time']) if (o[c] && !/^\d\d:\d\d$/.test(o[c])) return { err: 'Invalid time' };
  if (o.mode && !['ONLINE', 'OFFLINE'].includes(o.mode)) return { err: 'Mode must be online or offline' };
  if (o.contact_email && !emailRe.test(o.contact_email)) return { err: 'Enter a valid contact email' };
  if (o.contact_phone && !phoneRe.test(o.contact_phone)) return { err: 'Enter a valid contact phone' };
  for (const c of ['banner', 'logo']) if (o[c] && !/^\/uploads\/[\w.]+$/.test(o[c])) return { err: 'Invalid image' };
  if (o.max_regs != null) { o.max_regs = parseInt(o.max_regs); if (!(o.max_regs >= 1)) return { err: 'Max registrations must be 1 or more' }; }
  for (const c of ['reg_start', 'reg_end']) if (o[c] && isNaN(Date.parse(o[c]))) return { err: 'Invalid registration date' };
  if (o.reg_start && o.reg_end && Date.parse(o.reg_start) >= Date.parse(o.reg_end)) return { err: 'Registration end must be after start' };
  for (const c of ['description']) if (o[c] && o[c].length > 5000) return { err: 'Description is too long' };
  return { o };
}
const full = e => ({
  ...e, theme: JSON.parse(e.theme), sections: JSON.parse(e.sections), gallery: JSON.parse(e.gallery || '[]'),
  tickets: db.prepare('SELECT t.*,(SELECT COUNT(*) FROM regs r WHERE r.ticket_id=t.id) sold FROM tickets t WHERE event_id=? ORDER BY id').all(e.id),
  fields: db.prepare('SELECT * FROM fields WHERE event_id=? ORDER BY pos').all(e.id).map(f => ({ ...f, required: !!f.required, options: JSON.parse(f.options), rules: JSON.parse(f.rules || '{}') })),
});

app.get('/api/dashboard', auth, (req, res) => {
  const ev = db.prepare('SELECT e.*,(SELECT COUNT(*) FROM regs WHERE event_id=e.id) regs FROM events e WHERE org_id=? ORDER BY date').all(req.org.id);
  const today = new Date().toISOString().slice(0, 10);
  const recent = db.prepare('SELECT r.code,r.name,r.email,r.created,e.name event,e.id event_id FROM regs r JOIN events e ON e.id=r.event_id WHERE e.org_id=? ORDER BY r.created DESC LIMIT 8').all(req.org.id);
  res.json({
    total: ev.length, active: ev.filter(e => e.status === 'PUBLISHED' && !e.takedown && e.date >= today).length,
    registrations: ev.reduce((a, e) => a + e.regs, 0),
    upcoming: ev.filter(e => e.date >= today), past: ev.filter(e => e.date < today).reverse(), recent,
  });
});

app.get('/api/events/:id', auth, own, (req, res) => res.json(full(req.ev)));
app.post('/api/events', auth, (req, res) => {
  const { o, err } = clean(req.body, true); if (err) return bad(res, err);
  const theme = JSON.stringify({ color: '#4f46e5', font: FONTS[0], hero_title: '', tagline: '' });
  const sections = JSON.stringify([
    { type: 'about', title: 'About the Event', body: o.description, items: [] },
    { type: 'schedule', title: 'Event Schedule', body: '', items: [] },
    { type: 'venue', title: 'Venue Details', body: '', items: [] },
    { type: 'contact', title: 'Contact Information', body: '', items: [] }]);
  const id = db.transaction(() => {
    const keys = Object.keys(o);
    const r = db.prepare(`INSERT INTO events(org_id,slug,theme,sections,${keys.join(',')}) VALUES(?,?,?,?,${keys.map(() => '?').join(',')})`)
      .run(req.org.id, uniqueSlug(o.name), theme, sections, ...keys.map(k => o[k]));
    const eid = r.lastInsertRowid;
    db.prepare('INSERT INTO tickets(event_id,name,quantity) VALUES(?,?,?)').run(eid, 'General', 100);
    const f = db.prepare('INSERT INTO fields(event_id,label,type,required,options,pos) VALUES(?,?,?,?,?,?)');
    f.run(eid, 'Phone', 'PHONE', 0, '[]', 0); f.run(eid, 'College / Organization', 'TEXT', 0, '[]', 1);
    return eid;
  })();
  res.json({ id });
});
app.put('/api/events/:id', auth, own, (req, res) => {
  const { o, err } = clean(req.body, false); if (err) return bad(res, err);
  const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE events SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`).run(...keys.map(k => o[k]), req.ev.id);
  res.json({ ok: true });
});
app.delete('/api/events/:id', auth, own, (req, res) => { db.prepare('DELETE FROM events WHERE id=?').run(req.ev.id); res.json({ ok: true }); });
app.post('/api/events/:id/status', auth, own, (req, res) => {
  const s = req.body.status;
  if (!['DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED'].includes(s)) return bad(res, 'Invalid status');
  if (s === 'PUBLISHED' && req.ev.takedown) return bad(res, 'This event was taken down by the platform admin');
  if (s === 'PUBLISHED' && !db.prepare('SELECT 1 FROM tickets WHERE event_id=?').get(req.ev.id)) return bad(res, 'Add at least one ticket category before publishing');
  db.prepare('UPDATE events SET status=? WHERE id=?').run(s, req.ev.id); res.json({ ok: true });
});

app.put('/api/events/:id/page', auth, own, (req, res) => {
  const th = req.body.theme || {}, secs = req.body.sections;
  if (!Array.isArray(secs) || secs.length > 20) return bad(res, 'Invalid sections');
  const theme = { color: /^#[0-9a-f]{6}$/i.test(th.color) ? th.color : '#4f46e5', font: FONTS.includes(th.font) ? th.font : FONTS[0], hero_title: str(th.hero_title).slice(0, 120), tagline: str(th.tagline).slice(0, 200), template: TEMPLATES.includes(th.template) ? th.template : 'classic' };
  const sections = secs.filter(s => SEC_TYPES.includes(s.type)).map(s => ({
    type: s.type, title: str(s.title).slice(0, 120), body: str(s.body).slice(0, 5000),
    items: (Array.isArray(s.items) ? s.items : []).slice(0, 50).map(i => ({ title: str(i.title).slice(0, 150), text: str(i.text).slice(0, 1000) })) }));
  const gallery = (Array.isArray(req.body.gallery) ? req.body.gallery : []).filter(u => /^\/uploads\/[\w.]+$/.test(u)).slice(0, 8);
  const video = str(req.body.video);
  if (video && !/^https?:\/\/[^\s"'<>]+$/.test(video)) return bad(res, 'Enter a valid video link starting with https://');
  db.prepare('UPDATE events SET theme=?,sections=?,gallery=?,video=? WHERE id=?').run(JSON.stringify(theme), JSON.stringify(sections), JSON.stringify(gallery), video || null, req.ev.id);
  res.json({ ok: true });
});

app.put('/api/events/:id/form', auth, own, (req, res) => {
  const list = req.body.fields;
  if (!Array.isArray(list) || list.length > 40) return bad(res, 'Invalid fields');
  const rows = [];
  for (const [i, f] of list.entries()) {
    const label = str(f.label);
    if (!label) return bad(res, `Field ${i + 1} needs a label`);
    if (!FIELD_TYPES.includes(f.type)) return bad(res, 'Invalid field type');
    const opts = (Array.isArray(f.options) ? f.options : []).map(str).filter(Boolean).slice(0, 50);
    if (['SELECT', 'RADIO'].includes(f.type) && !opts.length) return bad(res, `"${label}" needs at least one option`);
    const rules = {};
    for (const k of ['min', 'max']) { const n = f.rules?.[k]; if (n !== '' && n != null && !isNaN(Number(n))) rules[k] = Number(n); }
    if (rules.min != null && rules.max != null && rules.min > rules.max) return bad(res, `"${label}": min can't be greater than max`);
    rows.push([label.slice(0, 100), f.type, f.required ? 1 : 0, JSON.stringify(opts), i, JSON.stringify(rules)]);
  }
  if (new Set(rows.map(r => r[0].toLowerCase())).size !== rows.length) return bad(res, 'Field labels must be unique');
  db.transaction(() => {
    db.prepare('DELETE FROM fields WHERE event_id=?').run(req.ev.id);
    const ins = db.prepare('INSERT INTO fields(event_id,label,type,required,options,pos,rules) VALUES(?,?,?,?,?,?,?)');
    rows.forEach(r => ins.run(req.ev.id, ...r));
  })();
  res.json({ ok: true });
});

app.put('/api/events/:id/tickets', auth, own, (req, res) => attempt(res, () => {
  const ts = req.body.tickets;
  if (!Array.isArray(ts) || !ts.length || ts.length > 20) throw new Error('Add between 1 and 20 ticket categories');
  for (const t of ts) if (!str(t.name) || !(parseInt(t.quantity) >= 1)) throw new Error('Each ticket needs a name and a quantity of 1 or more');
  const sold = id => db.prepare('SELECT COUNT(*) c FROM regs WHERE ticket_id=?').get(id).c;
  db.transaction(() => {
    const keep = [];
    for (const t of ts) {
      const name = str(t.name).slice(0, 60), q = parseInt(t.quantity);
      const cur = t.id && db.prepare('SELECT * FROM tickets WHERE id=? AND event_id=?').get(t.id, req.ev.id);
      if (cur) {
        if (q < sold(cur.id)) throw new Error(`"${name}" already has ${sold(cur.id)} registrations; quantity can't go lower`);
        db.prepare('UPDATE tickets SET name=?,quantity=? WHERE id=?').run(name, q, cur.id); keep.push(cur.id);
      } else keep.push(db.prepare('INSERT INTO tickets(event_id,name,quantity) VALUES(?,?,?)').run(req.ev.id, name, q).lastInsertRowid);
    }
    for (const r of db.prepare('SELECT id,name FROM tickets WHERE event_id=?').all(req.ev.id))
      if (!keep.includes(r.id)) {
        if (sold(r.id)) throw new Error(`Can't delete "${r.name}": it has registrations`);
        db.prepare('DELETE FROM tickets WHERE id=?').run(r.id);
      }
  })();
  res.json({ ok: true });
}));

// ---------- participants ----------
function regList(req) {
  let q = 'SELECT r.*,t.name ticket FROM regs r JOIN tickets t ON t.id=r.ticket_id WHERE r.event_id=?'; const p = [req.ev.id];
  const { q: s, ticket, from, to } = req.query;
  if (s) { q += ' AND (r.name LIKE ? OR r.email LIKE ? OR r.phone LIKE ?)'; p.push(...Array(3).fill(`%${s}%`)); }
  if (ticket) { q += ' AND r.ticket_id=?'; p.push(ticket); }
  if (from) { q += ' AND date(r.created)>=date(?)'; p.push(from); }
  if (to) { q += ' AND date(r.created)<=date(?)'; p.push(to); }
  return db.prepare(q + ' ORDER BY r.created DESC').all(...p).map(r => ({ ...r, answers: JSON.parse(r.answers) }));
}
app.get('/api/events/:id/regs', auth, own, (req, res) => res.json(regList(req)));
// CSV: cells that look like formulas (= @ or +/- followed by non-digits) are prefixed with ' to block spreadsheet formula injection
const cell = v => { v = Array.isArray(v) ? v.join('; ') : String(v ?? ''); if (/^[=@\t\r]/.test(v) || /^[+-](?!\d[\d\s-]*$)/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
app.get('/api/events/:id/export.csv', auth, own, (req, res) => {
  const rows = regList(req), labels = [...new Set(rows.flatMap(r => Object.keys(r.answers)))];
  const head = ['Registration ID', 'Name', 'Email', 'Phone', 'Ticket', 'Registered at', ...labels];
  const out = [head, ...rows.map(r => [r.code, r.name, r.email, r.phone, r.ticket, r.created, ...labels.map(l => r.answers[l])])];
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${req.ev.slug}-participants.csv"` });
  res.send(out.map(r => r.map(cell).join(',')).join('\n'));
});

// ---------- public ----------
function avail(e) {
  const sold = db.prepare('SELECT COUNT(*) c FROM regs WHERE event_id=?').get(e.id).c, now = Date.now();
  const left = e.max_regs == null ? Infinity : e.max_regs - sold; let reason = null;
  if (e.status !== 'PUBLISHED') reason = 'Registrations are closed for this event';
  else if (e.reg_start && now < Date.parse(e.reg_start)) reason = 'Registration has not started yet';
  else if (e.reg_end && now > Date.parse(e.reg_end)) reason = 'Registration has ended';
  else if (left <= 0) reason = 'This event is full';
  return { sold, left, reason };
}
const liveEvent = slug => db.prepare("SELECT * FROM events WHERE slug=? AND status IN('PUBLISHED','CLOSED') AND takedown=0").get(slug);
app.get('/api/public/events/:slug', (req, res) => {
  const e = liveEvent(req.params.slug); if (!e) return bad(res, 'Event not found', 404);
  const a = avail(e), { org_id, ...f } = full(e);
  f.tickets = f.tickets.map(t => ({ id: t.id, name: t.name, remaining: Math.max(0, Math.min(t.quantity - t.sold, a.left)) }));
  res.json({ ...f, reason: a.reason, remaining: a.left === Infinity ? null : Math.max(a.left, 0) });
});
app.post('/api/public/events/:slug/register', limit(30, 6e5), (req, res) => {
  const e = liveEvent(req.params.slug); if (!e) return bad(res, 'Event not found', 404);
  const b = req.body || {}, name = str(b.name), email = str(b.email).toLowerCase(), a = b.answers || {};
  if (name.length < 2 || name.length > 100) return bad(res, 'Enter your full name');
  if (!emailRe.test(email)) return bad(res, 'Enter a valid email');
  const ans = {}; let phone = null;
  for (const f of db.prepare('SELECT * FROM fields WHERE event_id=? ORDER BY pos').all(e.id)) {
    const opts = JSON.parse(f.options); let v = a[f.id];
    v = Array.isArray(v) ? v.map(str) : typeof v === 'boolean' ? v : str(String(v ?? ''));
    if (v === '' || v === false || (Array.isArray(v) && !v.length)) { if (f.required) return bad(res, `${f.label} is required`); continue; }
    let m = null;
    if (f.type === 'EMAIL' && !emailRe.test(v)) m = 'must be a valid email';
    else if (f.type === 'PHONE') { if (!phoneRe.test(v)) m = 'must be a valid phone number'; else phone = phone || v; }
    else if (f.type === 'NUMBER' && (typeof v !== 'string' || isNaN(Number(v)))) m = 'must be a number';
    else if (f.type === 'DATE' && (typeof v !== 'string' || isNaN(Date.parse(v)))) m = 'must be a valid date';
    else if ((f.type === 'SELECT' || f.type === 'RADIO') && !opts.includes(v)) m = 'has an invalid choice';
    else if (f.type === 'CHECKBOX' && opts.length && (!Array.isArray(v) || v.some(x => !opts.includes(x)))) m = 'has an invalid choice';
    else if (f.type === 'FILE' && !/^\/uploads\/[\w.]+$/.test(v)) m = 'needs a valid uploaded file';
    else if (typeof v === 'string' && v.length > 2000) m = 'is too long';
    if (!m && typeof v === 'string') {   // custom min/max rules set by the organizer
      const rl = JSON.parse(f.rules || '{}');
      if (f.type === 'NUMBER') { const n = Number(v); if (rl.min != null && n < rl.min) m = `must be at least ${rl.min}`; else if (rl.max != null && n > rl.max) m = `must be at most ${rl.max}`; }
      else if (f.type === 'TEXT' || f.type === 'TEXTAREA') { if (rl.min != null && v.length < rl.min) m = `must be at least ${rl.min} characters`; else if (rl.max != null && v.length > rl.max) m = `must be at most ${rl.max} characters`; }
    }
    if (m) return bad(res, `${f.label} ${m}`);
    ans[f.label] = v;
  }
  try {
    // One transaction: re-check window, event capacity and ticket capacity, then insert. Seats can't be oversold.
    const out = db.transaction(() => {
      const av = avail(db.prepare('SELECT * FROM events WHERE id=?').get(e.id)); if (av.reason) throw new Error(av.reason);
      const t = db.prepare('SELECT * FROM tickets WHERE id=? AND event_id=?').get(b.ticketId, e.id); if (!t) throw new Error('Choose a ticket category');
      if (db.prepare('SELECT COUNT(*) c FROM regs WHERE ticket_id=?').get(t.id).c >= t.quantity) throw new Error(`${t.name} is sold out`);
      const code = 'REG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      db.prepare('INSERT INTO regs(code,event_id,ticket_id,name,email,phone,answers) VALUES(?,?,?,?,?,?,?)').run(code, e.id, t.id, name, email, phone, JSON.stringify(ans));
      return { code, ticket: t.name };
    })();
    QR.toBuffer(out.code, { width: 300, margin: 2 }).catch(() => null).then(buf => mail(email, `You're registered: ${e.name}`, `Hi ${name},\n\nYou're registered for ${e.name}.\nRegistration ID: ${out.code}\nTicket: ${out.ticket}\nDate: ${e.date}, ${e.start_time}-${e.end_time}\n${e.mode === 'ONLINE' ? 'Online event' : 'Venue: ' + (e.venue || 'TBA')}\n\nSee you there!\n${e.organizer}`, buf ? [{ filename: 'ticket-qr.png', content: buf }] : undefined));
    res.json(out);
  } catch (x) { bad(res, /UNIQUE/.test(x.message) ? 'This email is already registered for this event' : x.message); }
});
app.get('/api/public/reg/:code', (req, res) => {
  const r = db.prepare('SELECT r.code,r.name,t.name ticket,e.name event,e.slug,e.date,e.start_time,e.end_time,e.venue,e.mode FROM regs r JOIN tickets t ON t.id=r.ticket_id JOIN events e ON e.id=r.event_id WHERE r.code=?').get(req.params.code);
  r ? res.json(r) : bad(res, 'Registration not found', 404);
});

app.get('/api/events/:id/timeline', auth, own, (req, res) =>
  res.json(db.prepare('SELECT date(created) day,COUNT(*) count FROM regs WHERE event_id=? GROUP BY day ORDER BY day').all(req.ev.id)));
app.post('/api/public/upload', limit(20, 6e5), upPublic.single('file'), (req, res) =>
  req.file ? res.json({ url: '/uploads/' + req.file.filename }) : bad(res, 'Upload a PNG, JPG, WEBP or PDF under 3 MB'));
app.get('/api/public/reg/:code/qr.png', async (req, res) => {
  if (!db.prepare('SELECT 1 FROM regs WHERE code=?').get(req.params.code)) return bad(res, 'Registration not found', 404);
  res.type('png').send(await QR.toBuffer(req.params.code, { width: 300, margin: 2 }));
});

// ---------- admin (platform owner) ----------
const adminOnly = (req, res, next) => req.org.role === 'admin' ? next() : bad(res, 'Admins only', 403);
app.get('/api/admin/overview', auth, adminOnly, (req, res) => {
  const n = t => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  res.json({
    totals: { orgs: db.prepare("SELECT COUNT(*) c FROM orgs WHERE role='org'").get().c, events: n('events'), registrations: n('regs') },
    orgs: db.prepare("SELECT o.id,o.name,o.email,o.phone,o.active,o.created,(SELECT COUNT(*) FROM events WHERE org_id=o.id) events FROM orgs o WHERE role='org' ORDER BY o.id DESC").all(),
    events: db.prepare('SELECT e.id,e.name,e.slug,e.status,e.date,e.takedown,o.name org,(SELECT COUNT(*) FROM regs WHERE event_id=e.id) regs FROM events e JOIN orgs o ON o.id=e.org_id ORDER BY e.id DESC').all(),
  });
});
app.put('/api/admin/orgs/:id/active', auth, adminOnly, (req, res) => {
  const r = db.prepare("UPDATE orgs SET active=? WHERE id=? AND role='org'").run(req.body.active ? 1 : 0, req.params.id);
  r.changes ? res.json({ ok: true }) : bad(res, 'Organization not found', 404);
});
app.put('/api/admin/events/:id/takedown', auth, adminOnly, (req, res) => {
  const r = db.prepare('UPDATE events SET takedown=? WHERE id=?').run(req.body.takedown ? 1 : 0, req.params.id);
  r.changes ? res.json({ ok: true }) : bad(res, 'Event not found', 404);
});

// ---------- static ----------
app.use('/uploads', express.static('uploads', { setHeaders: r => r.set('X-Content-Type-Options', 'nosniff') }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/event/:slug', (q, r) => r.sendFile(path.join(__dirname, 'public/index.html')));
app.use((err, req, res, next) => bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'File is larger than 3 MB' : err.message));
if (require.main === module) app.listen(process.env.PORT || 3000, () => console.log('EventHub running on http://localhost:' + (process.env.PORT || 3000)));

module.exports = app;
