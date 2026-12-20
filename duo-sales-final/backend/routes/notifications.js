const router = require('express').Router();
const { db } = require('../models/db');
const auth = require('../middleware/auth');

// Get notifications for current user
router.get('/', auth, async (req, res, next) => {
  try {
    const notifs = await db.all(
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      req.user.id
    );
    res.json(notifs);
  } catch (err) { next(err); }
});

// Mark a single notification as read
router.put('/:id/read', auth, async (req, res, next) => {
  try {
    const nid = Number(req.params.id);
    if (Number.isInteger(nid) && nid > 0) {
      await db.run('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', nid, req.user.id);
    }
    res.json({ message: 'Marked as read' });
  } catch (err) { next(err); }
});

// Mark all notifications as read
router.put('/read-all', auth, async (req, res, next) => {
  try {
    await db.run('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0', req.user.id);
    res.json({ message: 'All marked as read' });
  } catch (err) { next(err); }
});

module.exports = router;
