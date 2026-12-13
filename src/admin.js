'use strict';
const express = require('express');
const { notFound, id, wrap } = require('./util');

/**
 * Site owner's dashboard API (/api/admin/*). Read-only.
 * Only accounts whose email is listed in ADMIN_EMAILS can use it; everyone else gets a 404,
 * so the dashboard's existence isn't advertised.
 */
function createAdminRouter({ db, isAdmin }) {
  const r = express.Router();
  r.use((req, res, next) => (isAdmin(req.user) ? next() : res.status(404).json({ error: 'Not found.' })));

  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  const since = (modifier) => `datetime('now', '${modifier}')`;

  r.get('/summary', wrap((_req, res) => {
    const events = (type, mod) => count(`SELECT COUNT(*) AS n FROM account_events WHERE type = ? AND created_at >= ${since(mod)}`, type);
    res.json({
      users: {
        total: count('SELECT COUNT(*) AS n FROM users'),
        gained_24h: events('signup', '-1 day'),
        lost_24h: events('deleted', '-1 day'),
        gained_7d: events('signup', '-7 days'),
        lost_7d: events('deleted', '-7 days'),
        gained_30d: events('signup', '-30 days'),
        lost_30d: events('deleted', '-30 days'),
      },
      workplaces: {
        total: count('SELECT COUNT(*) AS n FROM workspaces'),
        new_24h: count(`SELECT COUNT(*) AS n FROM workspaces WHERE created_at >= ${since('-1 day')}`),
        active_7d: count(`SELECT COUNT(DISTINCT workspace_id) AS n FROM spins WHERE created_at >= ${since('-7 days')}`),
      },
      activity: {
        spins_24h: count(`SELECT COUNT(*) AS n FROM spins WHERE created_at >= ${since('-1 day')}`),
        orders_24h: count(`SELECT COUNT(*) AS n FROM orders WHERE created_at >= ${since('-1 day')}`),
        spins_total: count('SELECT COUNT(*) AS n FROM spins'),
        orders_total: count('SELECT COUNT(*) AS n FROM orders'),
      },
      recent: db.prepare(`
        SELECT e.type, e.email, e.created_at, u.name, w.id AS workspace_id, w.name AS workspace_name
        FROM account_events e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN workspaces w ON w.id = e.workspace_id
        ORDER BY e.created_at DESC, e.id DESC LIMIT 15`).all(),
    });
  }));

  r.get('/workspaces', wrap((_req, res) => {
    res.json(db.prepare(`
      SELECT w.id, w.name, w.created_at,
        (SELECT u.name FROM users u WHERE u.workspace_id = w.id AND u.role = 'owner' LIMIT 1) AS owner_name,
        (SELECT u.email FROM users u WHERE u.workspace_id = w.id AND u.role = 'owner' LIMIT 1) AS owner_email,
        (SELECT COUNT(*) FROM users u WHERE u.workspace_id = w.id) AS members,
        (SELECT COUNT(*) FROM users u WHERE u.workspace_id = w.id AND u.created_at >= ${since('-1 day')}) AS new_members_24h,
        (SELECT COUNT(*) FROM restaurants r WHERE r.workspace_id = w.id AND r.saved = 1) AS restaurants,
        (SELECT COUNT(*) FROM spins s WHERE s.workspace_id = w.id) AS spins,
        (SELECT COUNT(*) FROM orders o WHERE o.workspace_id = w.id) AS orders,
        (SELECT MAX(s.created_at) FROM spins s WHERE s.workspace_id = w.id) AS last_spin_at
      FROM workspaces w ORDER BY w.created_at DESC`).all());
  }));

  r.get('/workspaces/:id', wrap((req, res) => {
    const w = db.prepare('SELECT id, name, invite_code, created_at FROM workspaces WHERE id = ?').get(id(req.params.id));
    if (!w) throw notFound('Workplace not found.');
    w.members = db.prepare(`
      SELECT u.id, u.name, u.email, u.phone, u.sms_opt_in, u.role, u.created_at,
        (SELECT COUNT(*) FROM orders o JOIN people p ON p.id = o.person_id WHERE p.user_id = u.id) AS orders
      FROM users u WHERE u.workspace_id = ? ORDER BY u.role = 'owner' DESC, u.name COLLATE NOCASE`).all(w.id);
    w.people_without_accounts = db.prepare('SELECT COUNT(*) AS n FROM people WHERE workspace_id = ? AND user_id IS NULL').get(w.id).n;
    w.restaurants = db.prepare('SELECT COUNT(*) AS n FROM restaurants WHERE workspace_id = ? AND saved = 1').get(w.id).n;
    w.spins = db.prepare('SELECT COUNT(*) AS n FROM spins WHERE workspace_id = ?').get(w.id).n;
    w.orders = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE workspace_id = ?').get(w.id).n;
    w.last_spin_at = db.prepare('SELECT MAX(created_at) AS t FROM spins WHERE workspace_id = ?').get(w.id).t;
    res.json(w);
  }));

  // Search people across every workplace by name, email or phone.
  r.get('/users', wrap((req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return res.json([]);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const digits = q.replace(/\D/g, '');
    res.json(db.prepare(`
      SELECT u.id, u.name, u.email, u.phone, u.role, u.created_at, w.id AS workspace_id, w.name AS workspace_name
      FROM users u JOIN workspaces w ON w.id = u.workspace_id
      WHERE u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' ${digits.length >= 3 ? 'OR u.phone LIKE ?' : ''}
      ORDER BY u.name COLLATE NOCASE LIMIT 100`).all(like, like, ...(digits.length >= 3 ? [`%${digits}%`] : [])));
  }));

  return r;
}

module.exports = { createAdminRouter };
