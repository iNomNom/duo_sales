const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../models/db');
const auth = require('../middleware/auth');

const SECRET = process.env.JWT_SECRET || 'duo_secret_change_in_production';
const ACCESS_TOKEN_TTL = '7d';
const REFRESH_TOKEN_TTL = '30d';

function createAccessToken(user, impersonatedBy) {
  return jwt.sign(
    {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sales_cycle_start: user.sales_cycle_start || 1,
      ...(impersonatedBy ? { impersonatedBy } : {}),
      type: 'access',
    },
    SECRET,
    { expiresIn: ACCESS_TOKEN_TTL }
  );
}

function createRefreshToken(user, impersonatedBy) {
  return jwt.sign(
    { id: user.id, type: 'refresh', ...(impersonatedBy ? { impersonatedBy } : {}) },
    SECRET,
    { expiresIn: REFRESH_TOKEN_TTL }
  );
}

// Login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const user = await db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase().trim());
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = bcrypt.compareSync(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = createAccessToken(user);
    const refreshToken = createRefreshToken(user);
    res.json({
      token,
      refreshToken,
      user: {
        id: user.id, name: user.name, email: user.email,
        role: user.role,
        sales_cycle_start: user.sales_cycle_start || 1,
      },
    });
  } catch (err) { next(err); }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = req.body.refreshToken;
    if (!refreshToken) return res.status(401).json({ error: 'Refresh token required' });

    let decoded;
    try {
      decoded = jwt.verify(refreshToken, SECRET);
    } catch {
      return res.status(401).json({ error: 'Refresh token expired or invalid' });
    }

    if (decoded.type !== 'refresh' || !decoded.id) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    const user = await db.get(
      'SELECT id, name, email, role, sales_cycle_start FROM users WHERE id = ?',
      decoded.id
    );
    if (!user) return res.status(401).json({ error: 'User no longer exists' });

    res.json({
      token: createAccessToken(user, decoded.impersonatedBy),
      refreshToken: createRefreshToken(user, decoded.impersonatedBy),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        sales_cycle_start: user.sales_cycle_start || 1,
      },
    });
  } catch (err) { next(err); }
});

// Register new agent/manager (admin only)
router.post('/register', auth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const { name, email, password, role, sales_cycle_start } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });

    const normEmail = email.toLowerCase().trim();
    const exists = await db.get('SELECT id FROM users WHERE email = ?', normEmail);
    if (exists) return res.status(400).json({ error: 'Email already registered' });

    const hash = bcrypt.hashSync(password, 10);
    const cycleStart = sales_cycle_start || 1;
    const result = await db.run(
      'INSERT INTO users (name, email, password, role, sales_cycle_start) VALUES (?, ?, ?, ?, ?)',
      name, normEmail, hash, role || 'agent', cycleStart
    );
    res.json({ message: 'User created', id: result.lastInsertRowid });
  } catch (err) { next(err); }
});

// Get all users (admin/manager)
router.get('/users', auth, async (req, res, next) => {
  try {
    if (req.user.role === 'agent') return res.status(403).json({ error: 'Forbidden' });
    const users = await db.all('SELECT id, name, email, role, sales_cycle_start, created_at FROM users ORDER BY name');
    res.json(users);
  } catch (err) { next(err); }
});

// Delete user (admin only)
router.delete('/users/:id', auth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const uid = Number(req.params.id);
    if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
    await db.run('DELETE FROM users WHERE id = ?', uid);
    res.json({ message: 'User deleted' });
  } catch (err) { next(err); }
});

// Change password
router.put('/password', auth, async (req, res, next) => {
  try {
    const { current, newPassword } = req.body;
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
    if (!user || !bcrypt.compareSync(current, user.password)) return res.status(400).json({ error: 'Current password incorrect' });
    const hash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE users SET password = ? WHERE id = ?', hash, req.user.id);
    res.json({ message: 'Password updated' });
  } catch (err) { next(err); }
});

// Change user password (admin only)
router.put('/users/:id/password', auth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const uid = Number(req.params.id);
    if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const targetUser = await db.get('SELECT id FROM users WHERE id = ?', uid);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    const hash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE users SET password = ? WHERE id = ?', hash, uid);
    res.json({ message: 'Password updated successfully' });
  } catch (err) { next(err); }
});

// Update sales cycle for a user (admin only)
router.put('/users/:id/sales-cycle', auth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const uid = Number(req.params.id);
    if (!Number.isInteger(uid) || uid <= 0) return res.status(404).json({ error: 'User not found' });
    const { sales_cycle_start } = req.body;
    const day = parseInt(sales_cycle_start, 10);
    if (isNaN(day) || day < 1 || day > 28) {
      return res.status(400).json({ error: 'Sales cycle start must be between 1 and 28' });
    }
    const targetUser = await db.get('SELECT id, name, email, role FROM users WHERE id = ?', uid);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });

    await db.run('UPDATE users SET sales_cycle_start = ? WHERE id = ?', day, uid);

    const updated = await db.get('SELECT id, name, email, role, sales_cycle_start, created_at FROM users WHERE id = ?', uid);
    res.json({ message: 'Sales cycle updated successfully', user: updated });
  } catch (err) { next(err); }
});

module.exports = router;
