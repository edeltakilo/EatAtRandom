'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');

/**
 * Sends plain-text email through the local sendmail binary (Postfix, Exim, etc.).
 * When no sendmail is available (e.g. local development) the message is printed
 * to the console instead, so reset links can still be used.
 */
function createMailer({ from, sendmailPath = '/usr/sbin/sendmail' } = {}) {
  const useSendmail = Boolean(from) && fs.existsSync(sendmailPath);

  return async function sendMail({ to, subject, text }) {
    if (!useSendmail) {
      console.log(`[mail] (not sent: no sendmail or MAIL_FROM)\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
      return;
    }
    const clean = (s) => String(s).replace(/[\r\n]+/g, ' ');
    const message = [
      `From: EatAtRandom <${clean(from)}>`,
      `To: ${clean(to)}`,
      `Subject: ${clean(subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      text,
      '',
    ].join('\n');

    await new Promise((resolve, reject) => {
      // -i: a line with a single "." does not end the message; -f: envelope sender.
      const child = spawn(sendmailPath, ['-i', '-f', from, '--', to], { stdio: ['pipe', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`sendmail exited ${code}: ${stderr.trim()}`))));
      child.stdin.end(message);
    });
  };
}

module.exports = { createMailer };
