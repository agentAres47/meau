import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import { knownFields, verifyAmizone, whoseLogin, withoutId } from './amizone.js';

const PORT = Number(process.env.PORT ?? 8080);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
}

// Service-role client — bypasses RLS. Used only server-side to create/link the
// verified profile row. The key must never ship in the app bundle.
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type ProfileFields = {
  amizone_id: string;
  full_name: string;
  role: 'student' | 'faculty' | 'staff';
  batch: string | null;
  department: string | null;
};

// Verified logins waiting for a ride on the account's other phone to end, by auth
// user id. ponytail: in memory, so a server restart means logging in again.
const waiting = new Map<string, { profile: ProfileFields; since: number }>();
const WAIT_MS = 12 * 60 * 60_000; // rides are closed after 12 hours at the latest (0039)

// Matched with someone, as driver, passenger or in a pool. A ride still looking
// for people doesn't count: it simply carries on, on the new phone. Null = unknown.
async function inRide(profileId: string): Promise<boolean | null> {
  const [ride, pool] = await Promise.all([
    admin.from('ride_requests').select('id').eq('status', 'matched')
      .or(`passenger_id.eq.${profileId},matched_driver_id.eq.${profileId}`).limit(1),
    admin.from('auto_pool_sessions').select('id').eq('status', 'matched').eq('profile_id', profileId).limit(1),
  ]);
  if (ride.error || pool.error) return null;
  return ride.data.length > 0 || pool.data.length > 0;
}

// Makes the old phone log out right away instead of at its next 30 s check
// (app/_layout.tsx listens). Only a hint: the phone checks for itself, so a lost
// or faked one does no harm.
async function tellOldPhone(authUserId: string): Promise<void> {
  const channel = admin.channel(`account:${authUserId}`);
  try {
    await channel.httpSend('moved', {});
  } catch (e) {
    console.warn(`could not tell the old phone: ${e instanceof Error ? e.message : 'error'}`);
  } finally {
    await admin.removeChannel(channel);
  }
}

// Create or re-link a verified profile row (service role). Shared by both verify
// paths. Releases this session from any other identity first (auth_user_id is
// unique), then updates the existing row for this amizone_id or inserts a new
// one — preserving everything the user filled in on re-login: the WebView path only
// knows the Amizone id, so blanks must never overwrite a saved name/department.
// One phone per account: linking here logs the other phone out, so while the
// account is in a ride this answers 'in_ride' instead and remembers the login for
// /finish-login. Returns null on success or a short error code.
async function linkProfile(authUserId: string, p: ProfileFields, force = false): Promise<string | null> {
  const { data: existing, error: selErr } = await admin
    .from('profiles')
    .select('id, auth_user_id')
    .eq('amizone_id', p.amizone_id)
    .maybeSingle();
  if (selErr) return 'profile_lookup_failed';

  const movingPhones = !!existing?.auth_user_id && existing.auth_user_id !== authUserId;
  if (movingPhones && !force) {
    const riding = await inRide(existing.id);
    if (riding === null) return 'ride_lookup_failed';
    if (riding) {
      for (const [id, w] of waiting) if (Date.now() - w.since > WAIT_MS) waiting.delete(id);
      if (!waiting.has(authUserId)) waiting.set(authUserId, { profile: p, since: Date.now() });
      return 'in_ride';
    }
  }

  const { error: relErr } = await admin
    .from('profiles')
    .update({ auth_user_id: null })
    .eq('auth_user_id', authUserId)
    .neq('amizone_id', p.amizone_id);
  if (relErr) return 'profile_unbind_failed';

  if (existing) {
    const { error } = await admin
      .from('profiles')
      .update({
        auth_user_id: authUserId,
        ...knownFields({ full_name: p.full_name, batch: p.batch, department: p.department }),
      })
      .eq('amizone_id', p.amizone_id);
    if (error) return 'profile_link_failed';
    if (movingPhones) {
      // The old phone can no longer remove itself. The new one registers after login.
      const { error: pushErr } = await admin.from('push_tokens').delete().eq('profile_id', existing.id);
      if (pushErr) console.warn('could not clear the old phone\'s notifications');
      void tellOldPhone(existing.auth_user_id!);
    }
    return null;
  }

  const { error } = await admin.from('profiles').insert({
    auth_user_id: authUserId,
    amizone_id: p.amizone_id,
    full_name: p.full_name,
    role: p.role,
    batch: p.batch,
    department: p.department,
    verified_amity: true,
  });
  return error ? 'profile_create_failed' : null;
}

// Resolve the app's anonymous Supabase session -> auth user id, or null if bad.
async function resolveAuthUser(token: string): Promise<string | null> {
  const { data, error } = await admin.auth.getUser(token);
  return error || !data.user ? null : data.user.id;
}

const app = express();
// Requests arrive through the Cloudflare Tunnel on this same machine. Trust only
// private addresses to pass on the real one, so req.ip is the student's.
app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);
app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// Rate limit: 60 verify attempts per minute per IP. Not the 5 in 03-AUTH-AMIZONE.md:
// everyone on campus Wi-Fi shares one address, and passwords are only ever tried on
// Amizone's own page, so this guards against floods, not password guessing.
const verifyLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

// Once true, only logins Amizone itself confirms are accepted. The two older
// routes trust what the phone (or mock mode) says, so both are switched off.
const requireConfirmed: express.RequestHandler = (_req, res, next) => {
  if (process.env.REQUIRE_CONFIRMED_LOGIN === 'true') return res.status(403).json({ error: 'update_required' });
  next();
};

app.post('/verify', requireConfirmed, verifyLimiter, async (req, res) => {
  const { amizone_id, password } = (req.body ?? {}) as { amizone_id?: string; password?: string };
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');

  if (!amizone_id || !password) {
    return res.status(400).json({ error: 'missing_credentials' });
  }
  if (!token) {
    return res.status(401).json({ error: 'missing_session' });
  }

  // Validate the app's anonymous Supabase session so verified_amity can't be
  // forged by a client writing its own row (client insert is disabled by RLS).
  const authUserId = await resolveAuthUser(token);
  if (!authUserId) {
    return res.status(401).json({ error: 'invalid_session' });
  }

  let profile;
  try {
    profile = await verifyAmizone(amizone_id, password);
  } catch {
    // Upstream go-amizone/Amizone failure — distinct from a credential rejection.
    return res.status(502).json({ error: 'amizone_unavailable' });
  }
  // `password` is now out of scope. It is never logged, returned, or persisted.

  if (!profile) {
    return res.status(401).json({ verified: false, error: 'invalid_credentials' });
  }

  const linkErr = await linkProfile(authUserId, profile);
  if (linkErr) return res.status(linkErr === 'in_ride' ? 409 : 500).json({ error: linkErr });

  return res.json({ verified: true, profile });
});

// Amizone login as the verification gate: the app drove a real Amizone login
// inside a WebView (human solved Cloudflare Turnstile — automation is blocked,
// see AMIZONE-CLOUDFLARE-REALITY.md). Reaching the logged-in area proves the
// user is a real Amity member. We identify the account by the Amizone login id
// they typed (unique per user; captured from the login field, NOT scraped from a
// profile page — that's unreliable, e.g. students with no issued ID card). Name
// and the rest are collected in complete-profile. Row creation stays server-side
// so RLS/ownership hold. Client-attested (server can't re-verify: the Amizone
// session cookie is HttpOnly — v2 hardening needs a dev build with native cookie
// access).
app.post('/verify-webview', requireConfirmed, verifyLimiter, async (req, res) => {
  const body = (req.body ?? {}) as {
    amizone_id?: string;
    full_name?: string;
    batch?: string | null;
    department?: string | null;
  };
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');

  const amizoneId = (body.amizone_id ?? '').trim();
  // Validate at this trust boundary. The login id is the only required field;
  // name/batch are optional (filled later or by a future ID-card scan).
  if (!/^[A-Za-z0-9._@-]{3,40}$/.test(amizoneId)) {
    return res.status(400).json({ error: 'invalid_amizone_id' });
  }
  if (!token) {
    return res.status(401).json({ error: 'missing_session' });
  }

  const authUserId = await resolveAuthUser(token);
  if (!authUserId) {
    return res.status(401).json({ error: 'invalid_session' });
  }

  const fullName = (body.full_name ?? '').trim();
  const linkErr = await linkProfile(authUserId, {
    amizone_id: amizoneId,
    full_name: fullName.length >= 2 && fullName.length <= 100 ? fullName : '',
    role: 'student', // user confirms in complete-profile
    batch: (body.batch ?? null)?.toString().slice(0, 100) || null,
    department: (body.department ?? null)?.toString().slice(0, 100) || null,
  });
  if (linkErr) return res.status(linkErr === 'in_ride' ? 409 : 500).json({ error: linkErr });

  return res.json({ verified: true });
});

// Student login confirmed by Amizone: the app sends the login cookie from the
// WebView, we ask Amizone whose it is, and the typed ID must match the answer.
// TODO(v2): the staff portal is a separate site and has no such check yet.
app.post('/verify-cookie', verifyLimiter, async (req, res) => {
  const { amizone_id, cookie } = (req.body ?? {}) as { amizone_id?: unknown; cookie?: unknown };
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');

  const typedId = typeof amizone_id === 'string' ? amizone_id.trim() : '';
  if (!/^[A-Za-z0-9._@-]{3,40}$/.test(typedId)) return res.status(400).json({ error: 'invalid_amizone_id' });
  if (typeof cookie !== 'string' || !/^[\x20-\x7e]{1,8000}$/.test(cookie)) {
    return res.status(400).json({ error: 'invalid_cookie' });
  }
  if (!token) return res.status(401).json({ error: 'missing_session' });
  const authUserId = await resolveAuthUser(token);
  if (!authUserId) return res.status(401).json({ error: 'invalid_session' });

  const kept = withoutId(cookie, typedId);
  const names = (c: string) => c.split(/;\s*/).filter(Boolean).map((x) => x.split('=')[0]);
  const dropped = names(cookie).filter((n) => !names(kept).includes(n)).length;
  let login;
  try {
    login = await whoseLogin(kept);
  } catch (e) {
    console.warn(`verify-cookie: could not ask Amizone (${e instanceof Error ? e.name : 'error'})`);
    return res.status(502).json({ error: 'amizone_unavailable' });
  }
  if (!login.ok) {
    console.warn(`verify-cookie refused: ${login.reason} ${login.detail ?? ''} cookies=${names(cookie).length} dropped=${dropped}`);
    return res.status(login.reason === 'rejected' ? 403 : 502).json({ error: `amizone_${login.reason}` });
  }
  if (login.amizoneId.toLowerCase() !== typedId.toLowerCase()) return res.status(403).json({ error: 'id_mismatch' });

  const linkErr = await linkProfile(authUserId, {
    amizone_id: login.amizoneId,
    full_name: '', // filled in complete-profile
    role: 'student',
    batch: null,
    department: null,
  });
  if (linkErr) console.warn(`verify-cookie: ${linkErr}`);
  if (linkErr) return res.status(linkErr === 'in_ride' ? 409 : 500).json({ error: linkErr });
  return res.json({ verified: true });
});

// The new phone asks this while it waits for the ride on the other phone to end.
// `force` moves the ride here now: the other phone may be lost, dead or wiped.
// Its own limiter: waiting phones ask every 15 s and must not use up campus logins.
const finishLimiter = rateLimit({ windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false });
app.post('/finish-login', finishLimiter, async (req, res) => {
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'missing_session' });
  const authUserId = await resolveAuthUser(token);
  if (!authUserId) return res.status(401).json({ error: 'invalid_session' });

  const login = waiting.get(authUserId);
  if (!login || Date.now() - login.since > WAIT_MS) return res.status(410).json({ error: 'login_expired' });

  const linkErr = await linkProfile(authUserId, login.profile, req.body?.force === true);
  if (linkErr) return res.status(linkErr === 'in_ride' ? 409 : 500).json({ error: linkErr });
  waiting.delete(authUserId);
  return res.json({ verified: true });
});

app.listen(PORT, () => {
  // Never log request bodies or credentials.
  console.log(`amizone-auth listening on :${PORT} (mock=${process.env.MOCK_AMIZONE === 'true'})`);
});
