import { useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '../../components/Screen';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { ChevronLeft, ShieldCheck } from 'lucide-react-native';
import { colors } from '../../theme/tokens';
import { Button } from '../../components/Button';
import { useSession } from '../../store/session';
import { finishLogin, IN_RIDE, SERVER_DOWN, verifyStudent, verifyWebview } from '../../lib/amizone';

// Amity runs two SEPARATE Amizone portals, with different login markup:
//   student — s.amizone.net,  <form id="loginform">, input name="_UserName",
//             Cloudflare Turnstile
//   staff   — adminamizone,   <form id="form1">,     input name="txtUser_name",
//             ASP.NET WebForms (__VIEWSTATE) + Google reCAPTCHA
// Only the login page differs; the post-login "is the form gone?" check works
// the same way for both, just against that portal's own selectors.
const PORTALS = {
  student: {
    url: 'https://s.amizone.net/',
    userSelector: 'input[name="_UserName"]',
    captchaHint: 'tick “Verify you are human”',
  },
  staff: {
    url: 'https://amizone.net/adminamizone/index.aspx',
    userSelector: 'input[name="txtUser_name"]',
    captchaHint: 'tick “I’m not a robot”',
  },
} as const;

type PortalKey = keyof typeof PORTALS;

// iOS applies this list to iframes too, and Turnstile renders in an about:srcdoc
// frame. The default (http/https/about:blank) blocks it, so the check never ends.
const ORIGIN_WHITELIST = ['http://*', 'https://*', 'about:srcdoc'];

// Runs after every page load. On the login page it captures the Amizone ID from
// the username field (that's our account key; login itself is the proof of
// membership) — reading as the user types and again at submit. When the login
// field is gone (and it's not the error page), the user is verified.
// Detection keys off the USERNAME FIELD rather than the form id: both portals
// wrap everything in a <form>, but only the login page has that input.
function hookJs(userSelector: string) {
  return `(function(){
  function post(o){try{window.ReactNativeWebView.postMessage(JSON.stringify(o));}catch(e){}}
  function grab(el){ if(!el) return; var v=(el.value||'').trim(); if(v){ post({type:'id',v:v}); } }
  try{
    var inputs=document.querySelectorAll('${userSelector}');
    if(inputs.length){
      for(var i=0;i<inputs.length;i++){
        (function(node){
          grab(node);
          if(!node.__meaau){ node.__meaau=true;
            node.addEventListener('input',function(){ grab(node); });
            node.addEventListener('change',function(){ grab(node); });
            node.addEventListener('blur',function(){ grab(node); });
          }
        })(inputs[i]);
      }
      var form=inputs[0].form;
      if(form && !form.__meaauS){ form.__meaauS=true; form.addEventListener('submit',function(){ grab(form.querySelector('${userSelector}')); }); }
      post({type:'status',loggedIn:false});
    } else {
      post({type:'status',loggedIn: location.href.toLowerCase().indexOf('error')<0});
    }
  }catch(e){ post({type:'err',msg:String((e&&e.message)||e)}); }
})(); true;`;
}

export default function AmizoneWebview() {
  const { portal } = useLocalSearchParams<{ portal?: string }>();
  // Default to student: it's the overwhelmingly common case, and it keeps a
  // param-less deep link to this route working exactly as it did before.
  const portalKey: PortalKey = portal === 'staff' ? 'staff' : 'student';
  const { url: amizoneUrl, userSelector, captchaHint } = PORTALS[portalKey];

  const ensureSession = useSession((s) => s.ensureSession);
  const refreshProfile = useSession((s) => s.refreshProfile);
  const signOut = useSession((s) => s.signOut);
  const sessionStatus = useSession((s) => s.status);

  // Every visit here is the start of a fresh login/signup attempt. Clear any
  // cached session up front so ensureSession() below always mints a new one —
  // otherwise a stale session (account deleted, DB wiped since last login)
  // only surfaces as "session expired" AFTER the user's solved Turnstile and
  // logged into Amizone for real, wasting that work for nothing.
  useEffect(() => {
    // Expo Router can restore this WebView before session hydration finishes.
    // Signing out during that loading window erases a valid returning user's
    // session before the auth guard can route them back into the app.
    if (sessionStatus === 'onboarding') void signOut();
  }, [sessionStatus, signOut]);

  // <object>: the library's default type parameter resolves props to `never`.
  const webRef = useRef<WebView<object>>(null);
  const idRef = useRef('');
  const loginPageSeen = useRef(false);
  const submitted = useRef(false);
  const done = useRef(false);

  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function completeVerification() {
    if (done.current) return;
    if (!idRef.current) {
      hardFail("We couldn't read your Amizone ID. Please log in again.");
      return;
    }
    done.current = true;
    setWorking(true);
    try {
      const token = await ensureSession();
      if (portalKey === 'student') await verifyStudent({ token, amizoneId: idRef.current });
      else await verifyWebview({ token, profile: { amizone_id: idRef.current } });
      await refreshProfile();
      router.replace('/(onboarding)/complete-profile');
    } catch (e) {
      hardFail(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  // The account is in a ride on another phone. `force` = "Use this phone instead".
  // A tap on that overrules a check already on its way.
  const finishing = useRef<{ force: boolean } | null>(null);
  async function finishWaiting(force: boolean) {
    if (finishing.current && (!force || finishing.current.force)) return;
    const attempt = { force };
    finishing.current = attempt;
    if (force) setWorking(true);
    const enter = () => router.replace('/(onboarding)/complete-profile');
    try {
      await finishLogin(await ensureSession(), force);
      await refreshProfile();
      enter();
    } catch (e) {
      if (finishing.current !== attempt) return;
      // The login may have gone through with only the answer lost on the way.
      await refreshProfile().catch(() => {});
      if (useSession.getState().profile) return enter();
      const message = e instanceof Error ? e.message : SERVER_DOWN;
      // A dropped connection while waiting is fine: we simply ask again.
      if (message !== IN_RIDE && (force || message !== SERVER_DOWN)) hardFail(message);
      else setWorking(false);
    } finally {
      if (finishing.current === attempt) finishing.current = null;
    }
  }

  const waiting = error === IN_RIDE;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void finishWaiting(false), 15000);
    return () => clearInterval(t);
  }, [waiting]);

  // A recoverable dead-end (network/timeout/no id): swap Amizone for our own
  // page. The WebView unmounts, so a retry starts from a clean login.
  function hardFail(message: string) {
    done.current = false;
    submitted.current = false;
    loginPageSeen.current = false;
    setWorking(false);
    setError(message);
  }

  function retry() {
    idRef.current = '';
    setError(null);
  }

  // Amizone itself didn't load. Ignored once we're already confirming a login.
  function pageFailed() {
    if (!done.current) hardFail(SERVER_DOWN);
  }

  // Watchdog: the loader must never spin forever.
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => {
      hardFail(SERVER_DOWN);
    }, 30000);
    return () => clearTimeout(t);
  }, [working]);

  function onMessage(e: WebViewMessageEvent) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'id') {
      const v = String(msg.v ?? '').trim();
      if (v) idRef.current = v;
      return;
    }
    if (msg.type === 'status') {
      if (msg.loggedIn === true) {
        // Only trust "the login field is gone" AFTER we've actually seen the
        // login page. `incognito` means every visit starts signed out, so a
        // first-load "logged in" can only mean the selector didn't match this
        // portal's markup — treat that as a scrape failure, never as success,
        // or we'd verify someone who never logged in.
        if (!loginPageSeen.current) {
          hardFail(SERVER_DOWN);
          return;
        }
        completeVerification();
      } else {
        // On a login page. If we just submitted, the creds were rejected —
        // Amizone re-renders its own error, so just drop our loader and let the
        // user retry in the page.
        loginPageSeen.current = true;
        if (submitted.current) {
          submitted.current = false;
          setWorking(false);
        }
      }
    }
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <View className="px-4 pt-2 pb-2 flex-row items-center">
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          className="w-10 h-10 -ml-2 items-center justify-center active:opacity-60"
        >
          <ChevronLeft color={colors.text} size={24} />
        </Pressable>
        <Text className="text-text text-base font-semibold">Log in to Amizone</Text>
      </View>

      {!working && !error ? (
        <View className="flex-row items-center gap-2 px-4 py-3 bg-surface border-b border-surface2">
          <ShieldCheck color={colors.accent} size={18} />
          <Text className="text-text text-sm flex-1">
            Log in and {captchaHint}. We never see your password.
          </Text>
        </View>
      ) : null}

      {waiting ? (
        <View className="flex-1 items-center justify-center px-8 pb-16">
          <Text className="mb-4" style={{ fontSize: 64, lineHeight: 80 }} accessible={false}>🚗</Text>
          <Text className="text-text text-xl font-semibold text-center" accessibilityRole="header">
            You're in a ride on another phone
          </Text>
          <Text className="text-muted text-base text-center mt-2 mb-8" accessibilityLiveRegion="polite">
            Keep this page open. When that ride ends, you'll be logged in here and logged out there.
          </Text>
          <ActivityIndicator color={colors.accent} />
          <Text className="text-muted text-sm text-center mt-8 mb-3">Don't have the other phone?</Text>
          <Button
            label="Use this phone instead"
            variant="secondary"
            onPress={() => void finishWaiting(true)}
            className="self-stretch"
          />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-8 pb-16">
          <Text className="mb-4" style={{ fontSize: 64, lineHeight: 80 }} accessible={false}>😔</Text>
          <Text className="text-text text-xl font-semibold text-center" accessibilityRole="header">
            {error === SERVER_DOWN ? 'Maybe the servers are down' : "Couldn't log you in"}
          </Text>
          <Text className="text-muted text-base text-center mt-2 mb-8" accessibilityLiveRegion="polite">
            {error}
          </Text>
          <Button label="Try again" onPress={retry} className="self-stretch" />
        </View>
      ) : (
        <WebView<object>
          ref={webRef}
          source={{ uri: amizoneUrl }}
          originWhitelist={ORIGIN_WHITELIST}
          onMessage={onMessage}
          onLoadStart={(e) => {
            const url = e.nativeEvent.url ?? '';
            // A main-frame navigation after the login page = the login submit.
            if (loginPageSeen.current && !submitted.current && url.toLowerCase().includes('amizone.net')) {
              submitted.current = true;
              setWorking(true); // hide the page behind our loader
            }
          }}
          onError={pageFailed}
          onHttpError={(e) => {
            // Only 5xx: Amizone's human check answers with a 403 on purpose.
            if (e.nativeEvent.statusCode >= 500) pageFailed();
          }}
          onLoadEnd={() => webRef.current?.injectJavaScript(hookJs(userSelector))}
          // Fresh session every time — no remembered Amizone login, so the password
          // is always actually verified and the id capture always runs.
          incognito
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          style={{ flex: 1, backgroundColor: colors.bg }}
        />
      )}

      {working ? (
        <View className="absolute inset-0 bg-bg items-center justify-center">
          <ActivityIndicator color={colors.accent} />
          <Text className="text-muted text-sm mt-3">Signing you in…</Text>
        </View>
      ) : null}
    </Screen>
  );
}
