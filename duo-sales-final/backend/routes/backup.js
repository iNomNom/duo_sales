const router = require('express').Router();
const { db, openSqliteFile } = require('../models/db');
const auth = require('../middleware/auth');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Download database backup (admin only)
// Generates a complete portable SQLite .db snapshot of all tables.
router.get('/download', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  const timestamp = new Date().toISOString().split('T')[0];
  const filename = `duo_sales_backup_${timestamp}.db`;
  const tmpPath = path.join(os.tmpdir(), `duo_backup_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);

  try {
    if (!db.isPostgres) {
      await db.exec(`VACUUM INTO '${tmpPath}'`);
    } else {
      const [users, sales, notifications, notes] = await Promise.all([
        db.all('SELECT * FROM users ORDER BY id ASC'),
        db.all('SELECT * FROM sales ORDER BY id ASC'),
        db.all('SELECT * FROM notifications ORDER BY id ASC'),
        db.all('SELECT * FROM notes ORDER BY id ASC'),
      ]);

      const snap = openSqliteFile(tmpPath);
      try {
        snap.exec(`
          PRAGMA foreign_keys = OFF;
          CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'agent',
            sales_cycle_start INTEGER DEFAULT 1,
            created_at TEXT
          );
          CREATE TABLE sales (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT, agent_name TEXT, carrier_name TEXT, email TEXT,
            lane_details TEXT, amount REAL DEFAULT 0, purpose TEXT,
            lane_start_date TEXT, truck TEXT, phone_number TEXT,
            company_name TEXT, address TEXT, acc_type TEXT,
            status TEXT DEFAULT 'Pending', closed_by TEXT, notes TEXT,
            created_by INTEGER, created_at TEXT, updated_at TEXT
          );
          CREATE TABLE notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER, message TEXT, type TEXT DEFAULT 'info',
            read INTEGER DEFAULT 0, created_at TEXT
          );
          CREATE TABLE notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL, title TEXT DEFAULT '', body TEXT DEFAULT '',
            content_html TEXT DEFAULT '', color TEXT DEFAULT 'default',
            is_pinned INTEGER DEFAULT 0, is_archived INTEGER DEFAULT 0, is_trashed INTEGER DEFAULT 0,
            sort_order INTEGER DEFAULT 0, trashed_at TEXT, created_at TEXT, updated_at TEXT
          );
        `);

        const insUser = snap.prepare('INSERT INTO users (id, name, email, password, role, sales_cycle_start, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        const insSale = snap.prepare('INSERT INTO sales (id, date, agent_name, carrier_name, email, lane_details, amount, purpose, lane_start_date, truck, phone_number, company_name, address, acc_type, status, closed_by, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
        const insNotif = snap.prepare('INSERT INTO notifications (id, user_id, message, type, read, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        const insNote = snap.prepare('INSERT INTO notes (id, user_id, title, body, content_html, color, is_pinned, is_archived, is_trashed, sort_order, trashed_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');

        const writeAll = snap.transaction(() => {
          for (const u of users) insUser.run(u.id, u.name, u.email, u.password, u.role, u.sales_cycle_start ?? 1, u.created_at ?? null);
          for (const s of sales) insSale.run(s.id, s.date, s.agent_name, s.carrier_name, s.email, s.lane_details, s.amount ?? 0, s.purpose, s.lane_start_date, s.truck, s.phone_number, s.company_name, s.address, s.acc_type, s.status, s.closed_by, s.notes, s.created_by, s.created_at, s.updated_at);
          for (const n of notifications) insNotif.run(n.id, n.user_id, n.message, n.type, n.read ? 1 : 0, n.created_at);
          for (const nt of notes) insNote.run(nt.id, nt.user_id, nt.title ?? '', nt.body ?? '', nt.content_html ?? '', nt.color || 'default', nt.is_pinned ? 1 : 0, nt.is_archived ? 1 : 0, nt.is_trashed ? 1 : 0, nt.sort_order ?? 0, nt.trashed_at ?? null, nt.created_at, nt.updated_at);
        });
        writeAll();
      } finally {
        try { snap.close(); } catch {}
      }
    }

    res.download(tmpPath, filename, (err) => {
      if (fs.existsSync(tmpPath)) { try { fs.unlinkSync(tmpPath); } catch {} }
      if (err) console.error('Download error:', err.message);
    });
  } catch (err) {
    if (fs.existsSync(tmpPath)) { try { fs.unlinkSync(tmpPath); } catch {} }
    console.error('Backup failed:', err.message);
    res.status(500).json({ error: 'Backup failed: ' + err.message });
  }
});

// Sync to Google Sheets (admin only)
router.post('/sync-sheets', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const googleSheets = require('../services/googleSheets');
    const sales = await db.all('SELECT * FROM sales ORDER BY created_at DESC');
    const result = await googleSheets.bulkSync(sales);
    if (result.success) {
      res.json({ message: `Synced ${result.count} sales to Google Sheets` });
    } else {
      res.status(500).json({ error: result.error || 'Sync failed' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message || 'Sync failed' });
  }
});

module.exports = router;
