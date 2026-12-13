'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- One-time password reset links. Only a hash of the token is stored.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- People are the names orders are recorded under. They don't need a login.
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, name)
);

CREATE TABLE IF NOT EXISTS restaurants (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cuisine TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  saved INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS menus (
  id INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast','lunch','dinner','catering')),
  stored_name TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price TEXT NOT NULL DEFAULT '',
  meal_type TEXT NOT NULL DEFAULT 'lunch' CHECK (meal_type IN ('breakfast','lunch','dinner','catering')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS spins (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE SET NULL,
  restaurant_name TEXT NOT NULL,
  meal_type TEXT NOT NULL DEFAULT 'lunch',
  candidates TEXT NOT NULL,
  spun_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  spin_id INTEGER REFERENCES spins(id) ON DELETE SET NULL,
  item TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  ordered_on TEXT NOT NULL DEFAULT (date('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_restaurants_ws ON restaurants(workspace_id);
-- Signups and account deletions, so the admin dashboard can show gains and losses.
CREATE TABLE IF NOT EXISTS account_events (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('signup','deleted')),
  user_id INTEGER,
  workspace_id INTEGER,
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- "Food's here" messages that were sent.
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  spin_id INTEGER REFERENCES spins(id) ON DELETE SET NULL,
  restaurant_id INTEGER REFERENCES restaurants(id) ON DELETE SET NULL,
  ordered_on TEXT NOT NULL,
  sent_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  emailed INTEGER NOT NULL DEFAULT 0,
  texted INTEGER NOT NULL DEFAULT 0,
  unreachable INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_people_ws ON people(workspace_id);
CREATE INDEX IF NOT EXISTS idx_events ON account_events(type, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications ON notifications(workspace_id, restaurant_id, ordered_on);
CREATE INDEX IF NOT EXISTS idx_spins_ws ON spins(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_ws ON orders(workspace_id, ordered_on);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant ON orders(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_orders_person ON orders(person_id);
CREATE INDEX IF NOT EXISTS idx_menus_restaurant ON menus(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_items_restaurant ON menu_items(restaurant_id);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Columns added after v1. Each is added only if it isn't there yet. */
const COLUMNS = [
  ['users', 'phone', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'sms_opt_in', 'INTEGER NOT NULL DEFAULT 0'],
  ['people', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL'],
  ['people', 'email', "TEXT NOT NULL DEFAULT ''"],
  ['spins', 'respins', 'INTEGER NOT NULL DEFAULT 0'],
  ['spins', 'headcount', 'INTEGER'],
  ['spins', 'notes', "TEXT NOT NULL DEFAULT ''"],
  ['restaurants', 'meals', "TEXT NOT NULL DEFAULT 'breakfast,lunch,dinner,catering'"],
];

function migrate(db) {
  for (const [table, column, type] of COLUMNS) {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_people_user ON people(user_id)');
  // v1 accounts had no signup event; backfill so totals line up.
  db.exec(`INSERT INTO account_events (type, user_id, workspace_id, email, created_at)
    SELECT 'signup', u.id, u.workspace_id, u.email, u.created_at FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM account_events e WHERE e.type = 'signup' AND e.user_id = u.id)`);
  // Link each v1 account to the person record with the same name in its workplace.
  db.exec(`UPDATE people SET user_id = (
      SELECT u.id FROM users u WHERE u.workspace_id = people.workspace_id AND u.name = people.name COLLATE NOCASE LIMIT 1)
    WHERE user_id IS NULL AND EXISTS (
      SELECT 1 FROM users u WHERE u.workspace_id = people.workspace_id AND u.name = people.name COLLATE NOCASE)`);
}

/** Run fn inside a transaction; rolls back on throw. */
function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, tx };
