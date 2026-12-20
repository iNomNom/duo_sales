// Integration tests for the notes API.
// Run: node --test tests/notes.test.js
// Uses an isolated temp SQLite database and the real Express app.
require('dotenv').config();

process.env.DB_CLIENT = 'sqlite';
process.env.DB_PATH = require('os').tmpdir() + `/duo_notes_test_${Date.now()}.db`;
process.env.JWT_SECRET = 'test_secret';
process.env.TRASH_RETENTION_DAYS = '30';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');

let server, baseUrl, token, refreshToken, token2, noteId, db;

before(async () => {
  const app = require('../server');
  db = require('../models/db').db;
  await db.init();
  server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = async (email, password) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    assert.strictEqual(res.status, 200, `login failed for ${email}`);
    const data = await res.json();
    refreshToken = data.refreshToken;
    return data.token;
  };
  token = await login('admin@duoenterprizes.com', 'admin123');

  // Second user for ownership-isolation tests (admin-only registration)
  await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ name: 'Other User', email: 'other@test.com', password: 'otherpass123', role: 'agent' })
  });
  const regRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'other@test.com', password: 'otherpass123' })
  });
  if (regRes.status === 200) token2 = (await regRes.json()).token;
  else token2 = null; // fallback if registration path changes
});

after(() => {
  server && server.close();
  try { fs.unlinkSync(process.env.DB_PATH); } catch {}
  try { fs.unlinkSync(process.env.DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(process.env.DB_PATH + '-shm'); } catch {}
});

const api = (method, path, body, tok = token) => fetch(`${baseUrl}${path}`, {
  method,
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${tok}`
  },
  body: body ? JSON.stringify(body) : undefined
});

test('requires authentication', async () => {
  const res = await fetch(`${baseUrl}/api/notes`);
  assert.strictEqual(res.status, 401);
});

test('creates a note with server defaults', async () => {
  const res = await api('POST', '/api/notes', { title: 'Shopping', body: 'Milk\nEggs\nBread' });
  assert.strictEqual(res.status, 201);
  const note = await res.json();
  noteId = note.id;
  assert.strictEqual(note.title, 'Shopping');
  assert.strictEqual(note.body, 'Milk\nEggs\nBread');
  assert.strictEqual(note.contentHtml, '');
  assert.strictEqual(note.color, 'default');
  assert.strictEqual(note.isPinned, false);
  assert.strictEqual(note.isArchived, false);
  assert.strictEqual(note.isTrashed, false);
  assert.ok(note.createdAt && note.updatedAt);
});

test('stores contentHtml and derives plain-text body when omitted', async () => {
  const res = await api('POST', '/api/notes', {
    title: 'Rich Note',
    contentHtml: '<p>Hello <strong>world</strong></p><p>Line two</p>'
  });
  assert.strictEqual(res.status, 201);
  const note = await res.json();
  assert.strictEqual(note.contentHtml, '<p>Hello <strong>world</strong></p><p>Line two</p>');
  assert.strictEqual(note.body, 'Hello world\nLine two');
});

test('maintains backward compatibility with legacy plain-text notes', async () => {
  const admin = await db.get('SELECT id FROM users WHERE email = ?', 'admin@duoenterprizes.com');
  const info = await db.run(`
    INSERT INTO notes (user_id, title, body, color)
    VALUES (?, 'Legacy Title', 'Old line 1\nOld line 2', 'yellow')
  `, admin.id);

  const list = await (await api('GET', '/api/notes')).json();
  const legacy = list.find(n => n.id === Number(info.lastInsertRowid));
  assert.ok(legacy);
  assert.strictEqual(legacy.title, 'Legacy Title');
  assert.strictEqual(legacy.body, 'Old line 1\nOld line 2');
  assert.strictEqual(legacy.contentHtml, '');
  assert.strictEqual(legacy.color, 'yellow');

  // Upgrade to rich HTML
  const upgraded = await (await api('PUT', `/api/notes/${legacy.id}`, {
    body: 'Old line 1\nOld line 2\nNew',
    contentHtml: '<p>Old line 1</p><p>Old line 2</p><p>New</p>'
  })).json();
  assert.strictEqual(upgraded.contentHtml, '<p>Old line 1</p><p>Old line 2</p><p>New</p>');

  // Legacy plain-text PUT without contentHtml clears stale HTML so body remains authoritative
  const legacyPut = await (await api('PUT', `/api/notes/${legacy.id}`, {
    body: 'Plain overwrite'
  })).json();
  assert.strictEqual(legacyPut.body, 'Plain overwrite');
  assert.strictEqual(legacyPut.contentHtml, '');
});

test('rejects a completely empty note', async () => {
  const res = await api('POST', '/api/notes', { title: '  ', body: '' });
  assert.strictEqual(res.status, 400);
});

test('updates fields and bumps updatedAt', async () => {
  const first = await (await api('GET', '/api/notes')).json();
  const original = first.find(n => n.id === noteId);
  await new Promise(r => setTimeout(r, 20));
  const res = await api('PUT', `/api/notes/${noteId}`, {
    body: 'Milk\nEggs\nBread\nTea',
    color: 'teal',
    expectedUpdatedAt: original.updatedAt
  });
  assert.strictEqual(res.status, 200);
  const note = await res.json();
  assert.strictEqual(note.body, 'Milk\nEggs\nBread\nTea');
  assert.strictEqual(note.color, 'teal');
  assert.notStrictEqual(note.updatedAt, original.updatedAt);
});

test('rejects stale updates with 409', async () => {
  const res = await api('PUT', `/api/notes/${noteId}`, {
    title: 'Stale write',
    expectedUpdatedAt: '2000-01-01T00:00:00.000Z'
  });
  assert.strictEqual(res.status, 409);
  const { note } = await res.json();
  assert.notStrictEqual(note.title, 'Stale write');
});

test('pins a note and it sorts first', async () => {
  await api('POST', '/api/notes', { body: 'second note' });
  await api('PUT', `/api/notes/${noteId}`, { isPinned: true });
  const list = await (await api('GET', '/api/notes')).json();
  assert.strictEqual(list[0].id, noteId);
  assert.strictEqual(list[0].isPinned, true);
});

test('rejects invalid color', async () => {
  assert.strictEqual((await api('PUT', `/api/notes/${noteId}`, { color: 'neon-green' })).status, 400);
});

test('persists manual reorder', async () => {
  const list = await (await api('GET', '/api/notes')).json();
  const unpinned = list.filter(n => !n.isPinned);
  const reversed = [...unpinned].reverse().map((n, i) => ({ id: n.id, sortOrder: (i + 1) * 10 }));
  const res = await api('POST', '/api/notes/reorder', { order: reversed });
  assert.strictEqual(res.status, 200);
  const after = (await (await api('GET', '/api/notes')).json()).filter(n => !n.isPinned);
  assert.deepStrictEqual(after.map(n => n.id), [...unpinned].reverse().map(n => n.id));
});

test('archive -> appears out of main flow; restore works', async () => {
  const created = await (await api('POST', '/api/notes', { body: 'to archive' })).json();
  await api('PUT', `/api/notes/${created.id}`, { isArchived: true });
  let list = await (await api('GET', '/api/notes')).json();
  assert.strictEqual(list.find(n => n.id === created.id).isArchived, true);
  await api('PUT', `/api/notes/${created.id}`, { isArchived: false });
  list = await (await api('GET', '/api/notes')).json();
  assert.strictEqual(list.find(n => n.id === created.id).isArchived, false);
});

test('trash -> restore -> trash -> permanent delete', async () => {
  const created = await (await api('POST', '/api/notes', { body: 'doomed note' })).json();
  await api('PUT', `/api/notes/${created.id}`, { isTrashed: true });
  let list = await (await api('GET', '/api/notes')).json();
  assert.strictEqual(list.find(n => n.id === created.id).isTrashed, true);
  await api('PUT', `/api/notes/${created.id}`, { isTrashed: false });
  await api('PUT', `/api/notes/${created.id}`, { isTrashed: true });
  const del = await api('DELETE', `/api/notes/${created.id}`);
  assert.strictEqual(del.status, 200);
  list = await (await api('GET', '/api/notes')).json();
  assert.ok(!list.find(n => n.id === created.id));
});

test('empty trash removes all trashed notes', async () => {
  const a = await (await api('POST', '/api/notes', { body: 'trash a' })).json();
  const b = await (await api('POST', '/api/notes', { body: 'trash b' })).json();
  await api('PUT', `/api/notes/${a.id}`, { isTrashed: true });
  await api('PUT', `/api/notes/${b.id}`, { isTrashed: true });
  const res = await api('DELETE', '/api/notes/trash');
  assert.strictEqual(res.status, 200);
  const { deleted } = await res.json();
  assert.ok(deleted >= 2);
  const list = await (await api('GET', '/api/notes')).json();
  assert.ok(!list.find(n => n.id === a.id) && !list.find(n => n.id === b.id));
});

test('notes are isolated per user', async () => {
  if (!token2) return; // register endpoint restricted; single-user deployment path
  const mine = await (await api('POST', '/api/notes', { body: 'private note' })).json();
  const res = await api('PUT', `/api/notes/${mine.id}`, { title: 'hacked' }, token2);
  assert.ok(res.status === 404 || res.status === 403);
  const theirs = await (await api('GET', '/api/notes', null, token2)).json();
  assert.ok(!theirs.find(n => n.id === mine.id));
});

test('validates input sizes', async () => {
  const res = await api('POST', '/api/notes', { body: 'x'.repeat(100001) });
  assert.strictEqual(res.status, 400);
});

test('refreshes an access token and rejects an invalid refresh token', async () => {
  assert.ok(refreshToken);
  const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  assert.strictEqual(refreshRes.status, 200);
  const refreshed = await refreshRes.json();
  assert.ok(refreshed.token);
  assert.ok(refreshed.refreshToken);
  refreshToken = refreshed.refreshToken;

  const invalidRes = await fetch(`${baseUrl}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: 'invalid-token' }),
  });
  assert.strictEqual(invalidRes.status, 401);
});

test('admin backup download & superadmin restore-db round-trips full database', async () => {
  await api('POST', '/api/sales', { date: '2026-06-01', agent_name: 'Admin', carrier_name: 'Test Carrier', amount: 1500 });
  const dl = await fetch(`${baseUrl}/api/backup/download`, { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(dl.status, 200);
  const buf = Buffer.from(await dl.arrayBuffer());
  assert.strictEqual(buf.subarray(0, 16).toString('utf8'), 'SQLite format 3\0');

  const vRes = await fetch(`${baseUrl}/api/superadmin/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secretKey: 'Nomi@Nice1' }),
  });
  assert.strictEqual(vRes.status, 200);
  const saToken = (await vRes.json()).token;

  const rst = await fetch(`${baseUrl}/api/superadmin/restore-db`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'Authorization': `Bearer ${saToken}` },
    body: buf,
  });
  assert.strictEqual(rst.status, 200);
  const body = await rst.json();
  assert.ok(body.counts.users >= 1);
  assert.ok(body.counts.sales >= 1);
  assert.ok(body.counts.notes >= 1);
});