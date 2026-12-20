const router = require('express').Router();
const { db, getSalesPeriod, getDisplayPeriod, getAgentSalesCycles } = require('../models/db');
const auth = require('../middleware/auth');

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

function getCycleFormatLabel(cycleStartDay) {
  if (cycleStartDay === 1) return '1-End';
  return `${cycleStartDay}-${cycleStartDay - 1}`;
}

async function computeDashboardWithAgentCycles(userRole, userName, agentCycles) {
  const now = new Date();
  const filtered = agentCycles.filter(a => !(userRole === 'agent' && a.name !== userName));
  const rows = await Promise.all(filtered.map(a => {
    const dp = getDisplayPeriod(a.sales_cycle_start || 1, now);
    return db.get(`
      SELECT
        COUNT(*) as cnt,
        COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as net_revenue,
        COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
        COALESCE(SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END),0) as pending,
        COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
        COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks,
        COALESCE(SUM(CASE WHEN status='Chargeback' THEN amount ELSE 0 END),0) as chargeback_amt
      FROM sales
      WHERE agent_name = ? AND date >= ? AND date <= ?
    `, a.name, dp.periodStart, dp.periodEnd);
  }));

  let totalSales = 0, totalRevenue = 0, activeCount = 0, pendingCount = 0, cancelledCount = 0, chargebackCount = 0, chargebackAmount = 0;
  for (const row of rows) {
    if (!row) continue;
    totalSales += row.cnt || 0;
    totalRevenue += row.net_revenue || 0;
    activeCount += row.active || 0;
    pendingCount += row.pending || 0;
    cancelledCount += row.cancelled || 0;
    chargebackCount += row.chargebacks || 0;
    chargebackAmount += row.chargeback_amt || 0;
  }
  return {
    total_sales: totalSales,
    total_revenue: totalRevenue,
    active: activeCount,
    pending: pendingCount,
    cancelled: cancelledCount,
    chargebacks: chargebackCount,
    chargeback_amount: chargebackAmount,
  };
}

async function computeAllTimeTotals(userRole, userName) {
  let where = 'WHERE 1=1';
  const p = [];
  if (userRole === 'agent') { where += ' AND agent_name = ?'; p.push(userName); }
  return db.get(`
    SELECT
      COUNT(*) as total_sales,
      COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as total_revenue,
      COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
      COALESCE(SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END),0) as pending,
      COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
      COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks,
      COALESCE(SUM(CASE WHEN status='Chargeback' THEN amount ELSE 0 END),0) as chargeback_amount
    FROM sales ${where}
  `, ...p);
}

async function computeDateRangeTotals(userRole, userName, from, to) {
  let where = 'WHERE date >= ? AND date <= ?';
  const p = [from, to];
  if (userRole === 'agent') { where += ' AND agent_name = ?'; p.push(userName); }
  return db.get(`
    SELECT
      COUNT(*) as total_sales,
      COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as total_revenue,
      COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
      COALESCE(SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END),0) as pending,
      COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
      COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks,
      COALESCE(SUM(CASE WHEN status='Chargeback' THEN amount ELSE 0 END),0) as chargeback_amount
    FROM sales ${where}
  `, ...p);
}

router.get('/dashboard', auth, async (req, res, next) => {
  try {
    const { from, to, filter } = req.query;
    const hasCustomDates = from && to;
    const isAllTime = filter === 'all_time';
    const isSalesCycle = !filter || filter === 'sales_cycle';
    const userCycleStart = req.user.sales_cycle_start || 1;

    let effectiveFrom, effectiveTo;
    if (isAllTime) {
      effectiveFrom = null; effectiveTo = null;
    } else if (hasCustomDates) {
      effectiveFrom = from; effectiveTo = to;
    } else {
      const defaultPeriod = getSalesPeriod(userCycleStart, new Date());
      effectiveFrom = defaultPeriod.periodStart;
      effectiveTo = defaultPeriod.periodEnd;
    }

    const agentCycles = await getAgentSalesCycles();

    const totalsPromise = isAllTime
      ? computeAllTimeTotals(req.user.role, req.user.name)
      : (isSalesCycle && !hasCustomDates)
        ? computeDashboardWithAgentCycles(req.user.role, req.user.name, agentCycles)
        : computeDateRangeTotals(req.user.role, req.user.name, effectiveFrom, effectiveTo);

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const sixMonthsCutoff = sixMonthsAgo.toISOString().split('T')[0];
    let monthlyWhere = "WHERE date >= ? AND date IS NOT NULL AND date != ''";
    const monthlyP = [sixMonthsCutoff];
    if (req.user.role === 'agent') { monthlyWhere += ' AND agent_name = ?'; monthlyP.push(req.user.name); }
    const monthlyPromise = db.all(`
      SELECT SUBSTR(date, 1, 7) as month,
             COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
             COUNT(*) as count
      FROM sales
      ${monthlyWhere}
      GROUP BY SUBSTR(date, 1, 7) ORDER BY month
    `, ...monthlyP);

    const agentsPromise = req.user.role !== 'agent'
      ? Promise.all(agentCycles.map(async (ac) => {
          let agentFrom = null, agentTo = null;
          if (hasCustomDates) { agentFrom = effectiveFrom; agentTo = effectiveTo; }
          else if (!isAllTime) {
            const dp = getDisplayPeriod(ac.sales_cycle_start || 1, new Date());
            agentFrom = dp.periodStart; agentTo = dp.periodEnd;
          }
          const row = (agentFrom && agentTo)
            ? await db.get(`
                SELECT agent_name, COUNT(*) as sales_count,
                       COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
                       COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
                       COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
                       COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks
                FROM sales WHERE agent_name = ? AND date >= ? AND date <= ? GROUP BY agent_name
              `, ac.name, agentFrom, agentTo)
            : await db.get(`
                SELECT agent_name, COUNT(*) as sales_count,
                       COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
                       COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
                       COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
                       COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks
                FROM sales WHERE agent_name = ? GROUP BY agent_name
              `, ac.name);
          return (row && row.sales_count > 0)
            ? row
            : { agent_name: ac.name, sales_count: 0, revenue: 0, active: 0, cancelled: 0, chargebacks: 0 };
        })).then(list => list.sort((a, b) => b.revenue - a.revenue))
      : Promise.resolve([]);

    let compWhere = (isAllTime || !effectiveFrom)
      ? "WHERE company_name IS NOT NULL AND company_name != ''"
      : "WHERE date >= ? AND date <= ? AND company_name IS NOT NULL AND company_name != ''";
    const compP = (isAllTime || !effectiveFrom) ? [] : [effectiveFrom, effectiveTo];
    if (req.user.role === 'agent') { compWhere += ' AND agent_name = ?'; compP.push(req.user.name); }
    const companiesPromise = db.all(`
      SELECT company_name, COUNT(*) as sales_count,
             COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
             COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
             COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled
      FROM sales ${compWhere} GROUP BY company_name ORDER BY revenue DESC LIMIT 10
    `, ...compP);

    let statusWhere = (isAllTime || !effectiveFrom) ? 'WHERE 1=1' : 'WHERE date >= ? AND date <= ?';
    const statusP = (isAllTime || !effectiveFrom) ? [] : [effectiveFrom, effectiveTo];
    if (req.user.role === 'agent') { statusWhere += ' AND agent_name = ?'; statusP.push(req.user.name); }
    const statusPromise = db.all(`
      SELECT status, COUNT(*) as count, COALESCE(SUM(amount),0) as revenue
      FROM sales ${statusWhere} GROUP BY status
    `, ...statusP);

    let recentWhere = (isAllTime || !effectiveFrom) ? 'WHERE 1=1' : 'WHERE date >= ? AND date <= ?';
    const recentP = (isAllTime || !effectiveFrom) ? [] : [effectiveFrom, effectiveTo];
    if (req.user.role === 'agent') { recentWhere += ' AND agent_name = ?'; recentP.push(req.user.name); }
    const recentPromise = db.all(`
      SELECT id, date, agent_name, carrier_name, company_name, amount, status, created_at
      FROM sales ${recentWhere} ORDER BY created_at DESC LIMIT 10
    `, ...recentP);

    const agentCountPromise = req.user.role !== 'agent'
      ? db.get('SELECT COUNT(*) as count FROM users WHERE role = ?', 'agent').then(r => r?.count || 0)
      : Promise.resolve(0);

    let cntWhere = (isAllTime || !effectiveFrom)
      ? "WHERE company_name IS NOT NULL AND company_name != ''"
      : "WHERE company_name IS NOT NULL AND company_name != '' AND date >= ? AND date <= ?";
    const cntP = (isAllTime || !effectiveFrom) ? [] : [effectiveFrom, effectiveTo];
    if (req.user.role === 'agent') { cntWhere += ' AND agent_name = ?'; cntP.push(req.user.name); }
    const companyCountPromise = db.get(`SELECT COUNT(DISTINCT company_name) as count FROM sales ${cntWhere}`, ...cntP).then(r => r?.count || 0);

    const [totals, monthly, agents, companies, statusBreakdown, recent, agentCount, companyCount] = await Promise.all([
      totalsPromise, monthlyPromise, agentsPromise, companiesPromise, statusPromise, recentPromise, agentCountPromise, companyCountPromise,
    ]);

    const salesPeriods = agentCycles.map(a => {
      const cycleStart = a.sales_cycle_start || 1;
      const dp = getDisplayPeriod(cycleStart, new Date());
      return {
        agent_name: a.name,
        cycle_start: cycleStart,
        cycle_format: getCycleFormatLabel(cycleStart),
        periodStart: dp.periodStart,
        periodEnd: dp.periodEnd,
        isCurrentCycleActive: dp.isCurrentCycleActive,
        cycleLabel: dp.cycleLabel,
        fullPeriodStart: dp.fullPeriodStart,
        fullPeriodEnd: dp.fullPeriodEnd,
      };
    });

    res.json({
      totals, monthly, agents, companies, statusBreakdown, recent, agentCount, companyCount,
      salesPeriod: {
        from: effectiveFrom || null,
        to: effectiveTo || null,
        filterMode: isAllTime ? 'all_time' : (isSalesCycle && !hasCustomDates) ? 'sales_cycle' : 'custom',
        isDefault: isSalesCycle && !hasCustomDates,
        agentPeriods: salesPeriods,
        userCycleStart,
      },
    });
  } catch (err) { next(err); }
});

router.get('/agent/:name', auth, async (req, res, next) => {
  try {
    const name = decodeURIComponent(req.params.name);
    if (req.user.role === 'agent' && req.user.name !== name) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const { from, to, filter } = req.query;
    const agentUser = await db.get("SELECT sales_cycle_start FROM users WHERE name = ? AND role = 'agent'", name);
    const cycleStart = agentUser?.sales_cycle_start || 1;

    let effectiveFrom, effectiveTo;
    if (filter === 'all_time') {
      effectiveFrom = null; effectiveTo = null;
    } else if (filter === 'monthly' || (!from && !to)) {
      const dp = getDisplayPeriod(cycleStart, new Date());
      effectiveFrom = dp.periodStart; effectiveTo = dp.periodEnd;
    } else {
      effectiveFrom = from; effectiveTo = to;
    }

    let where = 'WHERE agent_name = ?';
    const params = [name];
    if (effectiveFrom) { where += ' AND date >= ?'; params.push(effectiveFrom); }
    if (effectiveTo) { where += ' AND date <= ?'; params.push(effectiveTo); }

    const [sales, stats, monthly] = await Promise.all([
      db.all(`SELECT * FROM sales ${where} ORDER BY date DESC`, ...params),
      db.get(`
        SELECT COUNT(*) as total,
               COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
               COALESCE(SUM(CASE WHEN status='Active' THEN 1 ELSE 0 END),0) as active,
               COALESCE(SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END),0) as pending,
               COALESCE(SUM(CASE WHEN status='Cancelled' THEN 1 ELSE 0 END),0) as cancelled,
               COALESCE(SUM(CASE WHEN status='Chargeback' THEN 1 ELSE 0 END),0) as chargebacks,
               COALESCE(SUM(CASE WHEN status='Cancelled' THEN amount ELSE 0 END),0) as cancelled_amount,
               COALESCE(SUM(CASE WHEN status='Chargeback' THEN amount ELSE 0 END),0) as chargeback_amount
        FROM sales ${where}
      `, ...params),
      db.all(`
        SELECT SUBSTR(date, 1, 7) as month,
               COALESCE(SUM(CASE WHEN status NOT IN ('Cancelled','Chargeback') THEN amount ELSE 0 END),0) as revenue,
               COUNT(*) as count
        FROM sales WHERE agent_name = ? AND date IS NOT NULL AND date != ''
        GROUP BY SUBSTR(date, 1, 7) ORDER BY month DESC LIMIT 6
      `, name),
    ]);

    const salesWithCycle = sales.map(s => {
      const cyclePeriod = getCyclePeriodForDate(cycleStart, s.date);
      return {
        ...s,
        cycle_period_start: cyclePeriod.periodStart,
        cycle_period_end: cyclePeriod.periodEnd,
        cycle_start_day: cycleStart,
        cycle_format: getCycleFormatLabel(cycleStart),
      };
    });

    const dp = getDisplayPeriod(cycleStart, new Date());
    res.json({
      stats,
      sales: salesWithCycle,
      monthly,
      salesCycle: {
        cycle_start: cycleStart,
        cycle_format: getCycleFormatLabel(cycleStart),
        periodStart: dp.periodStart,
        periodEnd: dp.periodEnd,
        isCurrentCycleActive: dp.isCurrentCycleActive,
        cycleLabel: dp.cycleLabel,
        fullPeriodStart: dp.fullPeriodStart,
        fullPeriodEnd: dp.fullPeriodEnd,
      },
      periodUsed: { from: effectiveFrom, to: effectiveTo },
    });
  } catch (err) { next(err); }
});

module.exports = router;
