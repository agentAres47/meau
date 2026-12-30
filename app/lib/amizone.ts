import { requireOptionalNativeModule } from 'expo';
import { supabase } from './supabase';

const BASE = process.env.EXPO_PUBLIC_AMIZONE_AUTH_URL;

// Any login failure the user can't fix. The login screen shows its own title for it.
export const SERVER_DOWN = "Please try again in a moment. If it keeps happening, check your internet.";

// The account is in a ride on another phone. The login itself worked and is
// finished by finishLogin() once that ride ends.
export const IN_RIDE = 'in_ride';

// fetch with a hard timeout so a bad network path fails fast instead of hanging.
async function fetchWithTimeout(url: string, init: RequestInit, ms = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export type WebviewProfile = {
  amizone_id: string;
  full_name?: string;
  batch?: string | null;
  department?: string | null;
};

// Only in our own Android build; missing in Expo Go and on iPhone.
const cookieModule = requireOptionalNativeModule<{ take(): string }>('AmizoneCookie');

// The login cookie must never cross the internet unencrypted.
const canConfirm = !!cookieModule && (__DEV__ || !!BASE?.startsWith('https://'));

// Student login: the server asks Amizone whose login this is. Where that isn't
// possible yet (Expo Go, iPhone, a server without the check) it uses the older
// route, which the server switches off with REQUIRE_CONFIRMED_LOGIN.
export async function verifyStudent(params: { token: string; amizoneId: string }): Promise<void> {
  const older = () => verifyWebview({ token: params.token, profile: { amizone_id: params.amizoneId } });
  const cookie = canConfirm ? cookieModule?.take() : '';
  if (!cookie) return older();
  const found = await send('/verify-cookie', params.token, { amizone_id: params.amizoneId, cookie }, 25000);
  if (!found) return older();
}

// Confirms a real in-WebView Amizone login to the server, which creates/links
// the verified row keyed by the Amizone login id. Client-attested (see
// /verify-webview on the server). Throws a user-facing message on failure.
export async function verifyWebview(params: {
  token: string;
  profile: WebviewProfile;
}): Promise<void> {
  if (!(await send('/verify-webview', params.token, params.profile))) {
    throw new Error(SERVER_DOWN);
  }
}

// Finishes a login that was waiting with IN_RIDE. Throws IN_RIDE while the ride is
// still on; `force` moves it to this phone right away.
export async function finishLogin(token: string, force: boolean): Promise<void> {
  if (!(await send('/finish-login', token, { force }))) throw new Error(SERVER_DOWN);
}

// Returns false only when this server doesn't have the route.
async function send(path: string, token: string, payload: object, ms?: number): Promise<boolean> {
  if (!BASE) throw new Error('Verification service is not configured.');

  let res: Response;
  try {
    res = await fetchWithTimeout(`${BASE}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    }, ms);
  } catch {
    throw new Error(SERVER_DOWN);
  }

  if (res.ok) return true;
  if (res.status === 404) return false;

  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 400 && body.error === 'invalid_amizone_id') {
    throw new Error("Couldn't read your Amizone ID. Try logging in again.");
  }
  if (body.error === IN_RIDE) throw new Error(IN_RIDE);
  if (body.error === 'login_expired') {
    throw new Error('That took too long. Please log in to Amizone again.');
  }
  if (body.error === 'id_mismatch') {
    throw new Error('That Amizone login belongs to a different ID. Use your own ID and try again.');
  }
  if (body.error === 'amizone_rejected') {
    throw new Error("Amizone didn't confirm your login. Please log in again.");
  }
  if (body.error === 'update_required') {
    throw new Error("This version of MeAau can't confirm your login. Please use the latest app.");
  }
  if (res.status === 401) {
    // The server rejected our Supabase token outright (its auth.users row is
    // gone — e.g. the account was deleted or the DB was wiped since this
    // device last signed in). ensureSession() would otherwise keep handing
    // back this same dead cached session forever, so "Try again" could never
    // actually work. Clear it now so the next ensureSession() mints a fresh
    // anonymous session instead of looping on this one.
    await supabase.auth.signOut();
    throw new Error('Your session expired. Please try again.');
  }
  throw new Error(SERVER_DOWN);
}
