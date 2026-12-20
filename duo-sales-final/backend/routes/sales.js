const router = require('express').Router();
const { db, getAgentSalesCycles } = require('../models/db');
const auth = require('../middleware/auth');
const nodemailer = require('nodemailer');
const googleSheets = require('../services/googleSheets');

function getCyclePeriodForDate(cycleStartDay, saleDate) {
  if (!saleDate) return { periodStart: null, periodEnd: null };
  const d = new Date(saleDate + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return { periodStart: null, periodEnd: null };
  const day = d.getDate();
  const month = d.getMonth();
  const year = d.getFullYear();
  const fmt = dt => dt.toISOString().split('T')[0];
  if (day >= cycleStartDay) {
    return {
      periodStart: fmt(new Date(year, month, cycleStartDay)),
      periodEnd: fmt(new Date(year, month + 1, cycleStartDay - 1)),
    };
  }
  return {
    periodStart: fmt(new Date(year, month - 1, cycleStartDay)),
    periodEnd: fmt(new Date(year, month, cycleStartDay - 1)),
  };
}

function sendBackupEmail(sale) {
  const emailTo = process.env.BACKUP_EMAIL;
  const gmailUser = process.env.GMAIL_USER;
  const gmailPass = process.env.GMAIL_APP_PASSWORD;
  if (!emailTo || !gmailUser || !gmailPass) return;

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: gmailUser, pass: gmailPass },
  });

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
      <div style="background:#1a1a2e;padding:20px;border-radius:8px 8px 0 0;">
        <h2 style="color:#fff;margin:0;">New Sale — Duo Enterprizes LLC</h2>
      </div>
      <div style="background:#f9f9f9;padding:24px;border-radius:0 0 8px 8px;border:1px solid #e0e0e0;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${[
            ['Date', sale.date],
            ['Agent', sale.agent_name],
            ['Carrier Name', sale.carrier_name],
            ['Email', sale.email],
            ['Lane Details', sale.lane_details],
            ['Amount', sale.amount ? '$' + Number(sale.amount).toLocaleString() : '-'],
            ['Purpose', sale.purpose],
            ['Lane Start Date', sale.lane_start_date],
            ['Truck', sale.truck],
            ['Phone Number', sale.phone_number],
            ['Company Name', sale.company_name],
            ['Address', sale.address],
            ['Account Type', sale.acc_type],
            ['Status', sale.status],
            ['Closed By', sale.closed_by],
          ].map(([k, v]) => `
            <tr style="border-bottom:1px solid #e8e8e8;">
              <td style="padding:8px 12px;font-weight:bold;color:#555;width:40%;background:#fff;">${k}</td>
              <td style="padding:8px 12px;color:#222;background:#fff;">${v || '—'}</td>
            </tr>
          `).join('')}
        </table>
        <p style="margin-top:16px;font-size:12px;color:#999;">This is an automatic backup from your Duo Enterprizes Sales Platform.</p>
      </div>
    </div>
  `;

  transporter.sendMail({
    from: `"Duo Sales Platform" <${gmailUser}>`,
    to: emailTo,
    subject: `New Sale: ${sale.carrier_name || sale.company_name} — $${Number(sale.amount || 0).toLocaleString()}`,
    html,
  }).catch(err => console.error('Email backup failed:', err.message));
}

async function notifyAgentStatusChange(sale, newStatus, changedBy) {
  const agent = await db.get('SELECT id FROM users WHERE name = ? AND role = ?', sale.agent_name, 'agent');
  if (!agent) return;
  await db.run(
    'INSERT INTO notifications (user_id, message, type) VALUES (?, ?, ?)',
    agent.id,
    `Sale #${sale.id} (${sale.carrier_name || sale.company_name}) status changed to ${newStatus} by ${changedBy}`,
    'status_change'
  );
}

router.get('/', auth, async (req, res, next) => {
  try {
    let query = 'SELECT * FROM sales';
    const params = [];
    const conditions = [];

    if (req.user.role === 'agent') {
      conditions.push('agent_name = ?');
      params.push(req.user.name);
    }
    if (req.query.status) { conditions.push('status = ?'); params.push(req.query.status); }
    if (req.query.agent)  { conditions.push('agent_name = ?'); params.push(req.query.agent); }
    if (req.query.company){ conditions.push("LOWER(COALESCE(company_name, '')) LIKE LOWER(?)"); params.push('%' + req.query.company + '%'); }
    if (req.query.from)   { conditions.push('date >= ?'); params.push(req.query.from); }
    if (req.query.to)     { conditions.push('date <= ?'); params.push(req.query.to); }
    if (req.query.search) {
      conditions.push("(LOWER(COALESCE(carrier_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(company_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(agent_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(lane_details, '')) LIKE LOWER(?))");
      const s = '%' + req.query.search + '%';
      params.push(s, s, s, s);
    }

    const whereSql = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    query += whereSql + ' ORDER BY date DESC, created_at DESC';

    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 50;
    const offset = (page - 1) * limit;

    const [totalRow, rows, agentCycles] = await Promise.all([
      db.get(`SELECT COUNT(*) as cnt FROM sales${whereSql}`, ...params),
      db.all(query + ' LIMIT ? OFFSET ?', ...params, limit, offset),
      getAgentSalesCycles(),
    ]);

    const total = totalRow?.cnt || 0;
    const cycleMap = {};
    agentCycles.forEach(ac => { cycleMap[ac.name] = ac.sales_cycle_start || 1; });

    const salesWithCycle = rows.map(s => {
      const cycleStart = cycleMap[s.agent_name] || 1;
      const cyclePeriod = getCyclePeriodForDate(cycleStart, s.date);
      const cycleFormat = cycleStart === 1 ? '1-End' : `${cycleStart}-${cycleStart - 1}`;
      return {
        ...s,
        cycle_period_start: cyclePeriod.periodStart,
        cycle_period_end: cyclePeriod.periodEnd,
        cycle_start_day: cycleStart,
        cycle_format: cycleFormat,
      };
    });

    res.json({ sales: salesWithCycle, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
});

router.get('/:id', auth, async (req, res, next) => {
  try {
    const sid = Number(req.params.id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(404).json({ error: 'Not found' });
    const sale = await db.get('SELECT * FROM sales WHERE id = ?', sid);
    if (!sale) return res.status(404).json({ error: 'Not found' });
    if (req.user.role === 'agent' && sale.agent_name !== req.user.name) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json(sale);
  } catch (err) { next(err); }
});

router.post('/', auth, async (req, res, next) => {
  try {
    const {
      date, agent_name, carrier_name, email, lane_details, amount,
      purpose, lane_start_date, truck, phone_number, company_name,
      address, acc_type, status, closed_by, notes
    } = req.body;
    const finalStatus = req.user.role === 'admin' ? (status || 'Pending') : 'Pending';
    const now = new Date().toISOString();

    const result = await db.run(`
      INSERT INTO sales (
        date, agent_name, carrier_name, email, lane_details, amount,
        purpose, lane_start_date, truck, phone_number, company_name,
        address, acc_type, status, closed_by, notes, created_by, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `,
      date, agent_name || req.user.name, carrier_name, email, lane_details,
      parseFloat(amount) || 0, purpose, lane_start_date, truck, phone_number,
      company_name, address, acc_type, finalStatus, closed_by, notes,
      req.user.id, now, now
    );

    const newSale = await db.get('SELECT * FROM sales WHERE id = ?', result.lastInsertRowid);
    sendBackupEmail(newSale);
    googleSheets.appendRow(newSale).catch(err =>
      console.error('Google Sheets sync failed on sale create:', err.message)
    );
    res.status(201).json(newSale);
  } catch (err) { next(err); }
});

router.patch('/:id/status', auth, async (req, res, next) => {
  try {
    if (req.user.role === 'agent') return res.status(403).json({ error: 'Agents cannot change status' });
    const sid = Number(req.params.id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(404).json({ error: 'Not found' });
    const { status } = req.body;
    const validStatuses = ['Active', 'Pending', 'Cancelled', 'Chargeback'];
    if (!validStatuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    const sale = await db.get('SELECT * FROM sales WHERE id = ?', sid);
    if (!sale) return res.status(404).json({ error: 'Not found' });

    await db.run('UPDATE sales SET status = ?, updated_at = ? WHERE id = ?', status, new Date().toISOString(), sid);
    await notifyAgentStatusChange(sale, status, req.user.name);

    const updated = await db.get('SELECT * FROM sales WHERE id = ?', sid);
    googleSheets.updateRow(updated).catch(err =>
      console.error('Google Sheets sync failed on status change:', err.message)
    );
    res.json(updated);
  } catch (err) { next(err); }
});

router.put('/:id', auth, async (req, res, next) => {
  try {
    if (req.user.role === 'agent') return res.status(403).json({ error: 'Agents cannot edit sales' });
    const sid = Number(req.params.id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(404).json({ error: 'Not found' });

    const sale = await db.get('SELECT * FROM sales WHERE id = ?', sid);
    if (!sale) return res.status(404).json({ error: 'Not found' });

    const {
      date, agent_name, carrier_name, email, lane_details, amount,
      purpose, lane_start_date, truck, phone_number, company_name,
      address, acc_type, status, closed_by, notes
    } = req.body;

    await db.run(`
      UPDATE sales SET
        date=?, agent_name=?, carrier_name=?, email=?, lane_details=?,
        amount=?, purpose=?, lane_start_date=?, truck=?, phone_number=?,
        company_name=?, address=?, acc_type=?, status=?, closed_by=?, notes=?,
        updated_at=?
      WHERE id=?`,
      date, agent_name, carrier_name, email, lane_details,
      parseFloat(amount) || 0, purpose, lane_start_date, truck, phone_number,
      company_name, address, acc_type, status, closed_by, notes,
      new Date().toISOString(), sid
    );

    if (status && status !== sale.status) {
      await notifyAgentStatusChange(sale, status, req.user.name);
    }
    const updated = await db.get('SELECT * FROM sales WHERE id = ?', sid);
    googleSheets.updateRow(updated).catch(err =>
      console.error('Google Sheets sync failed on sale update:', err.message)
    );
    res.json(updated);
  } catch (err) { next(err); }
});

router.delete('/:id', auth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const sid = Number(req.params.id);
    if (!Number.isInteger(sid) || sid <= 0) return res.status(404).json({ error: 'Not found' });
    await db.run('DELETE FROM sales WHERE id = ?', sid);
    res.json({ message: 'Deleted' });
  } catch (err) { next(err); }
});

module.exports = router;
