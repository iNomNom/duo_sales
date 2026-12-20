const router = require('express').Router();
const { db } = require('../models/db');
const auth = require('../middleware/auth');

const NOTE_COLORS = [
  'default', 'red', 'orange', 'yellow', 'green',
  'teal', 'blue', 'purple', 'pink', 'gray'
];
const TITLE_MAX = 1000;
const BODY_MAX = 100000;
const HTML_MAX = 500000;
const TRASH_RETENTION_DAYS = Math.max(1, parseInt(process.env.TRASH_RETENTION_DAYS, 10) || 30);

const nowIso = () => new Date().toISOString();

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function htmlToPlainText(html) {
  if (!html || typeof html !== 'string') return '';
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeBasicEntities(withBreaks)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hasStructuralContent(html) {
  if (!html || typeof html !== 'string') return false;
  return /<(ul|ol|pre|blockquote|hr|h[1-6])\b/i.test(html);
}

async function purgeExpiredTrash() {
  const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.run('DELETE FROM notes WHERE is_trashed = 1 AND trashed_at IS NOT NULL AND trashed_at < ?', cutoff);
}

async function getOwnedNote(id, userId) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  return db.get('SELECT * FROM notes WHERE id = ? AND user_id = ?', numId, userId);
}

function serialize(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title || '',
    body: row.body || '',
    contentHtml: row.content_html || '',
    color: row.color || 'default',
    isPinned: !!row.is_pinned,
    isArchived: !!row.is_archived,
    isTrashed: !!row.is_trashed,
    sortOrder: row.sort_order != null ? row.sort_order : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function pickUpdates(body) {
  const updates = {};
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.length > TITLE_MAX) return { error: 'Invalid title' };
    updates.title = body.title;
  }
  if (body.body !== undefined) {
    if (typeof body.body !== 'string' || body.body.length > BODY_MAX) return { error: 'Invalid body' };
    updates.body = body.body;
  }
  if (body.contentHtml !== undefined) {
    if (typeof body.contentHtml !== 'string' || body.contentHtml.length > HTML_MAX) return { error: 'Invalid contentHtml' };
    updates.content_html = body.contentHtml;
    if (body.body === undefined) {
      updates.body = htmlToPlainText(body.contentHtml).slice(0, BODY_MAX);
    }
  } else if (body.body !== undefined) {
    updates.content_html = '';
  }
  if (body.color !== undefined) {
    if (!NOTE_COLORS.includes(body.color)) return { error: 'Invalid color' };
    updates.color = body.color;
  }
  if (body.isPinned !== undefined) {
    updates.is_pinned = body.isPinned ? 1 : 0;
    if (updates.is_pinned) updates.is_archived = 0;
  }
  if (body.isArchived !== undefined) {
    updates.is_archived = body.isArchived ? 1 : 0;
    if (updates.is_archived) updates.is_pinned = 0;
  }
  if (body.isTrashed !== undefined) {
    updates.is_trashed = body.isTrashed ? 1 : 0;
    updates.trashed_at = body.isTrashed ? nowIso() : null;
    if (updates.is_trashed) { updates.is_pinned = 0; updates.is_archived = 0; }
  }
  return { updates };
}

router.get('/', auth, async (req, res, next) => {
  try {
    await purgeExpiredTrash();
    const rows = await db.all(
      'SELECT * FROM notes WHERE user_id = ? ORDER BY is_pinned DESC, sort_order ASC, updated_at DESC',
      req.user.id
    );
    res.json(rows.map(serialize));
  } catch (err) { next(err); }
});

router.post('/', auth, async (req, res, next) => {
  try {
    const { updates, error } = pickUpdates(req.body || {});
    if (error) return res.status(400).json({ error });

    const title = updates.title !== undefined ? updates.title : '';
    const contentHtml = updates.content_html !== undefined ? updates.content_html : '';
    const bodyText = updates.body !== undefined ? updates.body : htmlToPlainText(contentHtml).slice(0, BODY_MAX);

    if (!title.trim() && !bodyText.trim() && !hasStructuralContent(contentHtml)) {
      return res.status(400).json({ error: 'Note is empty' });
    }

    const color = updates.color || 'default';
    const isPinned = updates.is_pinned || 0;
    const isArchived = updates.is_archived || 0;
    const now = nowIso();

    const minRow = await db.get(
      'SELECT MIN(sort_order) AS m FROM notes WHERE user_id = ? AND is_pinned = 0',
      req.user.id
    );
    const sortOrder = (minRow && minRow.m != null ? minRow.m : 0) - 1;

    const info = await db.run(`
      INSERT INTO notes (user_id, title, body, content_html, color, is_pinned, is_archived, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, req.user.id, title, bodyText, contentHtml, color, isPinned, isArchived, sortOrder, now, now);

    res.status(201).json(serialize(await getOwnedNote(info.lastInsertRowid, req.user.id)));
  } catch (err) { next(err); }
});

router.put('/:id', auth, async (req, res, next) => {
  try {
    const note = await getOwnedNote(req.params.id, req.user.id);
    if (!note) return res.status(404).json({ error: 'Note not found' });

    const { updates, error } = pickUpdates(req.body || {});
    if (error) return res.status(400).json({ error });
    if (Object.keys(updates).length === 0) return res.json(serialize(note));

    const expected = req.body.expectedUpdatedAt;
    if (expected && note.updated_at && expected !== note.updated_at) {
      return res.status(409).json({ error: 'Stale update', note: serialize(note) });
    }

    const sets = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = Object.values(updates);
    await db.run(
      `UPDATE notes SET ${sets}, updated_at = ? WHERE id = ? AND user_id = ?`,
      ...values, nowIso(), note.id, req.user.id
    );

    res.json(serialize(await getOwnedNote(note.id, req.user.id)));
  } catch (err) { next(err); }
});

router.post('/reorder', auth, async (req, res, next) => {
  try {
    const order = req.body && req.body.order;
    if (!Array.isArray(order)) return res.status(400).json({ error: 'order array required' });

    await db.transaction(async (tx) => {
      for (const entry of order.slice(0, 5000)) {
        if (!entry || !Number.isInteger(entry.id) || !Number.isInteger(entry.sortOrder)) continue;
        const pin = entry.isPinned === undefined ? null : (entry.isPinned ? 1 : 0);
        await tx.run(
          'UPDATE notes SET sort_order = ?, is_pinned = COALESCE(?, is_pinned) WHERE id = ? AND user_id = ?',
          entry.sortOrder, pin, entry.id, req.user.id
        );
      }
    });

    res.json({ message: 'Order saved' });
  } catch (err) { next(err); }
});

router.delete('/trash', auth, async (req, res, next) => {
  try {
    const info = await db.run('DELETE FROM notes WHERE user_id = ? AND is_trashed = 1', req.user.id);
    res.json({ message: 'Trash emptied', deleted: info.changes });
  } catch (err) { next(err); }
});

router.delete('/:id', auth, async (req, res, next) => {
  try {
    const note = await getOwnedNote(req.params.id, req.user.id);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await db.run('DELETE FROM notes WHERE id = ? AND user_id = ?', note.id, req.user.id);
    res.json({ message: 'Note deleted' });
  } catch (err) { next(err); }
});

module.exports = router;
