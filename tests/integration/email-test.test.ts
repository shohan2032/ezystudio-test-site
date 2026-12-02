import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

import {Browser, configureEnv, DATABASE_URL, db, resetDatabase, signedIn, userId} from './support/harness';

/**
 * The dashboard's Email test (`src/server/routes/email-test.ts`) against a real Postgres:
 * only holders of `site:email:test` may send, a retry of the same press sends ONCE (same key),
 * the address is never stored, and a platform problem is told in words, not codes.
 */

const sendEmail = vi.fn();
vi.mock('../../src/platform/email', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/platform/email')>()),
  sendEmail: (...args: unknown[]) => sendEmail(...args),
}));

const {app} = await import('../../src/server/app');

async function makeAdmin(email: string) {
  const id = await userId(email);
  const admin = await db.role.findUniqueOrThrow({where: {slug: 'admin'}, select: {id: true}});
  await db.userRole.deleteMany({where: {userId: id}});
  await db.userRole.create({data: {userId: id, roleId: admin.id}});
}

const KEY = 'press-0000000000000001';

describe.skipIf(!DATABASE_URL)('email test (integration, real Postgres)', () => {
  beforeAll(configureEnv);
  beforeEach(async () => {
    await resetDatabase();
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ok: true, test: true, messages: [{id: 'test_1', status: 'delivered'}]});
  });
  afterAll(() => db.$disconnect());

  it('a member without the permission can neither send nor list', async () => {
    const member = await signedIn(app, 'mel@example.com');
    expect((await member.post('/site-api/email-test', {to: 'mel@example.com', requestKey: KEY})).status).toBe(403);
    expect((await member.get('/site-api/email-test')).status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await new Browser(app).get('/site-api/email-test')).status).toBe(401);
  });

  it('an admin sends once per press, under a key from the row, and the address is never stored', async () => {
    const admin = await signedIn(app, 'ada@example.com');
    await makeAdmin('ada@example.com');
    const first = await admin.post('/site-api/email-test', {to: 'Ada@Example.com', requestKey: KEY});
    expect(first.status).toBe(201);
    const again = await admin.post('/site-api/email-test', {to: 'ada@example.com', requestKey: KEY});
    expect(again.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [, input] = sendEmail.mock.calls[0] as [string, {to: string; idempotencyKey: string; html: string}];
    expect(input.to).toBe('ada@example.com');
    expect(input.idempotencyKey).toMatch(/^email-test-\d+$/);
    expect(input.idempotencyKey).not.toContain('@');

    const send = first.json.send as {toMasked: string; status: string; test: boolean};
    expect(send).toMatchObject({toMasked: 'a•••@example.com', status: 'accepted', test: true});
    const rows = await db.emailTestSend.findMany();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('ada@example.com');

    const list = await admin.get('/site-api/email-test');
    expect(JSON.stringify(list.json)).not.toContain('ada@example.com');
  });

  it('a platform problem is saved and told in plain words, never the code', async () => {
    const admin = await signedIn(app, 'ada@example.com');
    await makeAdmin('ada@example.com');
    sendEmail.mockResolvedValue({ok: false, problem: 'not_set_up', code: 'E_EMAIL_NOT_SET_UP', status: 409, message: 'x'});
    const res = await admin.post('/site-api/email-test', {to: 'ada@example.com', requestKey: KEY});
    const send = res.json.send as {status: string; problem: string};
    expect(send.status).toBe('failed');
    expect(send.problem).toContain('Plugins');
    expect(JSON.stringify(res.json)).not.toContain('E_EMAIL');
  });

  it('rejects a bad address with a field error, and limits sends per hour', async () => {
    const admin = await signedIn(app, 'ada@example.com');
    await makeAdmin('ada@example.com');
    const bad = await admin.post('/site-api/email-test', {to: 'not-an-email', requestKey: KEY});
    expect(bad.status).toBe(422);
    expect(bad.json.fields).toHaveProperty('to');
    for (let i = 0; i < 10; i++) {
      expect((await admin.post('/site-api/email-test', {to: 'ada@example.com', requestKey: `press-${String(i).padStart(16, '0')}`})).status).toBe(201);
    }
    expect((await admin.post('/site-api/email-test', {to: 'ada@example.com', requestKey: 'press-9999999999999999'})).status).toBe(429);
  });
});
