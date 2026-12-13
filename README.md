# EatAtRandom

EatAtRandom.com for when you can't decide what to eat.

A free, web-based lunch roulette for workplaces. Save your team's restaurants, put them on a wheel, spin, and keep a record of where you went and what everyone ordered.

## Features

- **Workplace accounts.** One person creates a workplace; coworkers join with an invite code or link. Everyone gives a name and email; a mobile number is optional. Each workplace's data is private to it.
- **My account.** Change name, email, phone and texting preference; change password; forgot-password emails; delete your account. Workplace owners can remove members or hand ownership to someone else.
- **The wheel.** Pick restaurants from your saved list or add new ones (with a "Save for later" option). Every restaurant gets an evenly sized slice. The wheel spins for about 7 seconds and slows to a stop, with ticking sound, a pointer and confetti.
- **Truly random, accept or respin.** The server picks the winner with a cryptographically secure random number: every restaurant on the wheel has exactly the same chance, with no weighting, and nobody can rig it from the browser. After each spin the group can **Accept** the pick or **Respin**. Respun picks are thrown away and never count in history or stats.
- **Pick by meal.** Mark which meals each restaurant serves (breakfast, lunch, dinner, catering). Choosing a meal on the Spin page filters your saved places to the ones that serve it, and the button becomes “Add all breakfast places”, “Add all dinner places” and so on. It only changes which places are suggested; every place on the wheel still has equal odds.
- **Food's here!** One button tells everyone on an order that the food has arrived, by email (from `MAIL_FROM`) and, for people who opted in, by text message.
- **Restaurants.** Cuisine, address, phone, website, notes, and saved vs. one-off.
- **Menus.** Upload PDF or photo menus and sort them into Breakfast, Lunch, Dinner and Catering.
- **Menu items and orders.** Record what each person ordered from each restaurant. People don't need a login to have orders recorded under their name. EatAtRandom remembers each person's "usual" and can fill it in for you.
- **History.** Every past winner: what was on the wheel, who spun it, and the orders for that meal.
- **Catering details.** Catering spins keep a headcount and notes (delivery time, dietary needs, setup). They show in History and in the spins spreadsheet.
- **Spreadsheet export.** Download every order or every spin as a CSV file that opens in Excel, Numbers or Google Sheets.
- **Admin dashboard** at `/ear-admin` for the site owner: total users with gains and losses over the last 24 hours, 7 and 30 days; all workplaces, searchable and sortable; each workplace's employees and restaurants; every saved restaurant across all workplaces (also grouped by name, to see which places many workplaces share); and a search for any person across every workplace.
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
| `PUBLIC_URL` | | The site's address, e.g. `https://eatatrandom.com`, used in emailed links |
| `MAIL_FROM` | | Sender address for email, e.g. `noreply@eatatrandom.com`. Email goes out through the server's `sendmail`. Without it, emails are printed to the console instead |
| `SENDMAIL_PATH` | `/usr/sbin/sendmail` | Location of `sendmail`, if different |
| `ADMIN_EMAILS` | | Comma-separated emails of accounts that can open `/ear-admin`. Sign up normally with that email, then visit `/ear-admin` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | | Optional. Turns on text messages for "Food's here!" through Twilio. `TWILIO_FROM` is your Twilio number, e.g. `+15551234567`. Without these, messages go by email only |

For production, run it behind HTTPS (for example Caddy, nginx, or a hosting platform's proxy) with `NODE_ENV=production TRUST_PROXY=1`. Put `DATABASE_FILE` and `UPLOAD_DIR` on persistent storage and back both up.

## Project layout

```
src/
  server.js   entry point
  app.js      Express app and all API routes
  db.js       SQLite schema
  auth.js     passwords (scrypt), sessions, invite codes
  stats.js    stats queries
  admin.js    /api/admin: dashboard numbers, workplaces, people search
  notify.js   "Food's here!" messages
  export.js   CSV downloads
  mailer.js   email through sendmail
  sms.js      text messages through Twilio
  util.js     input checks shared by the routes
public/
  index.html  single-page app shell
  admin.html  /ear-admin dashboard
  css/        styles
  js/         wheel, UI helpers, one file per page (views/)
test/         API tests (node:test)
```
