import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

// One phone per account, against a stand-in for Supabase. The session token doubles
// as the auth user id.
test('a second phone takes over, but only after the ride ends', async () => {
  let owner: string | null = 'old';
  let riding = false;
  let broken = false;
  let pushCleared = 0;
  const told: string[] = [];

  const db = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (body: unknown, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const q = url.searchParams;
      if (url.pathname === '/auth/v1/user') return send({ id: req.headers.authorization!.slice(7) });
      if (url.pathname === '/rest/v1/ride_requests') {
        if (broken) return send({ message: 'down' }, 500);
        assert.equal(q.get('status'), 'eq.matched');
        assert.equal(q.get('or'), '(passenger_id.eq.p1,matched_driver_id.eq.p1)');
        return send(riding ? [{ id: 'r1' }] : []);
      }
      if (url.pathname === '/rest/v1/auto_pool_sessions') return send([]);
      if (url.pathname === '/rest/v1/push_tokens') {
        assert.equal(q.get('profile_id'), 'eq.p1');
        pushCleared++;
        return send([]);
      }
      if (url.pathname.startsWith('/realtime/v1/api/broadcast/')) {
        told.push(decodeURIComponent(url.pathname.slice('/realtime/v1/api/broadcast/'.length)));
        return send({}, 202);
      }
      if (url.pathname === '/rest/v1/profiles') {
        if (req.method === 'PATCH' && q.get('amizone_id') === 'eq.123456') owner = JSON.parse(raw).auth_user_id;
        return send(req.method === 'GET' ? [{ id: 'p1', auth_user_id: owner }] : []);
      }
      send({ message: `unexpected ${url.pathname}` }, 500);
    });
  });
  await new Promise<void>((resolve) => db.listen(0, '127.0.0.1', resolve));

  const port = 18083;
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      SUPABASE_URL: `http://127.0.0.1:${(db.address() as AddressInfo).port}`,
      SUPABASE_SERVICE_ROLE_KEY: 'x',
      REQUIRE_CONFIRMED_LOGIN: 'false',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const post = async (path: string, phone: string, body: object) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${phone}` },
      body: JSON.stringify(body),
    });
    return `${r.status} ${((await r.json()) as { error?: string }).error ?? 'ok'}`;
  };
  const login = (phone: string) => post('/verify-webview', phone, { amizone_id: '123456' });
  const finish = (phone: string, force = false) => post('/finish-login', phone, { force });

  try {
    await new Promise((resolve) => server.stdout.once('data', resolve));

    // Same phone again: nothing to take over.
    assert.equal(await login('old'), '200 ok');
    assert.equal(pushCleared, 0);

    // No ride: the new phone takes over at once, and the old one gets no more notifications.
    assert.equal(await login('second'), '200 ok');
    assert.equal(owner, 'second');
    assert.equal(pushCleared, 1);

    // In a ride: the new phone waits and the first one keeps the account.
    riding = true;
    assert.equal(await login('third'), '409 in_ride');
    assert.equal(await finish('third'), '409 in_ride');
    assert.equal(owner, 'second');

    // Someone who never logged in can't take it, not even with force.
    assert.equal(await finish('stranger', true), '410 login_expired');
    assert.equal(owner, 'second');

    // Can't tell whether there is a ride: change nothing.
    broken = true;
    assert.equal(await finish('third'), '500 ride_lookup_failed');
    assert.equal(owner, 'second');
    broken = false;

    // The ride ends: the waiting phone gets in, once.
    riding = false;
    assert.equal(await finish('third'), '200 ok');
    assert.equal(owner, 'third');
    assert.equal(await finish('third'), '410 login_expired');

    // "Use this phone instead" doesn't wait.
    riding = true;
    assert.equal(await login('fourth'), '409 in_ride');
    assert.equal(await finish('fourth', true), '200 ok');
    assert.equal(owner, 'fourth');

    // Each phone that lost the account was told at once, and nobody else.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(told, ['old', 'second', 'third'].map((id) => `account:${id}/events/moved`));
  } finally {
    server.kill();
    db.close();
  }
});
