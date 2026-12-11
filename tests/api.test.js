process.env.DB_FILE = ':memory:'; process.env.ADMIN_EMAIL = 'admin@t.com'; process.env.ADMIN_PASSWORD = 'adminpass1';
const test = require('node:test'), assert = require('node:assert');
const app = require('../server');
let base, srv;
test.before(() => new Promise(r => { srv = app.listen(0, () => { base = 'http://localhost:' + srv.address().port; r(); }); }));
test.after(() => srv.close());

const call = async (path, { method, body, cookie } = {}) => {
  const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie');
  return { status: r.status, json: await r.json().catch(() => null), cookie: sc && sc.split(';')[0], type: r.headers.get('content-type') };
};
const signup = async (n, e) => (await call('/api/auth/signup', { body: { name: n, email: e, phone: '+911234567890', password: 'password1' } })).cookie;
const ev = { name: 'Test Fest', description: 'd', category: 'Tech', date: '2027-03-01', start_time: '10:00', end_time: '17:00', mode: 'OFFLINE', organizer: 'Org', contact_email: 'o@x.com' };
let A, B, id, fields;

test('signup validates input and login rejects a wrong password', async () => {
  assert.equal((await call('/api/auth/signup', { body: { name: 'x', email: 'bad', phone: '1', password: '1' } })).status, 400);
  A = await signup('Alpha', 'a@x.com'); B = await signup('Beta', 'b@x.com');
  assert.ok(A && B);
  assert.equal((await call('/api/auth/login', { body: { email: 'a@x.com', password: 'wrong' } })).status, 401);
});

test('an organization cannot read or change another organization\'s event', async () => {
  id = (await call('/api/events', { body: ev, cookie: A })).json.id;
  assert.equal((await call('/api/events/' + id, { cookie: B })).status, 404);
  assert.equal((await call('/api/events/' + id, { method: 'DELETE', cookie: B })).status, 404);
  assert.equal((await call('/api/events/' + id)).status, 401);
});

test('form builder with min/max rules, then registration enforces them', async () => {
  const put = (url, body) => call(url, { method: 'PUT', body, cookie: A });
  assert.equal((await put(`/api/events/${id}/form`, { fields: [
    { label: 'Age', type: 'NUMBER', required: true, rules: { min: 18, max: 60 } },
    { label: 'Resume', type: 'FILE', required: false },
    { label: 'Year', type: 'SELECT', required: true, options: ['1st', '2nd'] }] })).status, 200);
  assert.equal((await put(`/api/events/${id}/tickets`, { tickets: [{ name: 'General', quantity: 1 }, { name: 'VIP', quantity: 5 }] })).status, 200);
  assert.equal((await call(`/api/events/${id}/status`, { body: { status: 'PUBLISHED' }, cookie: A })).status, 200);
  fields = (await call('/api/public/events/test-fest')).json;
  const f = n => fields.fields.find(x => x.label === n).id;
  const reg = (email, ticketId, answers) => call('/api/public/events/test-fest/register', { body: { name: 'Sam', email, ticketId, answers } });
  const gen = fields.tickets.find(t => t.name === 'General').id, vip = fields.tickets.find(t => t.name === 'VIP').id;
  const ok = { [f('Age')]: '25', [f('Year')]: '1st' };
  assert.equal((await reg('s@x.com', vip, { ...ok, [f('Age')]: '12' })).status, 400);          // below min
  assert.equal((await reg('s@x.com', vip, { ...ok, [f('Resume')]: 'http://evil' })).status, 400); // bad file value
  const good = await reg('s@x.com', vip, { ...ok, [f('Resume')]: '/uploads/abc123.pdf' });
  assert.equal(good.status, 200); assert.match(good.json.code, /^REG-[0-9A-F]{8}$/);
  assert.equal((await reg('s@x.com', vip, ok)).status, 400);                                     // duplicate email
  assert.equal((await reg('t@x.com', gen, ok)).status, 200);
  assert.match((await reg('u@x.com', gen, ok)).json.error, /sold out/);                          // capacity of 1
});

test('participants list, search and CSV are safe', async () => {
  const list = await call(`/api/events/${id}/regs?q=s@x`, { cookie: A });
  assert.equal(list.json.length, 1);
  assert.equal((await call(`/api/events/${id}/regs`, { cookie: B })).status, 404);
  const r = await fetch(`${base}/api/events/${id}/export.csv`, { headers: { cookie: A } });
  assert.match(await r.text(), /Registration ID/);
});

test('QR ticket is a PNG', async () => {
  const code = (await call(`/api/events/${id}/regs`, { cookie: A })).json[0].code;
  const r = await fetch(`${base}/api/public/reg/${code}/qr.png`);
  assert.equal(r.headers.get('content-type'), 'image/png');
});

test('admin can deactivate orgs and take events down; non-admins cannot', async () => {
  assert.equal((await call('/api/admin/overview', { cookie: A })).status, 403);
  const admin = (await call('/api/auth/login', { body: { email: 'admin@t.com', password: 'adminpass1' } })).cookie;
  const ov = (await call('/api/admin/overview', { cookie: admin })).json;
  assert.equal(ov.totals.orgs, 2); assert.equal(ov.totals.registrations, 2);
  await call(`/api/admin/events/${id}/takedown`, { method: 'PUT', body: { takedown: true }, cookie: admin });
  assert.equal((await call('/api/public/events/test-fest')).status, 404);
  const alpha = ov.orgs.find(o => o.email === 'a@x.com').id;
  await call(`/api/admin/orgs/${alpha}/active`, { method: 'PUT', body: { active: false }, cookie: admin });
  assert.equal((await call('/api/auth/login', { body: { email: 'a@x.com', password: 'password1' } })).status, 403);
  assert.equal((await call('/api/events/' + id, { cookie: A })).status, 401);
});
