'use strict';
const { wrap } = require('./util');

/** One CSV cell. Cells that start like a formula get a leading quote so spreadsheets don't run them. */
function cell(value) {
  let v = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function toCsv(header, rows) {
  // The BOM makes Excel read the file as UTF-8 (accents, emoji, curly quotes).
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** SQLite UTC "YYYY-MM-DD HH:MM:SS" shifted by the browser's offset (minutes, as from getTimezoneOffset). */
function localParts(utc, tzOffset) {
  const d = new Date(Date.parse(`${utc.replace(' ', 'T')}Z`) - tzOffset * 60e3);
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function send(res, name, csv) {
  const today = new Date().toISOString().slice(0, 10);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="eatatrandom-${name}-${today}.csv"`);
  res.set('Cache-Control', 'no-store');
  res.send(csv);
}

function registerExportRoutes(api, { db }) {
  const tz = (req) => {
    const n = Number(req.query.tz);
    return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? n : 0;
  };

  api.get('/export/orders.csv', wrap((req, res) => {
    const rows = db.prepare(`
      SELECT o.ordered_on, p.name AS person, r.name AS restaurant, o.item, o.notes,
        s.meal_type, s.created_at AS spun_at
      FROM orders o
      JOIN people p ON p.id = o.person_id
      JOIN restaurants r ON r.id = o.restaurant_id
      LEFT JOIN spins s ON s.id = o.spin_id
      WHERE o.workspace_id = ? ORDER BY o.ordered_on DESC, o.id DESC`).all(req.user.workspace_id);
    send(res, 'orders', toCsv(
      ['Date', 'Person', 'Restaurant', 'Order', 'Notes', 'Meal'],
      rows.map((o) => [o.ordered_on, o.person, o.restaurant, o.item, o.notes, o.meal_type || '']),
    ));
  }));

  api.get('/export/spins.csv', wrap((req, res) => {
    const offset = tz(req);
    const rows = db.prepare(`
      SELECT s.created_at, s.meal_type, s.restaurant_name, s.respins, s.headcount, s.notes, s.candidates, u.name AS spun_by,
        (SELECT COUNT(*) FROM orders o WHERE o.spin_id = s.id) AS orders
      FROM spins s LEFT JOIN users u ON u.id = s.spun_by
      WHERE s.workspace_id = ? ORDER BY s.created_at DESC, s.id DESC`).all(req.user.workspace_id);
    send(res, 'spins', toCsv(
      ['Date', 'Time', 'Meal', 'Winner', 'Respins', 'Spun by', 'On the wheel', 'Orders recorded', 'Headcount', 'Notes'],
      rows.map((s) => {
        const { date, time } = localParts(s.created_at, offset);
        return [date, time, s.meal_type, s.restaurant_name, s.respins, s.spun_by || '',
          JSON.parse(s.candidates).map((c) => c.name).join('; '), s.orders, s.headcount ?? '', s.notes];
      }),
    ));
  }));
}

module.exports = { registerExportRoutes, toCsv };
