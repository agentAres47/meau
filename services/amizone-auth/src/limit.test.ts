import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';

// Behind the Cloudflare Tunnel every request reaches us from the same machine;
// the student's own address is the last entry of X-Forwarded-For.
test('login limit counts each student address, not the tunnel', async () => {
  const port = 18082;
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: String(port), SUPABASE_URL: 'http://127.0.0.1:1', SUPABASE_SERVICE_ROLE_KEY: 'x' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise((resolve) => server.stdout.once('data', resolve));
    // An empty body is refused with 400 before anything leaves this machine.
    const attempt = async (forwardedFor: string) =>
      (await fetch(`http://127.0.0.1:${port}/verify-webview`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': forwardedFor },
      })).status;

    // A campus shares one address, so a rush of logins from it must get through.
    for (let i = 0; i < 60; i++) assert.equal(await attempt('203.0.113.1'), 400, `attempt ${i + 1}`);
    assert.equal(await attempt('203.0.113.1'), 429);
    assert.equal(await attempt('198.51.100.9, 203.0.113.1'), 429, 'a made-up address must not dodge the limit');
    assert.equal(await attempt('203.0.113.2'), 400, 'another address must not be blocked');
  } finally {
    server.kill();
  }
});
