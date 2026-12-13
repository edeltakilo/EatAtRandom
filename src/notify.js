'use strict';
const { HttpError, bad, notFound, str, id, isoDate, wrap } = require('./util');

const RESEND_SECONDS = 120;

/**
 * "Food's here!" — tells everyone with an order in a group that the food has arrived.
 * A group is either one spin's orders, or one restaurant's orders on one day.
 */
function registerNotifyRoutes(api, { db, sendMail, sendSms }) {
  function loadGroup(wsId, q) {
    let restaurant;
    let orderedOn;
    let orders;
    let spinId = null;
    if (q.spin_id) {
      const spin = db.prepare('SELECT id, restaurant_id FROM spins WHERE id = ? AND workspace_id = ?').get(id(q.spin_id, 'spin'), wsId);
      if (!spin) throw notFound('Spin not found.');
      spinId = spin.id;
      orders = db.prepare('SELECT person_id, item, ordered_on, restaurant_id FROM orders WHERE spin_id = ? ORDER BY id').all(spin.id);
      const rid = orders[0]?.restaurant_id ?? spin.restaurant_id;
      restaurant = rid && db.prepare('SELECT id, name FROM restaurants WHERE id = ? AND workspace_id = ?').get(rid, wsId);
      orderedOn = orders[0]?.ordered_on || new Date().toISOString().slice(0, 10);
    } else {
      restaurant = db.prepare('SELECT id, name FROM restaurants WHERE id = ? AND workspace_id = ?').get(id(q.restaurant_id, 'restaurant'), wsId);
      if (!restaurant) throw notFound('Restaurant not found.');
      orderedOn = isoDate(q.ordered_on);
      orders = db.prepare('SELECT person_id, item FROM orders WHERE restaurant_id = ? AND ordered_on = ? ORDER BY id').all(restaurant.id, orderedOn);
    }
    if (!restaurant) throw notFound('Restaurant not found.');

    // One entry per person, with all of their items.
    const byPerson = new Map();
    for (const o of orders) {
      if (!byPerson.has(o.person_id)) byPerson.set(o.person_id, []);
      byPerson.get(o.person_id).push(o.item);
    }
    const contact = db.prepare(`
      SELECT p.id, p.name,
        CASE WHEN p.user_id IS NOT NULL THEN u.email ELSE p.email END AS email,
        CASE WHEN u.sms_opt_in = 1 AND u.phone != '' THEN u.phone ELSE '' END AS phone
      FROM people p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?`);
    const recipients = [...byPerson].map(([pid, items]) => ({ ...contact.get(pid), items }));
    return { restaurant, orderedOn, spinId, recipients };
  }

  const history = (wsId, g) => db.prepare(`
    SELECT n.created_at, n.emailed, n.texted, n.unreachable, u.name AS sent_by_name
    FROM notifications n LEFT JOIN users u ON u.id = n.sent_by
    WHERE n.workspace_id = ? AND ${g.spinId ? 'n.spin_id = ?' : 'n.restaurant_id = ? AND n.ordered_on = ?'}
    ORDER BY n.created_at DESC`).all(wsId, ...(g.spinId ? [g.spinId] : [g.restaurant.id, g.orderedOn]));

  // Who would be told, and how. Addresses aren't sent to the browser, only the channels.
  api.get('/notify/preview', wrap((req, res) => {
    const g = loadGroup(req.user.workspace_id, req.query);
    res.json({
      restaurant: g.restaurant,
      ordered_on: g.orderedOn,
      sms_enabled: Boolean(sendSms),
      recipients: g.recipients.map((r) => ({
        person_id: r.id, name: r.name, items: r.items,
        email: Boolean(r.email), text: Boolean(sendSms && r.phone),
      })),
      sent: history(req.user.workspace_id, g),
    });
  }));

  api.post('/notify/food-ready', wrap(async (req, res) => {
    const wsId = req.user.workspace_id;
    const g = loadGroup(wsId, req.body);
    if (!g.recipients.length) throw bad('There are no orders to send a message about yet.');
    const note = str(req.body.note, 'Message', { max: 200, optional: true });

    const last = history(wsId, g)[0];
    if (last && Date.now() - Date.parse(`${last.created_at.replace(' ', 'T')}Z`) < RESEND_SECONDS * 1000) {
      throw new HttpError(429, 'A message was just sent for this order. Give it a couple of minutes before sending again.');
    }

    const sender = req.user.name;
    const results = await Promise.all(g.recipients.map(async (r) => {
      const items = r.items.join(', ');
      const out = { name: r.name, emailed: false, texted: false };
      const jobs = [];
      if (r.email) {
        jobs.push(sendMail({
          to: r.email,
          subject: `Your food from ${g.restaurant.name} is here!`,
          text:
            `Hi ${r.name},\n\n` +
            `Your order from ${g.restaurant.name} has arrived: ${items}.\n` +
            (note ? `\n${note}\n` : '') +
            `\nSent by ${sender} with EatAtRandom.\n`,
        }).then(() => { out.emailed = true; }, (err) => console.error('food-ready email failed:', err.message)));
      }
      if (sendSms && r.phone) {
        const body = `EatAtRandom: Your ${g.restaurant.name} order is here! (${items})${note ? ` ${note}` : ''} Reply STOP to opt out.`;
        jobs.push(sendSms(r.phone, body.slice(0, 320))
          .then(() => { out.texted = true; }, (err) => console.error('food-ready text failed:', err.message)));
      }
      await Promise.all(jobs);
      return out;
    }));

    const emailed = results.filter((r) => r.emailed).length;
    const texted = results.filter((r) => r.texted).length;
    const unreachable = results.filter((r) => !r.emailed && !r.texted).map((r) => r.name);
    db.prepare(`INSERT INTO notifications (workspace_id, spin_id, restaurant_id, ordered_on, sent_by, note, emailed, texted, unreachable)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(wsId, g.spinId, g.restaurant.id, g.orderedOn, req.user.id, note, emailed, texted, unreachable.length);
    res.json({ emailed, texted, unreachable });
  }));
}

module.exports = { registerNotifyRoutes };
