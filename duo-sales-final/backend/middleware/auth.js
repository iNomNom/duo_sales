const jwt = require('jsonwebtoken');
const SECRET = process.env.JWT_SECRET || 'duo_secret_change_in_production';

module.exports = function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, SECRET);
    if (req.user.type === 'refresh') {
      return res.status(401).json({ error: 'Invalid token' });
    }
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};
