import {Hono} from 'hono';
import {validator} from 'hono/validator';

import {RESTAURANT} from '../../content/site';
import {isEmail} from '../../lib/booking';
import type {EmailTestSend} from '../../lib/types';
import {type EmailProblem, sendEmail} from '../../platform/email';
import {problem, requireAuth, requirePermission, withDb, withViewer} from '../../platform/guards';
import {isUniqueViolation} from '../db-errors';
import {PERMISSIONS} from '../permissions';

/**
 * A test email, so the owner can check that the app's email works (`/dashboard/email-test`).
 * Holders of `site:email:test` only (the admin role by default):
 *
 *   GET  /site-api/email-test               the latest test sends (masked addresses only)
 *   POST /site-api/email-test               send one: {to, requestKey}
 *
 * The content is fixed (nobody can use this to send their own words), a person may send
 * `MAX_PER_HOUR` an hour, and the address is never stored: each row keeps a masked copy.
 * The row is saved FIRST, then sent with the key `email-test-<row id>`: a retry of the same
 * press (same `requestKey`) finds the row and sends under the same key, so never twice.
 * In the Preview the platform emails nobody and answers `test: true` (docs/agent/email.md). Whether a
 * live one was delivered: the owner's Plugins → Email page lists every message and its status.
 */

const MAX_PER_HOUR = 10;
const LIST_SIZE = 20;
const HOUR = 60 * 60 * 1000;
const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

const select = {
  id: true,
  toMasked: true,
  status: true,
  problem: true,
  deliveryStatus: true,
  test: true,
  createdAt: true,
} as const;

/** What the owner reads for each problem: plain words, never the platform's code. */
const PROBLEM_WORDS: Record<EmailProblem, string> = {
  not_set_up: 'Email isn’t set up for this app yet. Choose the address it sends as on the app’s Plugins tab in your dashboard.',
  marketing_not_set_up: 'Newsletters need the sender’s postal address. Add it on the Plugins → Email page.',
  no_emails: 'Your account has no emails left this month. Add emails on the Plugins page.',
  marketing_not_included: 'Your emails don’t include newsletters.',
  domain_not_verified: 'Your sending domain isn’t verified yet. Finish it on the Plugins → Email page.',
  paused: 'Sending is paused for your account. Your dashboard says why.',
  daily_limit: 'Today’s sending limit is reached. Try again tomorrow.',
  trial_recipient: 'During the free trial the app can only email your own team’s addresses. Send to one of those, or try again once your plan is active.',
  try_later: 'Email is busy right now. Try again in a minute.',
  invalid: 'That email couldn’t be sent as it is. Check the address.',
  conflict: 'That send clashed with an earlier one. Press Send again.',
  not_found: 'The platform doesn’t know that message.',
};

const wordsFor = (code: string | null) => (code ? (PROBLEM_WORDS[code as EmailProblem] ?? 'The email couldn’t be sent.') : null);

/** `m•••@gmail.com`: enough to recognise, never the address. */
function mask(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}•••${email.slice(at)}`.slice(0, 80);
}

type Row = {
  id: number;
  toMasked: string;
  status: string;
  problem: string | null;
  deliveryStatus: string | null;
  test: boolean;
  createdAt: Date;
};

const view = (row: Row): EmailTestSend => ({
  ...row,
  problem: wordsFor(row.problem),
  createdAt: row.createdAt.toISOString(),
});

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch]!);

/** The fixed test email. Only our own words and the time: nothing a person typed. */
function testEmail(sentAt: Date) {
  const name = RESTAURANT.name;
  const when = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'}).format(sentAt);
  return {
    subject: `Test email from ${name}`,
    text: `This is a test email from ${name}.\n\nIf you can read this, the app's email works.\n\nSent ${when} (UK time) from the dashboard's Email test screen.`,
    html: `<div style="font-family:Georgia,serif;max-width:520px;margin:0 auto;padding:24px;color:#2b2a26">
<h1 style="font-size:22px;margin:0 0 16px">Test email from ${escapeHtml(name)}</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 12px">If you can read this, the app’s email works.</p>
<p style="font-size:14px;line-height:1.5;color:#6b675e;margin:0">Sent ${escapeHtml(when)} (UK time) from the dashboard’s Email test screen.</p>
</div>`,
  };
}

const sendBody = validator('json', (value, c) => {
  const v = (value ?? {}) as Record<string, unknown>;
  const to = typeof v.to === 'string' ? v.to.trim().toLowerCase() : '';
  const requestKey = typeof v.requestKey === 'string' ? v.requestKey : '';
  if (!isEmail(to)) {
    return c.json({...problem('invalid_input', 'Check the address.'), fields: {to: 'Enter a valid email address, like name@example.com.'}}, 422);
  }
  if (!KEY_RE.test(requestKey)) return c.json(problem('invalid_input', 'Reload the page and try again.'), 422);
  return {to, requestKey};
});

const TEST = PERMISSIONS.EMAIL_TEST;

export const emailTestRoutes = new Hono()
  .get('/', withViewer, requireAuth, requirePermission(TEST), withDb, async c => {
    const rows = await c.var.db.emailTestSend.findMany({select, orderBy: {id: 'desc'}, take: LIST_SIZE});
    return c.json({sends: rows.map(view)});
  })

  .post('/', sendBody, withViewer, requireAuth, requirePermission(TEST), withDb, async c => {
    const {to, requestKey} = c.req.valid('json');
    const db = c.var.db;
    const userId = c.var.viewer.id;

    // A retry of the same press: answer what it got, or finish a send that never got its answer.
    let row = await db.emailTestSend.findUnique({where: {userId_requestKey: {userId, requestKey}}, select});
    if (row && row.status !== 'sending') return c.json({send: view(row)});

    if (!row) {
      const recent = await db.emailTestSend.findMany({
        where: {userId, createdAt: {gte: new Date(Date.now() - HOUR)}},
        select: {id: true},
        take: MAX_PER_HOUR,
      });
      if (recent.length >= MAX_PER_HOUR) {
        return c.json(problem('too_many', `You can send ${MAX_PER_HOUR} test emails an hour. Try again later.`), 429);
      }
      try {
        row = await db.emailTestSend.create({data: {userId, requestKey, toMasked: mask(to)}, select});
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Two copies of the same press at once: the other one sends.
        const landed = await db.emailTestSend.findUnique({where: {userId_requestKey: {userId, requestKey}}, select});
        if (!landed) throw err;
        return c.json({send: view(landed)});
      }
    }

    const sent = await sendEmail(c.req.url, {
      to,
      ...testEmail(row.createdAt),
      tags: ['email-test'],
      idempotencyKey: `email-test-${row.id}`,
    });
    if (!sent.ok) console.warn(`test email ${row.id} not sent: ${sent.problem} ${sent.code}`);

    const updated = await db.emailTestSend.update({
      where: {id: row.id},
      data: sent.ok
        ? {status: 'accepted', problem: null, messageId: sent.messages[0]?.id ?? null, deliveryStatus: sent.messages[0]?.status ?? null, test: sent.test}
        : {status: 'failed', problem: sent.problem},
      select,
    });
    return c.json({send: view(updated)}, 201);
  });
