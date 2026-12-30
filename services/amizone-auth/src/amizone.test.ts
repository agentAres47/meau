import assert from 'node:assert';
import http from 'node:http';
import { knownFields, mockVerify, whoseLogin, withoutId } from './amizone.js';

// ponytail: one runnable check on the credential gate — the only branching logic
// in mock mode. Run with `npm test`.
assert.strictEqual(mockVerify('', 'pass'), null, 'empty id must be rejected');
assert.strictEqual(mockVerify('A1234', ''), null, 'empty password must be rejected');
assert.strictEqual(mockVerify('A1234', 'wrong'), null, 'sentinel "wrong" must be rejected');

const ok = mockVerify('A1234', 'anything');
assert.ok(ok, 'valid credentials must be accepted');
assert.strictEqual(ok.amizone_id, 'A1234');
assert.strictEqual(ok.role, 'student');
assert.ok(ok.full_name.includes('A1234'));

// Logging in again sends no name; that must not erase the saved one.
assert.deepStrictEqual(knownFields({ full_name: '', batch: null, department: 'CSE' }), { department: 'CSE' });

// Secure login: only the ID Amizone shows for that cookie counts.
const fake = http.createServer((req, res) => {
  assert.equal(req.url, '/RegisterForWifi/mac/MacRegistration', 'must never follow the redirect to logout');
  assert.ok(req.headers.referer, 'Amizone needs a Referer');
  const c = req.headers.cookie;
  if (c === 'cf=1') return void res.writeHead(403, { 'cf-mitigated': 'challenge' }).end();
  if (c === 'down=1') return void res.writeHead(503).end();
  if (c === 'form=1') return void res.end('<input name="_UserName">');
  if (c === 'noid=1') return void res.end('<p>8811</p>');
  if (c === 'two=1') return void res.end('<input id="Amizone_Id" value="8811"><input id="Amizone_Id" value="9922">');
  if (c !== 'good=1') return void res.writeHead(302, { location: '/Login/logout' }).end();
  res.end('<input id="Name" value="9922"><input type="text" value="8811" readonly id="Amizone_Id" />');
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
const ask = (c: string) => whoseLogin(c, base);
const why = async (c: string) => {
  const r = await ask(c);
  assert.ok(!JSON.stringify(r).includes('8811'), 'a refusal must not reveal an ID');
  return r.ok ? 'ok' : r.reason;
};
assert.deepStrictEqual(await ask('good=1'), { ok: true, amizoneId: '8811' });
assert.equal(await why('two=1'), 'id_not_found');
assert.equal(await why('noid=1'), 'id_not_found');
assert.equal(await why('bad=1'), 'rejected');
assert.equal(await why('form=1'), 'rejected');
assert.equal(await why('cf=1'), 'blocked');
await assert.rejects(ask('down=1'));
fake.closeAllConnections();
fake.close();

// A cookie that spells out the ID is dropped; a real session cookie is kept.
assert.equal(withoutId('s=AbC; user=9922; u=OTkyMg==; e=%39922; x=%', '9922'), 's=AbC; x=%');

console.log('amizone checks passed');
