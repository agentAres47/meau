import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { startNotificationDrainer } from './notify.js';

const settle = () => new Promise((r) => setTimeout(r, 30));

test('sends as soon as something happens, once each, also mid-send', async (t) => {
  t.mock.method(console, 'log', () => {});
  let outbox: { id: string; profile_id: string; title: string; body: string; data: object }[] = [];
  const add = (id: string) => outbox.push({ id, profile_id: 'p1', title: id, body: '', data: {} });
  const wakes: (() => void)[] = [];
  const channel = { on: (_e: string, _f: object, cb: () => void) => (wakes.push(cb), channel), subscribe: () => channel };
  const admin = {
    channel: () => channel,
    from: (table: string) => ({
      select: () =>
        table === 'push_tokens'
          ? { in: async () => ({ data: [{ profile_id: 'p1', expo_push_token: 'tok' }] }) }
          : { is: () => ({ order: () => ({ limit: async () => ({ data: [...outbox], error: null }) }) }) },
      update: () => ({ in: async (_c: string, ids: string[]) => void (outbox = outbox.filter((r) => !ids.includes(r.id))) }),
    }),
  } as unknown as SupabaseClient;

  const sent: string[] = [];
  let release = () => {};
  t.mock.method(globalThis, 'fetch', async (_url: string, init: { body: string }) => {
    const messages = JSON.parse(init.body) as { title: string; priority: string }[];
    for (const m of messages) {
      assert.equal(m.priority, 'high');
      sent.push(m.title);
    }
    if (messages[0].title === 'slow') await new Promise<void>((r) => (release = r));
    return new Response(JSON.stringify({ data: messages.map(() => ({ status: 'ok' })) }));
  });

  t.mock.timers.enable({ apis: ['setInterval'] }); // the timer never fires on its own here
  startNotificationDrainer(admin, 3000);

  add('first');
  wakes[0]();
  await settle();
  assert.deepEqual(sent, ['first'], 'must not wait for the timer');

  // One arrives while another is still being sent: it goes next, nothing twice.
  add('slow');
  wakes[0]();
  await settle();
  add('second');
  wakes[1]();
  await settle();
  release();
  await settle();
  assert.deepEqual(sent, ['first', 'slow', 'second']);

  // A missed event is still picked up by the timer.
  add('missed');
  t.mock.timers.tick(3000);
  await settle();
  assert.deepEqual(sent, ['first', 'slow', 'second', 'missed']);
});
