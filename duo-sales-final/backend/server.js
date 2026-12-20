const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Database init
const { db } = require('./models/db');
app.use('/api', async (_req, _res, next) => {
  try {
    await db.init();
    next();
  } catch (err) {
    next(err);
  }
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/sales', require('./routes/sales'));
app.use('/api/agents', require('./routes/agents'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/notes', require('./routes/notes'));
app.use('/api/backup', require('./routes/backup'));
app.use('/api/seed', require('./routes/seed'));
app.use('/api/superadmin', require('./routes/superadmin'));

// Serve frontend in production
app.use(express.static(path.join(__dirname, '../frontend/build')));
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api')) {
    res.sendFile(path.join(__dirname, '../frontend/build/index.html'));
  }
});

app.use((err, _req, res, _next) => {
  console.error('API error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  db.init()
    .then(() => {
      app.listen(PORT, () => console.log(`Duo Sales server running on port ${PORT} (${db.isPostgres ? 'Supabase/Postgres' : 'SQLite'})`));
    })
    .catch((err) => {
      console.error('Database init failed:', err);
      process.exit(1);
    });
}

module.exports = app;
