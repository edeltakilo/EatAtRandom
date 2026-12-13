'use strict';
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { createMailer } = require('./mailer');
const { createSms } = require('./sms');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.DATABASE_FILE || path.join(ROOT, 'data', 'eatatrandom.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
const PROD = process.env.NODE_ENV === 'production';

const db = openDb(DB_FILE);
const app = createApp({
  db,
  uploadDir: UPLOAD_DIR,
  secureCookies: PROD,
  trustProxy: process.env.TRUST_PROXY === '1',
  publicUrl: process.env.PUBLIC_URL || '',
  sendMail: createMailer({ from: process.env.MAIL_FROM, sendmailPath: process.env.SENDMAIL_PATH }),
  sendSms: createSms({
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    from: process.env.TWILIO_FROM,
  }),
  adminEmails: (process.env.ADMIN_EMAILS || '').split(','),
});

app.listen(PORT, () => {
  console.log(`EatAtRandom running on http://localhost:${PORT}`);
});
