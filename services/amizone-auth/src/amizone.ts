// Amizone verification. Verifies credentials ONCE and returns a sanitized
// profile, or null if the credentials are rejected. NEVER logs or persists the
// password — the caller passes it in and it never leaves this module.

export type AmizoneProfile = {
  amizone_id: string;
  full_name: string;
  role: 'student' | 'faculty' | 'staff';
  batch: string | null;
  department: string | null;
};

const MOCK = process.env.MOCK_AMIZONE === 'true';

export async function verifyAmizone(
  amizoneId: string,
  password: string
): Promise<AmizoneProfile | null> {
  return MOCK ? mockVerify(amizoneId, password) : realVerify(amizoneId, password);
}

// ponytail: mock is the supported MVP path. go-amizone (ditsuke/go-amizone) is
// ARCHIVED as of Nov 2024 and its public instance may be down, so the real path
// below is untestable here. In mock mode any non-empty credentials succeed
// EXCEPT password === 'wrong', which lets a developer exercise both the success
// and the 401 paths without a real Amizone account. Flip MOCK_AMIZONE=false to
// use realVerify against your own deployed amizone-api-server.
export function mockVerify(amizoneId: string, password: string): AmizoneProfile | null {
  if (!amizoneId || !password || password === 'wrong') return null;
  return {
    amizone_id: amizoneId,
    full_name: `Amity Student ${amizoneId}`,
    role: 'student',
    batch: 'B.Tech CSE 2022-26',
    department: 'Computer Science & Engineering',
  };
}

// NOT IMPLEMENTED. Real Amizone verification is deliberately deferred — Amizone's
// login now sits behind Cloudflare bot-protection, which breaks go-amizone's
// server-side form-POST approach. The only viable automation path is a headless
// real browser (Playwright), which must be tested against live Cloudflare before
// it can be trusted; if Cloudflare escalates to a CAPTCHA the fallback is college
// email-OTP verification. This is a separate, timeboxed task — see the repo-root
// notes AMIZONE-MAKE-IT-REAL.md and AMIZONE-CLOUDFLARE-REALITY.md. Until then,
// setting MOCK_AMIZONE=false fails loudly rather than pretending to work.
async function realVerify(_amizoneId: string, _password: string): Promise<AmizoneProfile | null> {
  throw new Error(
    'real Amizone verification not implemented (Cloudflare) — see AMIZONE-CLOUDFLARE-REALITY.md; keep MOCK_AMIZONE=true'
  );
}

// Drops blank values so an update can't erase what is already saved.
export function knownFields<T extends Record<string, string | null>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v)) as Partial<T>;
}

export type CookieCheck = { ok: true; amizoneId: string } | { ok: false; reason: 'rejected' | 'blocked' | 'id_not_found'; detail?: string };

// This page's own form carries the logged-in student's ID in a field:
// <input id="Amizone_Id" value="...">. Opening it only shows the form; nothing is saved.
const ID_PAGE = '/RegisterForWifi/mac/MacRegistration';

export function idOnPage(html: string): string | null {
  const ids = new Set<string>();
  for (const [tag] of html.matchAll(/<input\b[^>]*>/gi)) {
    if (!/\sid=["']Amizone_Id["']/i.test(tag)) continue;
    ids.add(tag.match(/\svalue=["']([^"']*)["']/i)?.[1]?.trim() ?? '');
  }
  const [id] = ids;
  return ids.size === 1 && id ? id : null; // two different answers = no answer
}

// The phone supplies the cookies, so one that simply spells out the ID proves
// nothing. Drop those: the answer must come from Amizone's own login session.
export function withoutId(cookie: string, id: string): string {
  const has = (v: string) => v.toLowerCase().includes(id.toLowerCase());
  return cookie
    .split(/;\s*/)
    .filter((c) => {
      let plain = c;
      try {
        plain = decodeURIComponent(c);
      } catch {}
      const value = plain.slice(plain.indexOf('=') + 1);
      return !has(plain) && !has(Buffer.from(value, 'base64').toString('latin1'));
    })
    .join('; ');
}

// Why no ID was found, in counts only: never an ID, a cookie or page text.
export function pageShape(html: string): string {
  const tags = (html.match(/<input\b[^>]*>/gi) ?? []).filter((t) => /Amizone_Id/i.test(t));
  const filled = tags.filter((t) => /\svalue=["'][^"']+["']/i.test(t)).length;
  return `size=${html.length} inputs=${(html.match(/<input\b/gi) ?? []).length} idFields=${tags.length} filled=${filled}`;
}

// Asks Amizone whose login a cookie is. The cookie is used for this one request
// and dropped: never logged, returned or saved. Throws if Amizone is unreachable.
export async function whoseLogin(cookie: string, base = 'https://s.amizone.net'): Promise<CookieCheck> {
  const res = await fetch(new URL(ID_PAGE, base), {
    // Logged-out visitors are redirected; following it would open the logout page.
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    // Amizone checks the Referer as well as the cookie.
    headers: { Cookie: cookie, Referer: new URL('/', base).href, 'User-Agent': 'MeAau-login-check' },
  });
  const html = await res.text();
  if (res.headers.get('cf-mitigated') === 'challenge') return { ok: false, reason: 'blocked' };
  if (res.status >= 500) throw new Error('amizone_unavailable');
  if (res.status !== 200 || /name=["']_UserName["']/i.test(html)) return { ok: false, reason: 'rejected', detail: `status=${res.status}` };
  const amizoneId = idOnPage(html);
  return amizoneId ? { ok: true, amizoneId } : { ok: false, reason: 'id_not_found', detail: pageShape(html) };
}
