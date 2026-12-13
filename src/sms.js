'use strict';

/**
 * Text messages through Twilio's REST API (no SDK needed).
 * Returns null when Twilio isn't configured, and the app then sends email only.
 */
function createSms({ accountSid, authToken, from } = {}) {
  if (!accountSid || !authToken || !from) return null;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;

  return async function sendSms(to, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.json()).message || '';
      } catch {
        /* ignore */
      }
      throw new Error(`Twilio ${res.status}${detail ? `: ${detail}` : ''}`);
    }
  };
}

module.exports = { createSms };
