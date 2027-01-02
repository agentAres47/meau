import '../global.css';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Stack, useRouter, useSegments, useRootNavigationState } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { colors } from '../theme/tokens';
import { motion } from '../theme/tokens';
import { Alert, AlertHost } from '../components/AppAlert';
import { useSession } from '../store/session';
import { useDriverLive } from '../store/driverLive';
import { supabase } from '../lib/supabase';
import { getMyActiveToken, locksDriver } from '../lib/rides';
import { getLastHomeTabHref } from '../lib/homeTab';
import { useReducedMotion } from '../lib/reducedMotion';
import {
  ensureNotificationPermission,
  routeFromData,
  getInitialNotificationData,
  addNotificationTapListener,
} from '../lib/notifications';

// Keeps the visible route in sync with auth status wherever the user is — e.g.
// signing out from inside a tab must return them to login. index.tsx handles the
// initial cold-start redirect; this handles every status change afterwards.
function useAuthGuard() {
  const status = useSession((s) => s.status);
  const segments = useSegments() as string[];
  const router = useRouter();

  useEffect(() => {
    if (status === 'loading') return;

    // Admin is a second, separate auth branch (a real Supabase Auth session
    // with no `profiles` row) -- it must not be funneled through the student
    // onboarding/ready state machine, which would otherwise see "session but
    // no profile" and bounce it back to the student welcome screen.
    if (segments[0] === '(admin)') return;

    const inOnboarding = segments[0] === '(onboarding)';
    const atCompleteProfile = inOnboarding && segments[1] === 'complete-profile';
    const inAuthScreens =
      inOnboarding &&
      (segments[1] === 'welcome' ||
        segments[1] === 'amizone-login' ||
        segments[1] === 'amizone-webview');

    // Only enforce the onboarding boundary. A ready user is free to roam every
    // authed route (tabs, profile, ride, match, modal...) — just not onboarding.
    if (status === 'ready') {
      if (inOnboarding) router.replace('/(tabs)/passenger');
    } else if (status === 'incomplete') {
      if (!atCompleteProfile) router.replace('/(onboarding)/complete-profile');
    } else if (status === 'onboarding') {
      if (!inAuthScreens) router.replace('/(onboarding)/welcome');
    }
  }, [status, segments, router]);
}

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  const reducedMotion = useReducedMotion();
  const hydrate = useSession((s) => s.hydrate);
  const subscribe = useSession((s) => s.subscribe);
  const profileId = useSession((s) => s.profile?.id);
  const status = useSession((s) => s.status);
  // True once expo-router's navigator has actually mounted. Routing before this
  // throws "navigate before mounting the Root Layout" — the cold-start-from-
  // notification crash.
  const navReady = !!useRootNavigationState()?.key;
  const router = useRouter();
  const segments = useSegments() as string[];
  const activeGroup = segments[0];
  const activeScreen = segments[1];
  const restoredHomeTab = useRef(false);
  // Payload of a tapped notification awaiting a route. Held until the user is
  // authed ('ready') so a COLD-START tap (status still 'loading' at boot) isn't
  // dropped, and a tap never deep-links past the auth gate.
  const [pendingRoute, setPendingRoute] = useState<unknown>(null);

  useEffect(() => {
    hydrate();
    return subscribe();
  }, [hydrate, subscribe]);

  // Arm the driver tab-lock at BOOT, not just when the Driver tab happens to
  // mount. store/driverLive is in-memory and starts false every launch, and
  // only driver.tsx ever set it — so after killing the app with a ride live,
  // the lock was down and Passenger/Auto Pool were freely tappable, letting a
  // driver wander off (and toward self-matching) while their ride was still
  // published. driver.tsx still owns it once mounted; this just makes the
  // cold-start state honest.
  const setDriverLive = useDriverLive((s) => s.setLive);
  const setDriverChecking = useDriverLive((s) => s.setChecking);
  const driverLive = useDriverLive((s) => s.live);
  const driverChecking = useDriverLive((s) => s.checking);
  useEffect(() => {
    if (status === 'loading') {
      setDriverLive(false);
      setDriverChecking(true);
      return;
    }
    if (status !== 'ready' || !profileId) {
      setDriverLive(false);
      setDriverChecking(false);
      return;
    }
    let alive = true;
    let request = 0;

    const syncActiveRide = () => {
      const thisRequest = ++request;
      setDriverChecking(true);
      getMyActiveToken(profileId)
        .then((token) => {
          if (!alive || thisRequest !== request) return;
          setDriverLive(locksDriver(token));
          setDriverChecking(false);
        })
        .catch(() => {
          if (!alive || thisRequest !== request) return;
          // Fail closed: an uncertain response must not unlock flows that can
          // conflict with an active driver ride.
          setDriverLive(true);
          setDriverChecking(false);
        });
    };

    syncActiveRide();
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') syncActiveRide();
    });
    return () => {
      alive = false;
      appState.remove();
    };
  }, [status, profileId, setDriverLive, setDriverChecking]);

  // Expo Router can restore its last navigation path directly, bypassing the
  // index route. Reconcile that restored path after the server-side ride check:
  // an active/uncertain driver ride always forces Driver; otherwise restore the
  // last home mode the user explicitly chose once per JS launch.
  useEffect(() => {
    if (status !== 'ready' || !profileId || !navReady || driverChecking) return;
    const inTabs = activeGroup === '(tabs)';

    if (driverLive) {
      if (inTabs && activeScreen !== 'driver') router.replace('/(tabs)/driver');
      return;
    }

    if (restoredHomeTab.current) return;
    restoredHomeTab.current = true;
    if (!inTabs) return; // index/deep-link routing owns non-tab launches

    let alive = true;
    void getLastHomeTabHref(profileId)
      .then((href) => {
        if (alive && href !== `/(tabs)/${activeScreen}`) router.replace(href);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [status, profileId, navReady, driverChecking, driverLive, activeGroup, activeScreen, router]);

  // One phone per account: notice when another phone has taken over.
  // The auth server signals it at once; the 30 s check is for a missed signal.
  const signOutIfReplaced = useSession((s) => s.signOutIfReplaced);
  const authUserId = useSession((s) => s.session?.user.id);
  useEffect(() => {
    if (!profileId || !authUserId) return;
    let busy = false;
    const check = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        if (await signOutIfReplaced()) {
          Alert.alert(
            "You're logged out on this phone",
            'Your account was logged in on another phone. MeAau works on one phone at a time.'
          );
        }
      } catch {
        // checked again shortly
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(check, 30000);
    const signal = supabase
      .channel(`account:${authUserId}`)
      .on('broadcast', { event: 'moved' }, () => void check())
      .subscribe();
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      clearInterval(timer);
      supabase.removeChannel(signal);
      appState.remove();
    };
  }, [profileId, authUserId, signOutIfReplaced]);

  // #4: ask for notification permission as soon as a verified profile exists
  // (i.e. right after first login), not only at a later contextual moment — one
  // phone never got the contextual prompt and so never received pushes.
  // ensureNotificationPermission is a no-op once the choice is made, and
  // registers the token when granted.
  useEffect(() => {
    if (!profileId) return;
    const register = () => {
      void ensureNotificationPermission(profileId).catch(() => {});
    };
    register();
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') register();
    });
    return () => appState.remove();
  }, [profileId]);

  // F7: capture taps (warm) + the launch notification (cold start). Routing is
  // deferred to the effect below, which waits for auth readiness.
  useEffect(() => {
    void getInitialNotificationData()
      .then((data) => {
        if (data) setPendingRoute(data);
      })
      .catch(() => {});
    return addNotificationTapListener((data) => setPendingRoute(data));
  }, []);

  // Flush a pending route once authed AND the navigator has mounted; drop it if
  // the session resolves to a non-ready state (a push only ever targets an
  // authed user). Waiting on navReady prevents a cold-start tap from routing
  // before the Root Layout mounts (a hard crash).
  useEffect(() => {
    if (!pendingRoute) return;
    if (status === 'loading' || !navReady || driverChecking) return; // keep it queued
    if (status === 'ready') routeFromData(pendingRoute, driverLive);
    setPendingRoute(null);
  }, [status, pendingRoute, navReady, driverChecking, driverLive]);

  useAuthGuard();

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardProvider>
      <SafeAreaProvider>
        <AlertHost>
        <BottomSheetModalProvider>
          <QueryClientProvider client={queryClient}>
            <StatusBar style="light" />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.bg },
                // Soft fade + subtle upward slide between screens.
                animation: 'fade_from_bottom',
                animationDuration: motion.base,
              }}
            >
              {/* The place search comes up over the map and goes back down. */}
              <Stack.Screen
                name="modal"
                options={{
                  animation: reducedMotion ? 'fade' : 'slide_from_bottom',
                  animationDuration: motion.slow,
                }}
              />
            </Stack>
          </QueryClientProvider>
        </BottomSheetModalProvider>
        </AlertHost>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
