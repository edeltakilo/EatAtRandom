# EatAtRandom

EatAtRandom.com for when you can't decide what to eat.

A free, web-based lunch roulette for workplaces. Save your team's restaurants, put them on a wheel, spin, and keep a record of where you went and what everyone ordered.

## Features

- **Workplace accounts.** One person creates a workplace; coworkers join with an invite code or link. Each workplace's data is private to it.
- **The wheel.** Pick restaurants from your saved list or add new ones (with a "Save for later" option). Every restaurant gets an evenly sized slice. The wheel spins for about 7 seconds and slows to a stop, with ticking sound, a pointer and confetti. The server picks the winner, so nobody can rig it from the browser.
- **Restaurants.** Cuisine, address, phone, website, notes, and saved vs. one-off.
- **Menus.** Upload PDF or photo menus and sort them into Breakfast, Lunch, Dinner and Catering.
- **Menu items and orders.** Record what each person ordered from each restaurant. People don't need a login to have orders recorded under their name. EatAtRandom remembers each person's "usual" and can fill it in for you.
- **History.** Every past winner: what was on the wheel, who spun it, and the orders for that meal.
- **Stats.** Most visited places, most ordered dishes, biggest eaters, everyone's go-to dish, spins by meal, weekday and month, luckiest and unluckiest restaurants (wins vs. fair odds), and saved places that are overdue for a visit.

## Running it

Needs Node.js 22.13 or newer. It uses Node's built-in SQLite, so there's no database server to set up.

```bash
npm install
npm start          # http://localhost:3000
npm run dev        # restarts when files change
npm test
```

### Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATABASE_FILE` | `data/eatatrandom.db` | SQLite database file |
| `UPLOAD_DIR` | `uploads/` | Where uploaded menus are stored |
| `NODE_ENV` | | Set to `production` to send cookies only over HTTPS |
| `TRUST_PROXY` | | Set to `1` when running behind a reverse proxy or load balancer |

For production, run it behind HTTPS (for example Caddy, nginx, or a hosting platform's proxy) with `NODE_ENV=production TRUST_PROXY=1`. Put `DATABASE_FILE` and `UPLOAD_DIR` on persistent storage and back both up.

## Project layout

```
src/
  server.js   entry point
  app.js      Express app and all API routes
  db.js       SQLite schema
  auth.js     passwords (scrypt), sessions, invite codes
  stats.js    stats queries
public/
  index.html  single-page app shell
  css/        styles
  js/         wheel, UI helpers, one file per page (views/)
test/         API tests (node:test)
```
