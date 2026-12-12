'use strict';

/** All the numbers behind the Stats page, scoped to one workspace. */
function buildStats(db, wsId) {
  const one = (sql, ...a) => db.prepare(sql).get(wsId, ...a);
  const all = (sql, ...a) => db.prepare(sql).all(wsId, ...a);

  const totals = {
    spins: one('SELECT COUNT(*) AS n FROM spins WHERE workspace_id = ?').n,
    orders: one('SELECT COUNT(*) AS n FROM orders WHERE workspace_id = ?').n,
    restaurants: one('SELECT COUNT(*) AS n FROM restaurants WHERE workspace_id = ? AND saved = 1').n,
    people: one('SELECT COUNT(*) AS n FROM people WHERE workspace_id = ?').n,
    distinct_winners: one('SELECT COUNT(DISTINCT restaurant_name) AS n FROM spins WHERE workspace_id = ?').n,
  };

  // Most visited = most times a restaurant won the wheel.
  const mostVisited = all(`
    SELECT restaurant_id, restaurant_name AS name, COUNT(*) AS visits, MAX(created_at) AS last_visit
    FROM spins WHERE workspace_id = ?
    GROUP BY COALESCE(restaurant_id, restaurant_name)
    ORDER BY visits DESC, last_visit DESC LIMIT 10`);

  // Luck: actual wins vs. the wins you'd expect from fair odds (1/n each time it was on the wheel).
  const luck = new Map();
  for (const row of all('SELECT restaurant_id, candidates FROM spins WHERE workspace_id = ?')) {
    const cands = JSON.parse(row.candidates);
    for (const c of cands) {
      const e = luck.get(c.id) || { id: c.id, name: c.name, on_wheel: 0, wins: 0, expected: 0 };
      e.on_wheel += 1;
      e.expected += 1 / cands.length;
      if (c.id === row.restaurant_id) e.wins += 1;
      luck.set(c.id, e);
    }
  }
  const luckRows = [...luck.values()].map((e) => ({ ...e, expected: Math.round(e.expected * 10) / 10, luck: e.wins - e.expected }));
  const luckiest = luckRows.filter((e) => e.luck > 0.05).sort((a, b) => b.luck - a.luck).slice(0, 5);
  const unluckiest = luckRows.filter((e) => e.luck < -0.05).sort((a, b) => a.luck - b.luck).slice(0, 5);

  const mostOrderedItems = all(`
    SELECT o.item, r.name AS restaurant_name, r.id AS restaurant_id, COUNT(*) AS times,
      COUNT(DISTINCT o.person_id) AS people
    FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
    WHERE o.workspace_id = ?
    GROUP BY lower(o.item), r.id ORDER BY times DESC, people DESC LIMIT 10`);

  const mostOrderedFrom = all(`
    SELECT r.id AS restaurant_id, r.name, COUNT(*) AS orders, COUNT(DISTINCT o.ordered_on) AS days
    FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
    WHERE o.workspace_id = ? GROUP BY r.id ORDER BY orders DESC LIMIT 10`);

  const topEaters = all(`
    SELECT p.id AS person_id, p.name, COUNT(*) AS orders, COUNT(DISTINCT o.restaurant_id) AS places
    FROM orders o JOIN people p ON p.id = o.person_id
    WHERE o.workspace_id = ? GROUP BY p.id ORDER BY orders DESC LIMIT 10`);

  // Each person's go-to dish (their most-ordered item anywhere).
  const favorites = all(`
    WITH counts AS (
      SELECT o.person_id, o.item, r.name AS restaurant_name, COUNT(*) AS times, MAX(o.ordered_on) AS last_on
      FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.workspace_id = ? GROUP BY o.person_id, lower(o.item), r.id
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY times DESC, last_on DESC) AS rn FROM counts
    )
    SELECT p.name, ranked.item, ranked.restaurant_name, ranked.times
    FROM ranked JOIN people p ON p.id = ranked.person_id
    WHERE rn = 1 ORDER BY ranked.times DESC, p.name COLLATE NOCASE LIMIT 20`);

  const mealTypes = all(`
    SELECT meal_type, COUNT(*) AS spins FROM spins WHERE workspace_id = ?
    GROUP BY meal_type ORDER BY spins DESC`);

  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const byWeekdayRaw = all(`
    SELECT CAST(strftime('%w', created_at) AS INTEGER) AS dow, COUNT(*) AS spins
    FROM spins WHERE workspace_id = ? GROUP BY dow`);
  const byWeekday = weekdayNames.map((day, i) => ({ day, spins: byWeekdayRaw.find((r) => r.dow === i)?.spins || 0 }));

  const byMonth = all(`
    SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS spins
    FROM spins WHERE workspace_id = ? AND created_at >= date('now', '-11 months', 'start of month')
    GROUP BY month ORDER BY month`);

  // Saved places that haven't won in a while (or ever) — handy nudge.
  const overdue = all(`
    SELECT r.id, r.name, MAX(s.created_at) AS last_visit
    FROM restaurants r LEFT JOIN spins s ON s.restaurant_id = r.id
    WHERE r.workspace_id = ? AND r.saved = 1
    GROUP BY r.id ORDER BY last_visit IS NOT NULL, last_visit ASC LIMIT 5`);

  return {
    totals,
    most_visited: mostVisited,
    most_ordered_items: mostOrderedItems,
    most_ordered_from: mostOrderedFrom,
    top_eaters: topEaters,
    favorites,
    luckiest,
    unluckiest,
    meal_types: mealTypes,
    by_weekday: byWeekday,
    by_month: byMonth,
    overdue,
  };
}

module.exports = { buildStats };
