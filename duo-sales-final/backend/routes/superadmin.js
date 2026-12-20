const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { db, openSqliteFile } = require('../models/db');

const SECRET = process.env.JWT_SECRET || 'duo_secret_change_in_production';
const SUPERADMIN_KEY = 'Nomi@Nice1';

function superadminAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Session authentication token required' });
  try {
    const decoded = jwt.verify(token, SECRET);
    if (decoded.type !== 'superadmin') {
      return res.status(403).json({ error: 'Superadmin privileges required' });
    }
    next();
  } catch {
    res.status(401).json({ error: 'Superadmin token expired or invalid' });
  }
}

router.post('/verify', (req, res) => {
  const { secretKey } = req.body;
  if (!secretKey) return res.status(400).json({ error: 'Secret key required' });
  if (secretKey !== SUPERADMIN_KEY) {
    return res.status(401).json({ error: 'Invalid secret key' });
  }
  const token = jwt.sign(
    { type: 'superadmin', iat: Math.floor(Date.now() / 1000) },
    SECRET,
    { expiresIn: '2h' }
  );
  res.json({ token, message: 'Superadmin access granted' });
});

router.get('/admins', superadminAuth, async (req, res) => {
  try {
    const admins = await db.all(
      "SELECT id, name, email, role, sales_cycle_start, created_at FROM users WHERE role IN ('admin', 'manager') ORDER BY role, name"
    );
    res.json(admins);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/users', superadminAuth, async (req, res) => {
  try {
    const users = await db.all(
      'SELECT id, name, email, role, sales_cycle_start, created_at FROM users ORDER BY role, name'
    );
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/users/:id/password', superadminAuth, async (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  const uid = Number(req.params.id);
  if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
  try {
    const targetUser = await db.get('SELECT id, name, email FROM users WHERE id = ?', uid);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    const hash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE users SET password = ? WHERE id = ?', hash, uid);
    res.json({ message: `Password updated for ${targetUser.name} (${targetUser.email})` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/users/:id', superadminAuth, async (req, res) => {
  const uid = Number(req.params.id);
  if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
  try {
    const targetUser = await db.get('SELECT id, name, email, role FROM users WHERE id = ?', uid);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    if (targetUser.role === 'admin') {
      const adminCount = await db.get("SELECT COUNT(*) as count FROM users WHERE role = 'admin'");
      if (adminCount.count <= 1) {
        return res.status(400).json({ error: 'Cannot delete the last admin account' });
      }
    }
    await db.run('DELETE FROM users WHERE id = ?', uid);
    res.json({ message: `User ${targetUser.name} deleted successfully` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/admins', superadminAuth, async (req, res) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'Name, email, and password required' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const normEmail = email.toLowerCase().trim();
  const userRole = role || 'admin';
  if (!['admin', 'manager'].includes(userRole)) {
    return res.status(400).json({ error: 'Role must be admin or manager' });
  }
  try {
    const exists = await db.get('SELECT id FROM users WHERE email = ?', normEmail);
    if (exists) return res.status(400).json({ error: 'Email already registered' });
    const hash = bcrypt.hashSync(password, 10);
    const result = await db.run(
      'INSERT INTO users (name, email, password, role, sales_cycle_start) VALUES (?, ?, ?, ?, ?)',
      name, normEmail, hash, userRole, 1
    );
    res.json({ message: `${userRole} created successfully`, id: result.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/impersonate/:id', superadminAuth, async (req, res) => {
  const uid = Number(req.params.id);
  if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
  try {
    const targetUser = await db.get(
      'SELECT id, name, email, role, sales_cycle_start FROM users WHERE id = ?', uid
    );
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    const token = jwt.sign(
      {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: targetUser.role,
        sales_cycle_start: targetUser.sales_cycle_start || 1,
        impersonatedBy: 'superadmin',
        type: 'access',
      },
      SECRET,
      { expiresIn: '2h' }
    );
    const refreshToken = jwt.sign(
      { id: targetUser.id, type: 'refresh', impersonatedBy: 'superadmin' },
      SECRET,
      { expiresIn: '30d' }
    );
    res.json({
      token,
      refreshToken,
      user: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: targetUser.role,
        sales_cycle_start: targetUser.sales_cycle_start || 1,
        impersonatedBy: 'superadmin',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/db-stats', superadminAuth, async (_req, res) => {
  try {
    const [u, s, n, nt] = await Promise.all([
      db.get('SELECT COUNT(*) as count FROM users'),
      db.get('SELECT COUNT(*) as count FROM sales'),
      db.get('SELECT COUNT(*) as count FROM notifications'),
      db.get('SELECT COUNT(*) as count FROM notes'),
    ]);
    res.json({
      engine: db.isPostgres ? 'Supabase PostgreSQL' : 'SQLite',
      counts: {
        users: u?.count || 0,
        sales: s?.count || 0,
        notifications: n?.count || 0,
        notes: nt?.count || 0,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload & atomically restore a SQLite .db backup downloaded by Admin into Supabase
router.post('/restore-db', superadminAuth, express.raw({ type: '*/*', limit: '100mb' }), async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
    return res.status(400).json({ error: 'Invalid SQLite .db file. Upload a backup downloaded by Admin.' });
  }

  const tmpPath = path.join(os.tmpdir(), `duo_restore_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
  let src = null;

  try {
    fs.writeFileSync(tmpPath, buf);
    src = openSqliteFile(tmpPath);

    const tables = new Set(
      src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
    );
    if (!tables.has('users') || !tables.has('sales')) {
      return res.status(400).json({ error: 'Uploaded .db is missing required users/sales tables.' });
    }

    const nowIso = new Date().toISOString();
    const rawUsers = src.prepare('SELECT * FROM users ORDER BY id ASC').all();
    if (!rawUsers.length) {
      return res.status(400).json({ error: 'Uploaded .db contains 0 users; restore aborted.' });
    }

    const seenEmails = new Set();
    const userRows = [];
    const validUserIds = new Set();
    let fallbackAdminId = null;

    for (const u of rawUsers) {
      const uid = Number(u.id);
      if (!Number.isInteger(uid) || uid <= 0) continue;
      let email = String(u.email || '').trim().toLowerCase();
      if (!email) email = `user_${uid}@restored.local`;
      if (seenEmails.has(email)) email = `${uid}_${email}`;
      seenEmails.add(email);
      const role = u.role || 'agent';
      const cycle = u.sales_cycle_start != null
        ? Number(u.sales_cycle_start)
        : (u.billing_cycle_start != null ? Number(u.billing_cycle_start) : 1);
      validUserIds.add(uid);
      if (fallbackAdminId === null && role === 'admin') fallbackAdminId = uid;
      userRows.push([
        uid,
        String(u.name || email),
        email,
        String(u.password || ''),
        role,
        Number.isFinite(cycle) ? cycle : 1,
        u.created_at || nowIso,
      ]);
    }
    if (fallbackAdminId === null && userRows.length) fallbackAdminId = userRows[0][0];

    const rawSales = src.prepare('SELECT * FROM sales ORDER BY id ASC').all();
    const saleRows = rawSales.map(s => [
      Number(s.id),
      s.date ?? null,
      s.agent_name ?? null,
      s.carrier_name ?? null,
      s.email ?? null,
      s.lane_details ?? null,
      s.amount != null && s.amount !== '' ? Number(s.amount) || 0 : 0,
      s.purpose ?? null,
      s.lane_start_date ?? null,
      s.truck ?? null,
      s.phone_number ?? null,
      s.company_name ?? null,
      s.address ?? null,
      s.acc_type ?? null,
      s.status || 'Pending',
      s.closed_by ?? null,
      s.notes ?? null,
      (s.created_by != null && validUserIds.has(Number(s.created_by))) ? Number(s.created_by) : null,
      s.created_at || nowIso,
      s.updated_at || s.created_at || nowIso,
    ]).filter(r => Number.isInteger(r[0]) && r[0] > 0);

    const rawNotifs = tables.has('notifications')
      ? src.prepare('SELECT * FROM notifications ORDER BY id ASC').all()
      : [];
    const notifRows = rawNotifs
      .filter(n => n.user_id == null || validUserIds.has(Number(n.user_id)))
      .map(n => [
        Number(n.id),
        n.user_id != null ? Number(n.user_id) : null,
        n.message ?? null,
        n.type || 'info',
        n.read ? 1 : 0,
        n.created_at || nowIso,
      ])
      .filter(r => Number.isInteger(r[0]) && r[0] > 0);

    const rawNotes = tables.has('notes')
      ? src.prepare('SELECT * FROM notes ORDER BY id ASC').all()
      : [];
    const noteRows = rawNotes
      .map(nt => [
        Number(nt.id),
        validUserIds.has(Number(nt.user_id)) ? Number(nt.user_id) : fallbackAdminId,
        nt.title ?? '',
        nt.body ?? '',
        nt.content_html ?? '',
        nt.color || 'default',
        nt.is_pinned ? 1 : 0,
        nt.is_archived ? 1 : 0,
        nt.is_trashed ? 1 : 0,
        nt.sort_order != null ? Number(nt.sort_order) || 0 : 0,
        nt.trashed_at ?? null,
        nt.created_at || nowIso,
        nt.updated_at || nt.created_at || nowIso,
      ])
      .filter(r => Number.isInteger(r[0]) && r[0] > 0 && r[1] != null);

    try { src.close(); src = null; } catch {}

    await db.transaction(async (tx) => {
      if (tx.isPostgres) {
        await tx.exec('TRUNCATE TABLE notes, notifications, sales, users RESTART IDENTITY CASCADE');
      } else {
        await tx.run('DELETE FROM notifications');
        await tx.run('DELETE FROM notes');
        await tx.run('DELETE FROM sales');
        await tx.run('DELETE FROM users');
      }

      async function insertBatch(table, cols, rows, chunkSize = 200) {
        if (!rows.length) return;
        if (!tx.isPostgres) {
          const ph = cols.map(() => '?').join(',');
          const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${ph})`;
          for (const row of rows) await tx.run(sql, ...row);
          return;
        }
        for (let i = 0; i < rows.length; i += chunkSize) {
          const slice = rows.slice(i, i + chunkSize);
          const params = [];
          const tuples = slice.map((row) => {
            const phs = row.map((val) => {
              params.push(val === undefined ? null : val);
              return `$${params.length}`;
            });
            return `(${phs.join(',')})`;
          });
          await tx.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}`, params);
        }
      }

      await insertBatch('users', ['id', 'name', 'email', 'password', 'role', 'sales_cycle_start', 'created_at'], userRows);
      await insertBatch('sales', [
        'id', 'date', 'agent_name', 'carrier_name', 'email', 'lane_details', 'amount',
        'purpose', 'lane_start_date', 'truck', 'phone_number', 'company_name',
        'address', 'acc_type', 'status', 'closed_by', 'notes', 'created_by', 'created_at', 'updated_at'
      ], saleRows);
      await insertBatch('notifications', ['id', 'user_id', 'message', 'type', 'read', 'created_at'], notifRows);
      await insertBatch('notes', [
        'id', 'user_id', 'title', 'body', 'content_html', 'color',
        'is_pinned', 'is_archived', 'is_trashed', 'sort_order', 'trashed_at', 'created_at', 'updated_at'
      ], noteRows);

      if (tx.isPostgres) {
        for (const tbl of ['users', 'sales', 'notifications', 'notes']) {
          await tx.query(
            `SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${tbl}), 1), (SELECT COUNT(*) > 0 FROM ${tbl}))`
          );
        }
      }
    });

    res.json({
      message: 'Database restored successfully with all records preserved.',
      counts: {
        users: userRows.length,
        sales: saleRows.length,
        notifications: notifRows.length,
        notes: noteRows.length,
      },
    });
  } catch (err) {
    console.error('Database restore failed:', err);
    res.status(500).json({ error: 'Restore failed: ' + err.message });
  } finally {
    if (src) { try { src.close(); } catch {} }
    if (fs.existsSync(tmpPath)) { try { fs.unlinkSync(tmpPath); } catch {} }
  }
});

module.exports = router;
