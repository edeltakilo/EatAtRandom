'use strict';
// v2 features: profile phone numbers, accept/respin, food's-here messages, CSV export,
// account deletion and the /ear-admin dashboard.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let base;
let db;
const mails = [];
const texts = [];
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-v2-'));

before(async () => {
  db = openDb(':memory:');
  const app = createApp({
    db,
    uploadDir,
    sendMail: async (m) => { mails.push(m); },
    sendSms: async (to, body) => { texts.push({ to, body }); },
    adminEmails: ['boss@eatatrandom.com'],
  });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
  Object.defineProperty(call, 'cookie', { get: () => cookie });
  return call;
}

async function signup(c, body) {
  const r = await c('POST', '/api/auth/signup', { password: 'password123', ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
}

test('signup requires name and email, phone is optional and normalized', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/signup', { email: 'a@x.com', password: 'password123', workspaceName: 'W' })).status, 400);
  assert.equal((await c('POST', '/api/auth/signup', { name: 'A', password: 'password123', workspaceName: 'W' })).status, 400);
  assert.equal((await c('POST', '/api/auth/signup', { name: 'A', email: 'a@x.com', phone: '12', password: 'password123', workspaceName: 'W' })).status, 400);
  await signup(c, { name: 'Pat', email: 'pat@x.com', phone: '(555) 123-4567', sms_opt_in: true, workspaceName: 'Phone Co' });
  const me = (await c('GET', '/api/me')).data;
  assert.equal(me.user.phone, '+15551234567');
  assert.equal(me.user.sms_opt_in, 1);
  assert.equal(me.features.sms, true);

  // Invite-code signups need the same fields.
  const j = client();
  assert.equal((await j('POST', '/api/auth/signup', { email: 'j@x.com', password: 'password123', inviteCode: me.workspace.invite_code })).status, 400);
  await signup(j, { name: 'Jo', email: 'j@x.com', inviteCode: me.workspace.invite_code });

  // Account settings: change phone, turning off texts; rename syncs the People list.
  assert.equal((await j('PATCH', '/api/account', { name: 'Joanna', phone: '555 222 3333', sms_opt_in: false })).status, 200);
  const people = (await j('GET', '/api/people')).data;
  const joanna = people.find((p) => p.name === 'Joanna');
  assert.ok(joanna && joanna.has_account, 'person renamed with account');
  assert.equal((await j('DELETE', `/api/people/${joanna.id}`)).status, 400, 'account holders are removed via Workplace page');
  assert.equal((await j('PATCH', '/api/account', { email: 'PAT@x.com' })).status, 409);
});

test('accept or respin: respun results never count', async () => {
  const c = client();
  await signup(c, { name: 'Rae', email: 'rae@x.com', workspaceName: 'Respin Inc' });
  const a = (await c('POST', '/api/restaurants', { name: 'A' })).data;
  const b = (await c('POST', '/api/restaurants', { name: 'B' })).data;
  let spin = (await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id] })).data;
  assert.equal(spin.respins, 0);
  spin = (await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id], respin_of: spin.spin_id })).data;
  spin = (await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id], respin_of: spin.spin_id })).data;
  assert.equal(spin.respins, 2);
  const history = (await c('GET', '/api/spins')).data;
  assert.equal(history.length, 1, 'only the accepted spin is kept');
  assert.equal(history[0].respins, 2);
  assert.equal((await c('GET', '/api/stats')).data.totals.spins, 1);

  // Can't respin once orders are recorded against it.
  await c('POST', '/api/orders', { restaurant_id: spin.winner.id, person_name: 'Rae', item: 'Soup', spin_id: spin.spin_id });
  assert.equal((await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id], respin_of: spin.spin_id })).status, 400);

  // Someone else's spin can't be used.
  const other = client();
  await signup(other, { name: 'O', email: 'o@x.com', workspaceName: 'Other' });
  const oa = (await other('POST', '/api/restaurants', { name: 'X' })).data;
  const ob = (await other('POST', '/api/restaurants', { name: 'Y' })).data;
  assert.equal((await other('POST', '/api/spins', { restaurant_ids: [oa.id, ob.id], respin_of: spin.spin_id })).status, 404);
});

test("food's here: emails everyone on the order, texts only those who opted in", async () => {
  const c = client();
  await signup(c, { name: 'Kim', email: 'kim@x.com', phone: '5550001111', sms_opt_in: true, workspaceName: 'Lunch Club' });
  const code = (await c('GET', '/api/me')).data.workspace.invite_code;
  const lee = client();
  await signup(lee, { name: 'Lee', email: 'lee@x.com', phone: '5550002222', inviteCode: code }); // no text consent
  const r = (await c('POST', '/api/restaurants', { name: 'Noodle Bar' })).data;
  const r2 = (await c('POST', '/api/restaurants', { name: 'Other' })).data;
  const spin = (await c('POST', '/api/spins', { restaurant_ids: [r.id, r2.id] })).data;
  const rid = spin.winner.id;

  const sam = (await c('POST', '/api/people', { name: 'Sam', email: 'sam@x.com' })).data; // no account
  const people = (await c('GET', '/api/people')).data;
  const pid = (n) => people.find((p) => p.name === n).id;
  for (const [person_id, item] of [[pid('Kim'), 'Ramen'], [pid('Lee'), 'Udon'], [sam.id, 'Pho'], [pid('Kim'), 'Gyoza']]) {
    await c('POST', '/api/orders', { restaurant_id: rid, person_id, item, spin_id: spin.spin_id });
  }
  await c('POST', '/api/orders', { restaurant_id: rid, person_name: 'Nobody', item: 'Rice', spin_id: spin.spin_id });

  const preview = (await c('GET', `/api/notify/preview?spin_id=${spin.spin_id}`)).data;
  assert.equal(preview.recipients.length, 4);
  const kim = preview.recipients.find((x) => x.name === 'Kim');
  assert.deepEqual(kim.items, ['Ramen', 'Gyoza']);
  assert.equal(kim.text, true);
  assert.equal(preview.recipients.find((x) => x.name === 'Lee').text, false);
  assert.ok(!JSON.stringify(preview).includes('@'), 'addresses are not sent to the browser');

  mails.length = 0;
  texts.length = 0;
  const sent = await c('POST', '/api/notify/food-ready', { spin_id: spin.spin_id, note: 'In the break room' });
  assert.equal(sent.status, 200);
  assert.equal(sent.data.emailed, 3);
  assert.equal(sent.data.texted, 1);
  assert.deepEqual(sent.data.unreachable, ['Nobody']);
  assert.deepEqual(mails.map((m) => m.to).sort(), ['kim@x.com', 'lee@x.com', 'sam@x.com']);
  assert.match(mails.find((m) => m.to === 'kim@x.com').text, /Ramen, Gyoza[\s\S]*break room/);
  assert.equal(texts[0].to, '+15550001111');

  // No double-send right away; the send is logged.
  assert.equal((await c('POST', '/api/notify/food-ready', { spin_id: spin.spin_id })).status, 429);
  assert.equal((await c('GET', `/api/notify/preview?spin_id=${spin.spin_id}`)).data.sent.length, 1);

  // Grouping by restaurant + date works too, and other workplaces can't use it.
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await c('GET', `/api/notify/preview?restaurant_id=${rid}&ordered_on=${today}`)).data.recipients.length, 4);
  const outsider = client();
  await signup(outsider, { name: 'Z', email: 'z@x.com', workspaceName: 'Z' });
  assert.equal((await outsider('POST', '/api/notify/food-ready', { spin_id: spin.spin_id })).status, 404);
});

test('CSV export of orders and spins', async () => {
  const c = client();
  await signup(c, { name: 'Cy', email: 'cy@x.com', workspaceName: 'CSV' });
  const a = (await c('POST', '/api/restaurants', { name: 'Taco, "The Best"' })).data;
  const b = (await c('POST', '/api/restaurants', { name: 'B' })).data;
  const spin = (await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id], meal_type: 'dinner' })).data;
  await c('POST', '/api/orders', { restaurant_id: a.id, person_name: 'Cy', item: '=HYPERLINK("x")', spin_id: spin.spin_id });

  const orders = await c('GET', '/api/export/orders.csv');
  assert.equal(orders.status, 200);
  assert.match(orders.headers.get('content-disposition'), /attachment; filename="eatatrandom-orders-/);
  assert.ok(orders.data.replace(/^\uFEFF/, '').startsWith('Date,Person,Restaurant,Order'));
  const raw = Buffer.from(await (await fetch(`${base}/api/export/orders.csv`, { headers: { cookie: c.cookie } })).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM so Excel reads accents');
  assert.ok(orders.data.includes('"Taco, ""The Best"""'), 'quotes and commas escaped');
  assert.ok(orders.data.includes(`"'=HYPERLINK(""x"")"`), 'formulas neutralized');
  assert.ok(orders.data.includes(',dinner'));

  const spins = await c('GET', '/api/export/spins.csv?tz=300');
  assert.match(spins.data, /Taco, ""The Best""; B/);
  assert.equal((await client()('GET', '/api/export/orders.csv')).status, 401);
});

test('accounts: owner rules, removing members, deleting accounts', async () => {
  const owner = client();
  await signup(owner, { name: 'Olga', email: 'olga@x.com', workspaceName: 'Delete Me' });
  const code = (await owner('GET', '/api/me')).data.workspace.invite_code;
  const m = client();
  await signup(m, { name: 'Max', email: 'max@x.com', inviteCode: code });
  const members = (await owner('GET', '/api/workspace/members')).data;
  const max = members.find((u) => u.name === 'Max');

  assert.equal((await owner('DELETE', '/api/account', { password: 'password123' })).status, 400, 'owner must hand over first');
  assert.equal((await m('DELETE', `/api/workspace/members/${max.id}`)).status, 403, 'members cannot remove people');
  assert.equal((await owner('POST', `/api/workspace/members/${max.id}/owner`)).status, 200);
  assert.equal((await m('GET', '/api/me')).data.user.role, 'owner');

  assert.equal((await owner('DELETE', '/api/account', { password: 'wrong' })).status, 400);
  assert.equal((await owner('DELETE', '/api/account', { password: 'password123' })).status, 200);
  assert.equal((await owner('GET', '/api/me')).data.user, null);
  assert.ok((await m('GET', '/api/people')).data.some((p) => p.name === 'Olga' && !p.has_account), 'order history name kept');

  // Last member deleting their account removes the workplace.
  const r = await m('DELETE', '/api/account', { password: 'password123' });
  assert.equal(r.data.workspace_deleted, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE name = 'Delete Me'").get().n, 0);
});

test('admin dashboard: only ADMIN_EMAILS, totals and 24h gains/losses', async () => {
  const outsider = client();
  await signup(outsider, { name: 'Nosy', email: 'nosy@x.com', workspaceName: 'Nosy' });
  assert.equal((await outsider('GET', '/api/admin/summary')).status, 404);
  assert.equal((await client()('GET', '/api/admin/summary')).status, 401);

  const boss = client();
  await signup(boss, { name: 'Boss', email: 'Boss@EatAtRandom.com', workspaceName: 'HQ' });
  assert.equal((await boss('GET', '/api/me')).data.user.is_admin, true);

  // An old signup and an old deletion fall outside the 24h window.
  db.prepare("INSERT INTO account_events (type, email, created_at) VALUES ('signup', 'old@x.com', datetime('now','-3 days'))").run();
  db.prepare("INSERT INTO account_events (type, email, created_at) VALUES ('deleted', 'old@x.com', datetime('now','-2 days'))").run();

  const s = (await boss('GET', '/api/admin/summary')).data;
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const signups24 = db.prepare("SELECT COUNT(*) AS n FROM account_events WHERE type='signup' AND created_at >= datetime('now','-1 day')").get().n;
  const deleted24 = db.prepare("SELECT COUNT(*) AS n FROM account_events WHERE type='deleted' AND created_at >= datetime('now','-1 day')").get().n;
  assert.equal(s.users.total, users);
  assert.equal(s.users.gained_24h, signups24);
  assert.equal(s.users.lost_24h, deleted24);
  assert.ok(s.users.lost_24h >= 2, 'deletions from the accounts test are counted');
  assert.equal(s.users.lost_7d, s.users.lost_24h + 1);

  const list = (await boss('GET', '/api/admin/workspaces')).data;
  const hq = list.find((w) => w.name === 'HQ');
  assert.equal(hq.members, 1);
  assert.equal(hq.owner_email, 'boss@eatatrandom.com');
  const detail = (await boss('GET', `/api/admin/workspaces/${hq.id}`)).data;
  assert.equal(detail.members[0].name, 'Boss');

  const found = (await boss('GET', '/api/admin/users?q=555000')).data;
  assert.ok(found.some((u) => u.name === 'Kim'), 'search by phone digits');
  assert.ok((await boss('GET', '/api/admin/users?q=nosy')).data.length === 1);

  // Every saved restaurant across workplaces; one-offs only on request; nobody else can see it.
  await boss('POST', '/api/restaurants', { name: 'HQ Saved Deli', cuisine: 'Deli' });
  await boss('POST', '/api/restaurants', { name: 'HQ One-off', saved: false });
  const rests = (await boss('GET', '/api/admin/restaurants')).data;
  assert.ok(rests.some((r) => r.name === 'HQ Saved Deli' && r.workspace_name === 'HQ' && r.cuisine === 'Deli'));
  assert.ok(rests.some((r) => r.name === 'Noodle Bar'), 'other workplaces included');
  assert.ok(!rests.some((r) => r.name === 'HQ One-off'));
  assert.ok((await boss('GET', '/api/admin/restaurants?include_oneoff=1')).data.some((r) => r.name === 'HQ One-off'));
  assert.equal((await outsider('GET', '/api/admin/restaurants')).status, 404);
  assert.equal((await boss('GET', `/api/admin/workspaces/${hq.id}`)).data.restaurant_list.length, 2);

  const page = await fetch(`${base}/ear-admin`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /EatAtRandom admin/);
});

test('restaurants record which meals they serve', async () => {
  const c = client();
  await signup(c, { name: 'Mo', email: 'mo@x.com', workspaceName: 'Meals Co' });
  const any = (await c('POST', '/api/restaurants', { name: 'Anytime Diner' })).data;
  assert.equal(any.meals, 'breakfast,lunch,dinner,catering');
  const bagel = await c('POST', '/api/restaurants', { name: 'Bagel Barn', meals: ['lunch', 'BREAKFAST', 'lunch'] });
  assert.equal(bagel.status, 201);
  assert.equal(bagel.data.meals, 'breakfast,lunch');
  assert.equal((await c('POST', '/api/restaurants', { name: 'Nope', meals: [] })).status, 400);
  assert.equal((await c('POST', '/api/restaurants', { name: 'Nope', meals: ['brunch'] })).status, 400);
  const patched = await c('PATCH', `/api/restaurants/${bagel.data.id}`, { meals: 'dinner' });
  assert.equal(patched.data.meals, 'dinner');
  // Leaving meals out of a PATCH keeps them.
  assert.equal((await c('PATCH', `/api/restaurants/${bagel.data.id}`, { cuisine: 'Bagels' })).data.meals, 'dinner');
  const list = (await c('GET', '/api/restaurants')).data;
  assert.equal(list.find((r) => r.id === bagel.data.id).meals, 'dinner');
});

test('catering spins keep a headcount and notes', async () => {
  const c = client();
  await signup(c, { name: 'Cat', email: 'cat@x.com', workspaceName: 'Cater Co' });
  const a = (await c('POST', '/api/restaurants', { name: 'Big Trays' })).data;
  const b = (await c('POST', '/api/restaurants', { name: 'Party Subs' })).data;
  const spin = (await c('POST', '/api/spins', { restaurant_ids: [a.id, b.id], meal_type: 'catering' })).data;

  let r = await c('PATCH', `/api/spins/${spin.spin_id}`, { headcount: '25', notes: '  3 vegetarian, deliver by noon ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.headcount, 25);
  assert.equal(r.data.notes, '3 vegetarian, deliver by noon');
  for (const bad of [0, -2, 1.5, 'lots', 20000]) {
    assert.equal((await c('PATCH', `/api/spins/${spin.spin_id}`, { headcount: bad })).status, 400, String(bad));
  }
  assert.equal((await c('GET', `/api/spins/${spin.spin_id}`)).data.headcount, 25);
  const hist = (await c('GET', '/api/spins')).data[0];
  assert.equal(hist.headcount, 25);
  assert.equal(hist.notes, '3 vegetarian, deliver by noon');

  const csv = await c('GET', '/api/export/spins.csv');
  assert.match(csv.data, /Headcount,Notes/);
  assert.match(csv.data, /,25,"3 vegetarian, deliver by noon"/);

  // Clearing the headcount works; other workplaces can't touch it.
  assert.equal((await c('PATCH', `/api/spins/${spin.spin_id}`, { headcount: '' })).data.headcount, null);
  const other = client();
  await signup(other, { name: 'Oz', email: 'oz@x.com', workspaceName: 'Other Co' });
  assert.equal((await other('PATCH', `/api/spins/${spin.spin_id}`, { notes: 'hi' })).status, 404);
  assert.equal((await other('GET', `/api/spins/${spin.spin_id}`)).status, 404);
});
