'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { tx } = require('./db');
const auth = require('./auth');
const { buildStats } = require('./stats');
const { createAdminRouter } = require('./admin');
const { registerNotifyRoutes } = require('./notify');
const { registerExportRoutes } = require('./export');

const {
  MEAL_TYPES, HttpError, bad, notFound, str, mealType, meals, id, isoDate, website, wrap, phone, email: emailField,
} = require('./util');
const MENU_MIME = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
const MAX_WHEEL = 40;

const RESET_MINUTES = 60;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createApp({
  db,
  uploadDir,
  secureCookies = false,
  trustProxy = false,
  publicUrl = '',
  sendMail = async () => {},
  sendSms = null, // async (toE164, body) => void, or null when texting isn't set up
  adminEmails = [],
}) {
  const admins = new Set(adminEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean));
  const isAdmin = (user) => Boolean(user && admins.has(user.email.toLowerCase()));
  fs.mkdirSync(uploadDir, { recursive: true });
  const removeFile = (name) => {
    try {
      fs.rmSync(path.join(uploadDir, path.basename(name)), { force: true });
    } catch (err) {
      console.error('Could not remove upload', name, err.message);
    }
  };
  const app = express();
  if (trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; " +
        "frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
    });
    next();
  });

  // Reject cross-site state-changing requests (belt and braces on top of SameSite cookies).
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin) {
      let host;
      try {
        host = new URL(origin).host;
      } catch {
        host = null;
      }
      if (host !== req.headers.host) return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    next();
  });

  app.use(express.json({ limit: '100kb' }));
  app.use(auth.loadUser(db));

  const api = express.Router();
  app.use('/api', api);

  // ---------------------------------------------------------------- auth
  const loginAttempts = new Map(); // key -> {count, until}
  function throttle(key) {
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (entry && entry.until > now && entry.count >= 8) {
      throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    }
  }
  function recordFailure(key) {
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (!entry || entry.until < now) loginAttempts.set(key, { count: 1, until: now + 10 * 60e3 });
    else entry.count += 1;
  }

  /**
   * Gives an account its own entry on the People list (so orders can be recorded under it).
   * Reuses an unclaimed person with the same name; otherwise makes a new one.
   */
  function linkPersonToUser(wsId, userId, name, userEmail) {
    const existing = db.prepare('SELECT id, user_id FROM people WHERE workspace_id = ? AND name = ? COLLATE NOCASE').get(wsId, name);
    if (existing && !existing.user_id) {
      db.prepare('UPDATE people SET user_id = ? WHERE id = ?').run(userId, existing.id);
      return;
    }
    let label = name;
    if (existing) label = `${name} (${userEmail.split('@')[0]})`.slice(0, 80);
    for (let n = 2; db.prepare('SELECT 1 FROM people WHERE workspace_id = ? AND name = ? COLLATE NOCASE').get(wsId, label); n++) {
      label = `${name} ${n}`;
    }
    db.prepare('INSERT INTO people (workspace_id, name, user_id) VALUES (?, ?, ?)').run(wsId, label, userId);
  }

  const logEvent = (type, user) => db.prepare('INSERT INTO account_events (type, user_id, workspace_id, email) VALUES (?, ?, ?, ?)')
    .run(type, user.id, user.workspace_id, user.email);

  api.post('/auth/signup', wrap((req, res) => {
    const name = str(req.body.name, 'Your name', { max: 80 });
    const email = emailField(req.body.email);
    const phoneNumber = phone(req.body.phone);
    const smsOptIn = phoneNumber && req.body.sms_opt_in ? 1 : 0;
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 8) throw bad('Password must be at least 8 characters.');
    if (password.length > 200) throw bad('Password is too long.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      throw new HttpError(409, 'An account with that email already exists.');
    }
    const inviteCode = str(req.body.inviteCode, 'Invite code', { max: 20, optional: true }).toUpperCase();

    const userId = tx(db, () => {
      let workspaceId;
      let role;
      if (inviteCode) {
        const ws = db.prepare('SELECT id FROM workspaces WHERE invite_code = ?').get(inviteCode);
        if (!ws) throw bad('That invite code was not found.');
        workspaceId = ws.id;
        role = 'member';
      } else {
        const wsName = str(req.body.workspaceName, 'Workplace name', { max: 80 });
        workspaceId = Number(
          db.prepare('INSERT INTO workspaces (name, invite_code) VALUES (?, ?)').run(wsName, auth.newInviteCode())
            .lastInsertRowid,
        );
        role = 'owner';
      }
      const uid = Number(
        db.prepare(`INSERT INTO users (workspace_id, email, name, phone, sms_opt_in, password_hash, role)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(workspaceId, email, name, phoneNumber, smsOptIn, auth.hashPassword(password), role).lastInsertRowid,
      );
      linkPersonToUser(workspaceId, uid, name, email);
      logEvent('signup', { id: uid, workspace_id: workspaceId, email });
      return uid;
    });
    auth.createSession(db, res, userId, secureCookies);
    res.status(201).json({ ok: true });
  }));

  api.post('/auth/login', wrap((req, res) => {
    const email = str(req.body.email, 'Email', { max: 200 }).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const key = `${req.ip}|${email}`;
    throttle(key);
    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
    if (!user || !auth.verifyPassword(password, user.password_hash)) {
      recordFailure(key);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    loginAttempts.delete(key);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
    auth.createSession(db, res, user.id, secureCookies);
    res.json({ ok: true });
  }));

  // Forgot password: always answers the same way, so it can't be used to find out
  // which emails have accounts. The link is only sent when the account exists.
  api.post('/auth/forgot', wrap(async (req, res) => {
    const email = str(req.body.email, 'Email', { max: 200 }).toLowerCase();
    const key = `forgot|${req.ip}`;
    throttle(key);
    recordFailure(key);
    const done = () => res.json({ ok: true });

    const user = db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(email);
    if (!user) return done();

    const now = Date.now();
    db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(new Date(now).toISOString());
    // At most one email per account per minute.
    const recent = db.prepare('SELECT 1 FROM password_resets WHERE user_id = ? AND expires_at > ?')
      .get(user.id, new Date(now + (RESET_MINUTES - 1) * 60e3).toISOString());
    if (recent) return done();

    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), user.id, new Date(now + RESET_MINUTES * 60e3).toISOString());

    const base = (publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const link = `${base}/?reset=${token}`;
    try {
      await sendMail({
        to: user.email,
        subject: 'Reset your EatAtRandom password',
        text:
          `Hi ${user.name},\n\n` +
          `Someone (hopefully you) asked to reset the password for your EatAtRandom account.\n\n` +
          `To choose a new password, open this link within ${RESET_MINUTES} minutes:\n\n${link}\n\n` +
          `If you didn't ask for this, you can ignore this email. Your password won't change.\n`,
      });
    } catch (err) {
      console.error('Could not send password reset email:', err.message);
    }
    done();
  }));

  api.post('/auth/reset', wrap((req, res) => {
    const token = typeof req.body.token === 'string' ? req.body.token : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 8) throw bad('Password must be at least 8 characters.');
    if (password.length > 200) throw bad('Password is too long.');
    const row = token
      ? db.prepare('SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?')
        .get(sha256(token), new Date().toISOString())
      : null;
    if (!row) throw bad('This reset link is invalid or has expired. Please ask for a new one.');

    tx(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(password), row.user_id);
      // Every reset link and every existing login for this account stops working.
      db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    });
    // Lift any wrong-password lockout for this account.
    const { email } = db.prepare('SELECT email FROM users WHERE id = ?').get(row.user_id);
    for (const k of loginAttempts.keys()) if (k.endsWith(`|${email}`)) loginAttempts.delete(k);
    auth.createSession(db, res, row.user_id, secureCookies);
    res.json({ ok: true });
  }));

  api.post('/auth/logout', wrap((req, res) => {
    auth.destroySession(db, req, res);
    res.json({ ok: true });
  }));

  api.get('/me', wrap((req, res) => {
    if (!req.user) return res.json({ user: null });
    const ws = db.prepare('SELECT id, name, invite_code, created_at FROM workspaces WHERE id = ?')
      .get(req.user.workspace_id);
    res.json({
      user: { ...req.user, is_admin: isAdmin(req.user) },
      workspace: ws,
      features: { sms: Boolean(sendSms) },
    });
  }));

  // Everything below requires a logged-in user and is scoped to their workspace.
  api.use(auth.requireUser);

  // ----------------------------------------------------------- workspace
  api.get('/workspace/members', wrap((req, res) => {
    res.json(db.prepare('SELECT id, name, email, phone, role, created_at FROM users WHERE workspace_id = ? ORDER BY name COLLATE NOCASE')
      .all(req.user.workspace_id));
  }));

  api.patch('/workspace', auth.requireOwner, wrap((req, res) => {
    const name = str(req.body.name, 'Workplace name', { max: 80 });
    db.prepare('UPDATE workspaces SET name = ? WHERE id = ?').run(name, req.user.workspace_id);
    res.json({ ok: true });
  }));

  api.post('/workspace/invite-code', auth.requireOwner, wrap((req, res) => {
    const code = auth.newInviteCode();
    db.prepare('UPDATE workspaces SET invite_code = ? WHERE id = ?').run(code, req.user.workspace_id);
    res.json({ invite_code: code });
  }));

  const getMember = (wsId, uid) => {
    const m = db.prepare('SELECT id, name, email, role, workspace_id FROM users WHERE id = ? AND workspace_id = ?').get(uid, wsId);
    if (!m) throw notFound('Member not found.');
    return m;
  };

  /** Deletes a login. Their name stays on the People list so order history is kept. */
  function deleteUser(user) {
    tx(db, () => {
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
      logEvent('deleted', user);
    });
  }

  /** Deletes a whole workplace, including uploaded menu files. */
  function deleteWorkspace(wsId) {
    const files = db.prepare(`SELECT m.stored_name FROM menus m JOIN restaurants r ON r.id = m.restaurant_id
      WHERE r.workspace_id = ?`).all(wsId);
    tx(db, () => {
      for (const u of db.prepare('SELECT id, email, workspace_id FROM users WHERE workspace_id = ?').all(wsId)) {
        logEvent('deleted', u);
      }
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(wsId);
    });
    for (const f of files) removeFile(f.stored_name);
  }

  // Owner removes someone from the workplace (deletes their login).
  api.delete('/workspace/members/:id', auth.requireOwner, wrap((req, res) => {
    const m = getMember(req.user.workspace_id, id(req.params.id));
    if (m.id === req.user.id) throw bad('To leave, delete your own account from \u201cMy account\u201d.');
    deleteUser(m);
    res.json({ ok: true });
  }));

  // Owner hands the workplace to someone else.
  api.post('/workspace/members/:id/owner', auth.requireOwner, wrap((req, res) => {
    const m = getMember(req.user.workspace_id, id(req.params.id));
    if (m.id === req.user.id) return res.json({ ok: true });
    tx(db, () => {
      db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(m.id);
      db.prepare("UPDATE users SET role = 'member' WHERE id = ?").run(req.user.id);
    });
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------- account
  api.patch('/account', wrap((req, res) => {
    const u = req.user;
    const name = req.body.name !== undefined ? str(req.body.name, 'Your name', { max: 80 }) : u.name;
    const email = req.body.email !== undefined ? emailField(req.body.email) : u.email;
    const phoneNumber = req.body.phone !== undefined ? phone(req.body.phone) : u.phone;
    const smsOptIn = phoneNumber && (req.body.sms_opt_in !== undefined ? req.body.sms_opt_in : u.sms_opt_in) ? 1 : 0;
    if (email !== u.email && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, u.id)) {
      throw new HttpError(409, 'Another account already uses that email.');
    }
    tx(db, () => {
      db.prepare('UPDATE users SET name = ?, email = ?, phone = ?, sms_opt_in = ? WHERE id = ?')
        .run(name, email, phoneNumber, smsOptIn, u.id);
      if (name !== u.name) {
        const clash = db.prepare('SELECT 1 FROM people WHERE workspace_id = ? AND name = ? COLLATE NOCASE AND (user_id IS NULL OR user_id != ?)')
          .get(u.workspace_id, name, u.id);
        if (!clash) db.prepare('UPDATE people SET name = ? WHERE user_id = ?').run(name, u.id);
      }
    });
    res.json({ ok: true });
  }));

  api.post('/account/password', wrap((req, res) => {
    const current = typeof req.body.current_password === 'string' ? req.body.current_password : '';
    const next = typeof req.body.new_password === 'string' ? req.body.new_password : '';
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!auth.verifyPassword(current, row.password_hash)) throw bad('Your current password is incorrect.');
    if (next.length < 8) throw bad('New password must be at least 8 characters.');
    if (next.length > 200) throw bad('Password is too long.');
    tx(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(next), req.user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    });
    auth.createSession(db, res, req.user.id, secureCookies);
    res.json({ ok: true });
  }));

  api.delete('/account', wrap((req, res) => {
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!auth.verifyPassword(password, row.password_hash)) throw bad('Password is incorrect.');
    const others = db.prepare('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ? AND id != ?')
      .get(req.user.workspace_id, req.user.id).n;
    if (req.user.role === 'owner' && others > 0) {
      throw bad('You own this workplace. Make someone else the owner first, then delete your account.');
    }
    if (others === 0) deleteWorkspace(req.user.workspace_id);
    else deleteUser(req.user);
    auth.destroySession(db, req, res);
    res.json({ ok: true, workspace_deleted: others === 0 });
  }));

  // -------------------------------------------------------------- people
  const getPerson = (wsId, pid) => {
    const p = db.prepare('SELECT * FROM people WHERE id = ? AND workspace_id = ?').get(pid, wsId);
    if (!p) throw notFound('Person not found.');
    return p;
  };
  function findOrCreatePerson(wsId, name) {
    const clean = str(name, 'Name', { max: 80 });
    const existing = db.prepare('SELECT * FROM people WHERE workspace_id = ? AND name = ? COLLATE NOCASE').get(wsId, clean);
    if (existing) return existing;
    const pid = Number(db.prepare('INSERT INTO people (workspace_id, name) VALUES (?, ?)').run(wsId, clean).lastInsertRowid);
    return getPerson(wsId, pid);
  }

  api.get('/people', wrap((req, res) => {
    res.json(db.prepare(`
      SELECT p.id, p.name, p.created_at, p.user_id,
        CASE WHEN p.user_id IS NOT NULL THEN u.email ELSE p.email END AS email,
        (p.user_id IS NOT NULL) AS has_account,
        COALESCE(u.sms_opt_in, 0) AS can_text,
        (SELECT COUNT(*) FROM orders o WHERE o.person_id = p.id) AS order_count,
        (SELECT MAX(o.ordered_on) FROM orders o WHERE o.person_id = p.id) AS last_order_on
      FROM people p LEFT JOIN users u ON u.id = p.user_id
      WHERE p.workspace_id = ?
      ORDER BY p.name COLLATE NOCASE`).all(req.user.workspace_id));
  }));

  api.post('/people', wrap((req, res) => {
    const contact = emailField(req.body.email, { optional: true });
    const p = findOrCreatePerson(req.user.workspace_id, req.body.name);
    if (contact && !p.user_id) db.prepare('UPDATE people SET email = ? WHERE id = ?').run(contact, p.id);
    res.status(201).json(getPerson(req.user.workspace_id, p.id));
  }));

  api.patch('/people/:id', wrap((req, res) => {
    const p = getPerson(req.user.workspace_id, id(req.params.id));
    const name = req.body.name !== undefined ? str(req.body.name, 'Name', { max: 80 }) : p.name;
    // People with an account manage their own email from "My account".
    const contact = req.body.email !== undefined && !p.user_id ? emailField(req.body.email, { optional: true }) : p.email;
    try {
      db.prepare('UPDATE people SET name = ?, email = ? WHERE id = ?').run(name, contact, p.id);
    } catch {
      throw new HttpError(409, 'Someone with that name already exists.');
    }
    res.json(getPerson(req.user.workspace_id, p.id));
  }));

  api.delete('/people/:id', wrap((req, res) => {
    const p = getPerson(req.user.workspace_id, id(req.params.id));
    if (p.user_id) throw bad(`${p.name} has an account. The workplace owner can remove them from the Workplace page.`);
    db.prepare('DELETE FROM people WHERE id = ?').run(p.id);
    res.json({ ok: true });
  }));

  // --------------------------------------------------------- restaurants
  const getRestaurant = (wsId, rid) => {
    const r = db.prepare('SELECT * FROM restaurants WHERE id = ? AND workspace_id = ?').get(rid, wsId);
    if (!r) throw notFound('Restaurant not found.');
    return r;
  };
  function restaurantFields(body, partial) {
    const out = {};
    if (!partial || body.name !== undefined) out.name = str(body.name, 'Restaurant name', { max: 120 });
    for (const [k, label, max] of [['cuisine', 'Cuisine', 60], ['address', 'Address', 200], ['phone', 'Phone', 40], ['notes', 'Notes', 1000]]) {
      if (!partial || body[k] !== undefined) out[k] = str(body[k], label, { max, optional: true });
    }
    if (!partial || body.website !== undefined) out.website = website(body.website);
    if (!partial || body.saved !== undefined) out.saved = body.saved === undefined ? 1 : body.saved ? 1 : 0;
    if (!partial || body.meals !== undefined) out.meals = body.meals === undefined ? MEAL_TYPES.join(',') : meals(body.meals);
    return out;
  }

  api.get('/restaurants', wrap((req, res) => {
    const savedOnly = req.query.saved === '1';
    res.json(db.prepare(`
      SELECT r.*,
        (SELECT COUNT(*) FROM spins s WHERE s.restaurant_id = r.id) AS win_count,
        (SELECT MAX(s.created_at) FROM spins s WHERE s.restaurant_id = r.id) AS last_won_at,
        (SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) AS order_count,
        (SELECT COUNT(*) FROM menus m WHERE m.restaurant_id = r.id) AS menu_count,
        (SELECT COUNT(*) FROM menu_items i WHERE i.restaurant_id = r.id) AS item_count
      FROM restaurants r
      WHERE r.workspace_id = ? ${savedOnly ? 'AND r.saved = 1' : ''}
      ORDER BY r.saved DESC, r.name COLLATE NOCASE`).all(req.user.workspace_id));
  }));

  api.post('/restaurants', wrap((req, res) => {
    const f = restaurantFields(req.body, false);
    const rid = Number(db.prepare(`
      INSERT INTO restaurants (workspace_id, name, cuisine, address, phone, website, notes, saved, meals)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(req.user.workspace_id, f.name, f.cuisine, f.address, f.phone, f.website, f.notes, f.saved, f.meals).lastInsertRowid);
    res.status(201).json(getRestaurant(req.user.workspace_id, rid));
  }));

  api.get('/restaurants/:id', wrap((req, res) => {
    const r = getRestaurant(req.user.workspace_id, id(req.params.id));
    r.menus = db.prepare('SELECT id, meal_type, original_name, mime_type, size, uploaded_at FROM menus WHERE restaurant_id = ? ORDER BY meal_type, uploaded_at DESC').all(r.id);
    r.items = db.prepare(`
      SELECT i.*, (SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = i.restaurant_id AND o.item = i.name COLLATE NOCASE) AS times_ordered
      FROM menu_items i WHERE i.restaurant_id = ? ORDER BY i.meal_type, i.name COLLATE NOCASE`).all(r.id);
    r.orders = db.prepare(`
      SELECT o.id, o.item, o.notes, o.ordered_on, o.spin_id, p.id AS person_id, p.name AS person_name
      FROM orders o JOIN people p ON p.id = o.person_id
      WHERE o.restaurant_id = ? ORDER BY o.ordered_on DESC, o.id DESC LIMIT 200`).all(r.id);
    // Each person's most recent order here — "the usual".
    r.usuals = db.prepare(`
      SELECT p.id AS person_id, p.name AS person_name, o.item, o.ordered_on
      FROM orders o JOIN people p ON p.id = o.person_id
      WHERE o.restaurant_id = ? AND o.id = (
        SELECT o2.id FROM orders o2 WHERE o2.restaurant_id = o.restaurant_id AND o2.person_id = o.person_id
        ORDER BY o2.ordered_on DESC, o2.id DESC LIMIT 1)
      ORDER BY p.name COLLATE NOCASE`).all(r.id);
    r.win_count = db.prepare('SELECT COUNT(*) AS n FROM spins WHERE restaurant_id = ?').get(r.id).n;
    res.json(r);
  }));

  api.patch('/restaurants/:id', wrap((req, res) => {
    const r = getRestaurant(req.user.workspace_id, id(req.params.id));
    const f = restaurantFields(req.body, true);
    const keys = Object.keys(f);
    if (keys.length) {
      db.prepare(`UPDATE restaurants SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
        .run(...keys.map((k) => f[k]), r.id);
    }
    res.json(getRestaurant(req.user.workspace_id, r.id));
  }));

  api.delete('/restaurants/:id', wrap((req, res) => {
    const r = getRestaurant(req.user.workspace_id, id(req.params.id));
    const files = db.prepare('SELECT stored_name FROM menus WHERE restaurant_id = ?').all(r.id);
    db.prepare('DELETE FROM restaurants WHERE id = ?').run(r.id);
    for (const f of files) removeFile(f.stored_name);
    res.json({ ok: true });
  }));

  // --------------------------------------------------------------- menus
  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadDir,
      filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + MENU_MIME[file.mimetype]),
    }),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (MENU_MIME[file.mimetype]) cb(null, true);
      else cb(new HttpError(400, 'Menus must be a PDF or an image (PNG, JPG, WEBP, GIF).'));
    },
  });

  api.post('/restaurants/:id/menus', (req, res, next) => {
    // Check ownership before accepting the file.
    try {
      req.restaurant = getRestaurant(req.user.workspace_id, id(req.params.id));
    } catch (err) {
      return next(err);
    }
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return next(bad('Menu files must be 15 MB or smaller.'));
        return next(err);
      }
      try {
        if (!req.file) throw bad('Please choose a file to upload.');
        let mt;
        try {
          mt = mealType(req.body.meal_type);
        } catch (e) {
          removeFile(req.file.filename);
          throw e;
        }
        const original = path.basename(String(req.file.originalname || 'menu')).slice(0, 200);
        const mid = Number(db.prepare(`
          INSERT INTO menus (restaurant_id, meal_type, stored_name, original_name, mime_type, size)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(req.restaurant.id, mt, req.file.filename, original, req.file.mimetype, req.file.size).lastInsertRowid);
        res.status(201).json(db.prepare('SELECT id, meal_type, original_name, mime_type, size, uploaded_at FROM menus WHERE id = ?').get(mid));
      } catch (e) {
        next(e);
      }
    });
  });

  const getMenu = (wsId, mid) => {
    const m = db.prepare(`
      SELECT m.* FROM menus m JOIN restaurants r ON r.id = m.restaurant_id
      WHERE m.id = ? AND r.workspace_id = ?`).get(mid, wsId);
    if (!m) throw notFound('Menu not found.');
    return m;
  };

  api.get('/menus/:id/file', wrap((req, res) => {
    const m = getMenu(req.user.workspace_id, id(req.params.id));
    res.set('Content-Type', m.mime_type);
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(m.original_name)}`);
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(uploadDir, m.stored_name), { headers: { 'Content-Type': m.mime_type } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Menu file is missing.' });
    });
  }));

  api.patch('/menus/:id', wrap((req, res) => {
    const m = getMenu(req.user.workspace_id, id(req.params.id));
    db.prepare('UPDATE menus SET meal_type = ? WHERE id = ?').run(mealType(req.body.meal_type), m.id);
    res.json({ ok: true });
  }));

  api.delete('/menus/:id', wrap((req, res) => {
    const m = getMenu(req.user.workspace_id, id(req.params.id));
    db.prepare('DELETE FROM menus WHERE id = ?').run(m.id);
    removeFile(m.stored_name);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------- menu items
  const getItem = (wsId, iid) => {
    const i = db.prepare(`
      SELECT i.* FROM menu_items i JOIN restaurants r ON r.id = i.restaurant_id
      WHERE i.id = ? AND r.workspace_id = ?`).get(iid, wsId);
    if (!i) throw notFound('Menu item not found.');
    return i;
  };

  api.post('/restaurants/:id/items', wrap((req, res) => {
    const r = getRestaurant(req.user.workspace_id, id(req.params.id));
    const name = str(req.body.name, 'Item name', { max: 120 });
    const price = str(req.body.price, 'Price', { max: 20, optional: true });
    const mt = mealType(req.body.meal_type);
    const iid = Number(db.prepare('INSERT INTO menu_items (restaurant_id, name, price, meal_type) VALUES (?, ?, ?, ?)')
      .run(r.id, name, price, mt).lastInsertRowid);
    res.status(201).json(getItem(req.user.workspace_id, iid));
  }));

  api.patch('/items/:id', wrap((req, res) => {
    const i = getItem(req.user.workspace_id, id(req.params.id));
    const name = req.body.name !== undefined ? str(req.body.name, 'Item name', { max: 120 }) : i.name;
    const price = req.body.price !== undefined ? str(req.body.price, 'Price', { max: 20, optional: true }) : i.price;
    const mt = req.body.meal_type !== undefined ? mealType(req.body.meal_type) : i.meal_type;
    db.prepare('UPDATE menu_items SET name = ?, price = ?, meal_type = ? WHERE id = ?').run(name, price, mt, i.id);
    res.json(getItem(req.user.workspace_id, i.id));
  }));

  api.delete('/items/:id', wrap((req, res) => {
    const i = getItem(req.user.workspace_id, id(req.params.id));
    db.prepare('DELETE FROM menu_items WHERE id = ?').run(i.id);
    res.json({ ok: true });
  }));

  // --------------------------------------------------------------- spins
  /**
   * The server picks the winner (crypto-random) so results can't be nudged from the
   * browser; the client then animates the wheel to land on winner_index.
   */
  api.post('/spins', wrap((req, res) => {
    const wsId = req.user.workspace_id;
    const ids = Array.isArray(req.body.restaurant_ids) ? req.body.restaurant_ids.map((v) => id(v, 'restaurant')) : [];
    const unique = [...new Set(ids)];
    if (unique.length < 2) throw bad('Add at least two restaurants to the wheel.');
    if (unique.length > MAX_WHEEL) throw bad(`The wheel holds at most ${MAX_WHEEL} restaurants.`);
    const candidates = unique.map((rid) => {
      const r = getRestaurant(wsId, rid);
      return { id: r.id, name: r.name };
    });
    const mt = mealType(req.body.meal_type);

    // Respin: the previous result is thrown away (it never counts in history or stats),
    // and the new spin remembers how many times the group respun.
    let respins = 0;
    let replaced = null;
    if (req.body.respin_of) {
      replaced = db.prepare('SELECT id, respins FROM spins WHERE id = ? AND workspace_id = ?').get(id(req.body.respin_of, 'spin'), wsId);
      if (!replaced) throw notFound('The spin to redo was not found.');
      if (db.prepare('SELECT 1 FROM orders WHERE spin_id = ?').get(replaced.id)) {
        throw bad('Orders were already recorded for that spin, so it can\u2019t be respun.');
      }
      respins = replaced.respins + 1;
    }

    // Every restaurant on the wheel has exactly the same chance: a uniform pick from a
    // cryptographically secure random source. No weighting of any kind.
    const winnerIndex = crypto.randomInt(candidates.length);
    const winner = candidates[winnerIndex];
    const sid = tx(db, () => {
      if (replaced) db.prepare('DELETE FROM spins WHERE id = ?').run(replaced.id);
      return Number(db.prepare(`
        INSERT INTO spins (workspace_id, restaurant_id, restaurant_name, meal_type, candidates, spun_by, respins)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(wsId, winner.id, winner.name, mt, JSON.stringify(candidates), req.user.id, respins).lastInsertRowid);
    });
    res.status(201).json({ spin_id: sid, winner_index: winnerIndex, winner, candidates, respins });
  }));

  api.get('/spins', wrap((req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
    const rows = db.prepare(`
      SELECT s.id, s.restaurant_id, s.restaurant_name, s.meal_type, s.candidates, s.created_at, s.respins, s.headcount, s.notes,
        u.name AS spun_by_name,
        (SELECT COUNT(*) FROM orders o WHERE o.spin_id = s.id) AS order_count
      FROM spins s LEFT JOIN users u ON u.id = s.spun_by
      WHERE s.workspace_id = ? ORDER BY s.created_at DESC, s.id DESC LIMIT ?`).all(req.user.workspace_id, limit);
    for (const r of rows) r.candidates = JSON.parse(r.candidates);
    res.json(rows);
  }));

  function getSpin(wsId, sid) {
    const s = db.prepare('SELECT id, restaurant_id, restaurant_name, meal_type, created_at, respins, headcount, notes FROM spins WHERE id = ? AND workspace_id = ?').get(sid, wsId);
    if (!s) throw notFound('Spin not found.');
    return s;
  }

  api.get('/spins/:id', wrap((req, res) => {
    res.json(getSpin(req.user.workspace_id, id(req.params.id)));
  }));

  // Catering details: how many people to feed and anything the caterer should know.
  api.patch('/spins/:id', wrap((req, res) => {
    const s = getSpin(req.user.workspace_id, id(req.params.id));
    const sets = {};
    if (req.body.headcount !== undefined) {
      const raw = req.body.headcount;
      if (raw === null || raw === '') sets.headcount = null;
      else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > 10000) throw bad('Headcount must be a whole number from 1 to 10,000.');
        sets.headcount = n;
      }
    }
    if (req.body.notes !== undefined) sets.notes = str(req.body.notes, 'Notes', { max: 2000, optional: true });
    const keys = Object.keys(sets);
    if (keys.length) {
      db.prepare(`UPDATE spins SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => sets[k]), s.id);
    }
    res.json(getSpin(req.user.workspace_id, s.id));
  }));

  api.delete('/spins/:id', wrap((req, res) => {
    const s = db.prepare('SELECT id FROM spins WHERE id = ? AND workspace_id = ?').get(id(req.params.id), req.user.workspace_id);
    if (!s) throw notFound('Spin not found.');
    db.prepare('DELETE FROM spins WHERE id = ?').run(s.id);
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------- orders
  api.get('/orders', wrap((req, res) => {
    const where = ['o.workspace_id = ?'];
    const args = [req.user.workspace_id];
    for (const [q, col] of [['restaurant_id', 'o.restaurant_id'], ['person_id', 'o.person_id'], ['spin_id', 'o.spin_id']]) {
      if (req.query[q]) {
        where.push(`${col} = ?`);
        args.push(id(req.query[q], q));
      }
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
    res.json(db.prepare(`
      SELECT o.id, o.item, o.notes, o.ordered_on, o.spin_id, o.created_at,
        p.id AS person_id, p.name AS person_name, r.id AS restaurant_id, r.name AS restaurant_name
      FROM orders o JOIN people p ON p.id = o.person_id JOIN restaurants r ON r.id = o.restaurant_id
      WHERE ${where.join(' AND ')} ORDER BY o.ordered_on DESC, o.id DESC LIMIT ?`).all(...args, limit));
  }));

  api.post('/orders', wrap((req, res) => {
    const wsId = req.user.workspace_id;
    const r = getRestaurant(wsId, id(req.body.restaurant_id, 'restaurant'));
    const item = str(req.body.item, 'What they ordered', { max: 200 });
    const notes = str(req.body.notes, 'Notes', { max: 500, optional: true });
    const orderedOn = isoDate(req.body.ordered_on);
    let spinId = null;
    if (req.body.spin_id) {
      const s = db.prepare('SELECT id, restaurant_id FROM spins WHERE id = ? AND workspace_id = ?').get(id(req.body.spin_id, 'spin'), wsId);
      if (!s) throw notFound('Spin not found.');
      spinId = s.id;
    }
    const oid = tx(db, () => {
      const person = req.body.person_id
        ? getPerson(wsId, id(req.body.person_id, 'person'))
        : findOrCreatePerson(wsId, req.body.person_name);
      // Optionally remember the dish on the restaurant's item list.
      if (req.body.save_item) {
        const exists = db.prepare('SELECT 1 FROM menu_items WHERE restaurant_id = ? AND name = ? COLLATE NOCASE').get(r.id, item);
        if (!exists) {
          db.prepare('INSERT INTO menu_items (restaurant_id, name, meal_type) VALUES (?, ?, ?)')
            .run(r.id, item, mealType(req.body.meal_type));
        }
      }
      return Number(db.prepare(`
        INSERT INTO orders (workspace_id, restaurant_id, person_id, spin_id, item, notes, ordered_on)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(wsId, r.id, person.id, spinId, item, notes, orderedOn).lastInsertRowid);
    });
    res.status(201).json(db.prepare(`
      SELECT o.*, p.name AS person_name, r.name AS restaurant_name
      FROM orders o JOIN people p ON p.id = o.person_id JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.id = ?`).get(oid));
  }));

  api.delete('/orders/:id', wrap((req, res) => {
    const o = db.prepare('SELECT id FROM orders WHERE id = ? AND workspace_id = ?').get(id(req.params.id), req.user.workspace_id);
    if (!o) throw notFound('Order not found.');
    db.prepare('DELETE FROM orders WHERE id = ?').run(o.id);
    res.json({ ok: true });
  }));

  // --------------------------------------------------------------- stats
  api.get('/stats', wrap((req, res) => {
    res.json(buildStats(db, req.user.workspace_id));
  }));

  registerNotifyRoutes(api, { db, sendMail, sendSms });
  registerExportRoutes(api, { db });
  api.use('/admin', createAdminRouter({ db, isAdmin }));

  api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

  // ------------------------------------------------------------- static
  const publicDir = path.join(__dirname, '..', 'public');
  // no-cache: browsers keep their copy but check for a newer one on every load
  // (a quick 304 when nothing changed), so updates show up immediately.
  app.use(express.static(publicDir, {
    index: 'index.html',
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  }));
  // Site owner's dashboard. The page itself is public; its data needs an admin login.
  app.get(['/ear-admin', '/ear-admin/*'], (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.set('X-Robots-Tag', 'noindex');
    res.sendFile(path.join(publicDir, 'admin.html'));
  });
  app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

  // -------------------------------------------------------------- errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong.' : err.message });
  });

  return app;
}

module.exports = { createApp, MEAL_TYPES };
