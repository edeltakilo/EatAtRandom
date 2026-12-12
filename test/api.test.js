'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let base;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-test-'));

before(async () => {
  const app = createApp({ db: openDb(':memory:'), uploadDir });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

/** Tiny cookie-keeping client. */
function client() {
  let cookie = '';
  return async function call(method, url, body, { form } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
}

test('full flow: signup, restaurants, spin, orders, stats, isolation', async () => {
  const alice = client();
  let r = await alice('POST', '/api/auth/signup', { name: 'Alice', email: 'alice@example.com', password: 'password123', workspaceName: 'Acme' });
  assert.equal(r.status, 201);

  r = await alice('GET', '/api/me');
  assert.equal(r.data.user.role, 'owner');
  const invite = r.data.workspace.invite_code;
  assert.match(invite, /^[A-Z0-9]{8}$/);

  // Duplicate email rejected; short password rejected.
  assert.equal((await client()('POST', '/api/auth/signup', { name: 'X', email: 'ALICE@example.com', password: 'password123', workspaceName: 'Y' })).status, 409);
  assert.equal((await client()('POST', '/api/auth/signup', { name: 'X', email: 'x@example.com', password: 'short', workspaceName: 'Y' })).status, 400);

  // Bob joins with the invite code.
  const bob = client();
  r = await bob('POST', '/api/auth/signup', { name: 'Bob', email: 'bob@example.com', password: 'password123', inviteCode: invite.toLowerCase() });
  assert.equal(r.status, 201);
  assert.equal((await bob('GET', '/api/workspace/members')).data.length, 2);
  assert.equal((await bob('POST', '/api/workspace/invite-code')).status, 403, 'members cannot rotate code');

  // Restaurants: saved and one-off.
  const tacos = (await alice('POST', '/api/restaurants', { name: 'Taco Palace', cuisine: 'Mexican', website: 'tacos.example.com' })).data;
  assert.equal(tacos.website, 'https://tacos.example.com/');
  const pho = (await alice('POST', '/api/restaurants', { name: 'Pho Real' })).data;
  const oneoff = (await bob('POST', '/api/restaurants', { name: 'Food Truck', saved: false })).data;
  assert.equal(oneoff.saved, 0);
  assert.equal((await alice('GET', '/api/restaurants?saved=1')).data.length, 2);
  assert.equal((await alice('GET', '/api/restaurants')).data.length, 3);
  assert.equal((await alice('POST', '/api/restaurants', { name: 'Bad', website: 'javascript:alert(1)' })).status, 400);

  // Spins need 2+ restaurants; server picks a winner from the candidates.
  assert.equal((await alice('POST', '/api/spins', { restaurant_ids: [tacos.id] })).status, 400);
  const counts = {};
  for (let i = 0; i < 30; i++) {
    r = await alice('POST', '/api/spins', { restaurant_ids: [tacos.id, pho.id, oneoff.id], meal_type: 'lunch' });
    assert.equal(r.status, 201);
    assert.equal(r.data.candidates[r.data.winner_index].id, r.data.winner.id);
    counts[r.data.winner.id] = (counts[r.data.winner.id] || 0) + 1;
  }
  assert.ok(Object.keys(counts).length >= 2, 'winners should vary');
  const spinId = r.data.spin_id;

  // Orders: by person id and by new name, with save_item.
  const people = (await alice('GET', '/api/people')).data;
  assert.deepEqual(people.map((p) => p.name).sort(), ['Alice', 'Bob']);
  const alicePerson = people.find((p) => p.name === 'Alice');
  r = await alice('POST', '/api/orders', { restaurant_id: tacos.id, person_id: alicePerson.id, item: 'Al pastor', spin_id: spinId, save_item: true });
  assert.equal(r.status, 201);
  await alice('POST', '/api/orders', { restaurant_id: tacos.id, person_id: alicePerson.id, item: 'al pastor', ordered_on: '2026-01-05' });
  r = await alice('POST', '/api/orders', { restaurant_id: tacos.id, person_name: 'Carol', item: 'Burrito' });
  assert.equal(r.data.person_name, 'Carol');

  const detail = (await alice('GET', `/api/restaurants/${tacos.id}`)).data;
  assert.equal(detail.items.length, 1, 'save_item adds the dish once');
  assert.equal(detail.orders.length, 3);
  assert.equal(detail.usuals.find((u) => u.person_name === 'Alice').item, 'Al pastor');

  const stats = (await alice('GET', '/api/stats')).data;
  assert.equal(stats.totals.spins, 30);
  assert.equal(stats.totals.orders, 3);
  assert.equal(stats.most_ordered_items[0].times, 2);
  assert.equal(stats.favorites.find((f) => f.name === 'Alice').times, 2);
  assert.equal(stats.by_weekday.length, 7);

  // A different workspace can't see or touch any of this.
  const eve = client();
  await eve('POST', '/api/auth/signup', { name: 'Eve', email: 'eve@example.com', password: 'password123', workspaceName: 'Other' });
  assert.equal((await eve('GET', '/api/restaurants')).data.length, 0);
  assert.equal((await eve('GET', `/api/restaurants/${tacos.id}`)).status, 404);
  assert.equal((await eve('DELETE', `/api/restaurants/${tacos.id}`)).status, 404);
  assert.equal((await eve('POST', '/api/spins', { restaurant_ids: [tacos.id, pho.id] })).status, 404);
  assert.equal((await eve('POST', '/api/orders', { restaurant_id: tacos.id, person_name: 'Eve', item: 'x' })).status, 404);
  assert.equal((await eve('GET', '/api/spins')).data.length, 0);
  assert.equal((await eve('GET', '/api/stats')).data.totals.spins, 0);
});

test('menu upload, download, type checks and isolation', async () => {
  const a = client();
  await a('POST', '/api/auth/signup', { name: 'Dee', email: 'dee@example.com', password: 'password123', workspaceName: 'Menus Inc' });
  const r = (await a('POST', '/api/restaurants', { name: 'Diner' })).data;

  const pdf = new FormData();
  pdf.append('meal_type', 'breakfast');
  pdf.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'breakfast menu.pdf');
  let res = await a('POST', `/api/restaurants/${r.id}/menus`, undefined, { form: pdf });
  assert.equal(res.status, 201);
  assert.equal(res.data.meal_type, 'breakfast');
  const menuId = res.data.id;

  res = await a('GET', `/api/menus/${menuId}/file`);
  assert.equal(res.status, 200);
  assert.equal(res.data, '%PDF-1.4 test');

  const html = new FormData();
  html.append('meal_type', 'lunch');
  html.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  assert.equal((await a('POST', `/api/restaurants/${r.id}/menus`, undefined, { form: html })).status, 400);

  const badMeal = new FormData();
  badMeal.append('meal_type', 'brunch');
  badMeal.append('file', new Blob(['x'], { type: 'image/png' }), 'x.png');
  assert.equal((await a('POST', `/api/restaurants/${r.id}/menus`, undefined, { form: badMeal })).status, 400);

  assert.equal((await a('PATCH', `/api/menus/${menuId}`, { meal_type: 'catering' })).status, 200);
  assert.equal((await a('GET', `/api/restaurants/${r.id}`)).data.menus[0].meal_type, 'catering');

  const other = client();
  await other('POST', '/api/auth/signup', { name: 'Zed', email: 'zed@example.com', password: 'password123', workspaceName: 'Z' });
  assert.equal((await other('GET', `/api/menus/${menuId}/file`)).status, 404);
  assert.equal((await client()('GET', `/api/menus/${menuId}/file`)).status, 401);

  assert.equal((await a('DELETE', `/api/menus/${menuId}`)).status, 200);
  assert.equal(fs.readdirSync(uploadDir).length, 0, 'file removed from disk');
});

test('login, logout, wrong password and cross-site block', async () => {
  const c = client();
  await c('POST', '/api/auth/signup', { name: 'Lou', email: 'lou@example.com', password: 'password123', workspaceName: 'L' });
  assert.equal((await c('POST', '/api/auth/logout')).status, 200);
  assert.equal((await c('GET', '/api/restaurants')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'lou@example.com', password: 'nope-nope' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'LOU@example.com', password: 'password123' })).status, 200);
  assert.equal((await c('GET', '/api/restaurants')).status, 200);

  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ email: 'lou@example.com', password: 'password123' }),
  });
  assert.equal(res.status, 403);
});

test('forgot password: email link resets password once, old logins end', async () => {
  const sent = [];
  const app = createApp({
    db: openDb(':memory:'),
    uploadDir,
    publicUrl: 'https://eatatrandom.example/',
    sendMail: async (msg) => { sent.push(msg); },
  });
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body, cookie) => fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  try {
    const signup = await post('/api/auth/signup', { name: 'Rita', email: 'rita@example.com', password: 'oldpassword1', workspaceName: 'R' });
    const oldCookie = signup.headers.get('set-cookie').split(';')[0];

    // Unknown email: same answer, no email sent.
    let r = await post('/api/auth/forgot', { email: 'nobody@example.com' });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 0);

    r = await post('/api/auth/forgot', { email: 'RITA@example.com' });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'rita@example.com');
    const link = sent[0].text.match(/https:\/\/eatatrandom\.example\/\?reset=([\w-]+)/);
    assert.ok(link, 'email contains reset link on the public URL');
    const token = link[1];

    // A second request within a minute doesn't send another email.
    await post('/api/auth/forgot', { email: 'rita@example.com' });
    assert.equal(sent.length, 1);

    assert.equal((await post('/api/auth/reset', { token: 'wrong', password: 'newpassword1' })).status, 400);
    assert.equal((await post('/api/auth/reset', { token, password: 'short' })).status, 400);

    r = await post('/api/auth/reset', { token, password: 'newpassword1' });
    assert.equal(r.status, 200);
    assert.ok(r.headers.get('set-cookie'), 'logged in after reset');

    // Link works only once; old session is gone; old password fails; new one works.
    assert.equal((await post('/api/auth/reset', { token, password: 'another-pass1' })).status, 400);
    assert.equal((await fetch(`${url}/api/restaurants`, { headers: { cookie: oldCookie } })).status, 401);
    assert.equal((await post('/api/auth/login', { email: 'rita@example.com', password: 'oldpassword1' })).status, 401);
    assert.equal((await post('/api/auth/login', { email: 'rita@example.com', password: 'newpassword1' })).status, 200);
  } finally {
    srv.close();
  }
});
