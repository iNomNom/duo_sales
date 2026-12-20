const router = require('express').Router();
const { db, getDisplayPeriod, getAgentSalesCycles } = require('../models/db');
const auth = require('../middleware/auth');

router.get('/', auth, async (req, res, next) => {
  try {
    const { from, to, filter } = req.query;
    const [agentCycles, users] = await Promise.all([
      getAgentSalesCycles(),
      db.all("SELECT id, name, email, role, sales_cycle_start, created_at FROM users WHERE role = 'agent'"),
    ]);

    const results = await Promise.all(agentCycles.map(async (ac) => {
      const cycleStart = ac.sales_cycle_start || 1;
      let effectiveFrom = null;
      let effectiveTo = null;
      if (filter === 'monthly') {
        const dp = getDisplayPeriod(cycleStart, new Date());
        effectiveFrom = dp.periodStart;
        effectiveTo = dp.periodEnd;
      } else if (filter === 'custom' && from && to) {
        effectiveFrom = from;
        effectiveTo = to;
      }

      let dateCond = '';
      const params = [];
      if (effectiveFrom) { dateCond += ' AND s.date >= ?'; params.push(effectiveFrom); }
      if (effectiveTo) { dateCond += ' AND s.date <= ?'; params.push(effectiveTo); }

      const row = await db.get(`
        SELECT
          COUNT(s.id) as total_sales,
          COALESCE(SUM(CASE WHEN s.status NOT IN ('Cancelled','Chargeback') THEN s.amount ELSE 0 END),0) as total_revenue,
          COALESCE(SUM(CASE WHEN s.status='Active' THEN 1 ELSE 0 END),0) as active_sales,
          COALESCE(SUM(CASE WHEN s.status='Pending' THEN 1 ELSE 0 END),0) as pending_sales,
          COALESCE(SUM(CASE WHEN s.status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled_sales,
          COALESCE(SUM(CASE WHEN s.status='Chargeback' THEN 1 ELSE 0 END),0) as chargeback_sales,
          COALESCE(SUM(CASE WHEN s.status='Cancelled' THEN s.amount ELSE 0 END),0) as cancelled_amount,
          COALESCE(SUM(CASE WHEN s.status='Chargeback' THEN s.amount ELSE 0 END),0) as chargeback_amount
        FROM sales s
        WHERE s.agent_name = ?${dateCond}
      `, ac.name, ...params);

      const dp = getDisplayPeriod(cycleStart, new Date());
      return {
        id: ac.name,
        name: ac.name,
        total_sales: row?.total_sales || 0,
        total_revenue: row?.total_revenue || 0,
        active_sales: row?.active_sales || 0,
        pending_sales: row?.pending_sales || 0,
        cancelled_sales: row?.cancelled_sales || 0,
        chargeback_sales: row?.chargeback_sales || 0,
        cancelled_amount: row?.cancelled_amount || 0,
        chargeback_amount: row?.chargeback_amount || 0,
        sales_cycle_start: cycleStart,
        cycle_format: cycleStart === 1 ? '1-End' : `${cycleStart}-${cycleStart - 1}`,
        sales_period: {
          periodStart: dp.periodStart,
          periodEnd: dp.periodEnd,
          isCurrentCycleActive: dp.isCurrentCycleActive,
          cycleLabel: dp.cycleLabel,
        },
        full_period: { periodStart: dp.fullPeriodStart, periodEnd: dp.fullPeriodEnd },
        is_current_cycle_active: dp.isCurrentCycleActive,
        cycle_label: dp.cycleLabel,
      };
    }));

    const userMap = {};
    users.forEach(u => { userMap[u.name] = u; });

    const finalResults = results.map(r => ({
      ...r,
      id: userMap[r.name]?.id || r.name,
      email: userMap[r.name]?.email || '',
      role: userMap[r.name]?.role || 'agent',
      created_at: userMap[r.name]?.created_at || '',
    }));
    finalResults.sort((a, b) => (b.total_revenue || 0) - (a.total_revenue || 0));
    res.json(finalResults);
  } catch (err) { next(err); }
});

module.exports = router;
