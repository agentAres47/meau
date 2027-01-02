import { useCallback, useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Alert } from '../../components/AppAlert';
import { router, useFocusEffect } from 'expo-router';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BottomSheet, { BottomSheetScrollView, BottomSheetModal } from '@gorhom/bottom-sheet';
import type MapView from 'react-native-maps';
import { Car, Clock, CalendarClock, WifiOff } from 'lucide-react-native';
import { colors, radius, spacing } from '../../theme/tokens';
import { DarkGlass } from '../../components/DarkGlass';
import { HomeMap } from '../../components/HomeMap';
import { Avatar } from '../../components/Avatar';
import { EmptyState } from '../../components/EmptyState';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Badge } from '../../components/Badge';
import { Chip } from '../../components/Chip';
import { Skeleton } from '../../components/Skeleton';
import { FloatingSearchCard } from '../../components/FloatingSearchCard';
import { SeatsConfirmSheet } from '../../components/SeatsConfirmSheet';
import { TimePickerSheet } from '../../components/TimePickerSheet';
import { IncomingRequests } from '../../components/IncomingRequests';
import { MatchedPassengers } from '../../components/MatchedPassengers';
import { DOCK_MARGIN, DOCK_HEIGHT } from '../../components/TabBar';
import { useSession } from '../../store/session';
import { useDriverRideDraft } from '../../store/driverRideDraft';
import { useDriverLive } from '../../store/driverLive';
import { getDriverStatus, type DriverStatus } from '../../lib/driver';
import { getMyRides, locksDriver, cancelRideToken, createRideToken, getMyVehicle, type RideToken, type Vehicle } from '../../lib/rides';
import { getMatchedPassengers, subscribeMatchedRequests, type MatchedPassenger } from '../../lib/requests';
import { decodeRoute, currentPlace, getRoute, suggestedPrice, type Place, type Route } from '../../lib/maps';
import { formatDepart, ridesClash } from '../../lib/format';
import { useWhenDue } from '../../lib/useWhenDue';
import { UpcomingRideCard, UpcomingRides } from '../../components/UpcomingRideCard';

// Map-first driver home (PRODUCT_MEMORY "Driver Mode": the map remains, the
// sheet transforms — this tab should feel like the same stitched surface as
// Passenger, not a separate screen). Own HomeMap instance (not a single map
// instance shared across tabs — that's a bigger navigation-shell change,
// tracked separately); ride-status data-loading logic below is unchanged.
//
// Posting a ride is now inline here (pickup/drop on the map + a seats-only
// confirm), replacing the old separate /ride/post form screen — mirrors
// Passenger's exact search flow structurally: FloatingSearchCard for
// pickup/drop, a "When" row + one CTA in the persistent sheet, a confirm
// drawer for the one remaining choice (seats, not price — price is
// auto-suggested from distance, same as before, just not editable here).
const DEFAULT_REGION = { latitude: 19.076, longitude: 72.8777, latitudeDelta: 0.15, longitudeDelta: 0.15 };
const SHEET_LOW = 220;
const SHEET_HIGH = 560;
const PILL = 28; // extra room for the upcoming-rides pill

function regionFor(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  return {
    latitude: (a.latitude + b.latitude) / 2,
    longitude: (a.longitude + b.longitude) / 2,
    latitudeDelta: Math.abs(a.latitude - b.latitude) * 1.6 + 0.02,
    longitudeDelta: Math.abs(a.longitude - b.longitude) * 1.6 + 0.02,
  };
}

export default function Driver() {
  const profile = useSession((s) => s.profile);
  const refreshProfile = useSession((s) => s.refreshProfile);
  const [status, setStatus] = useState<DriverStatus | null>(null);
  const [token, setToken] = useState<RideToken | null>(null);
  const [matched, setMatched] = useState<MatchedPassenger[]>([]);
  const [upcoming, setUpcoming] = useState<{ ride: RideToken; passengers: MatchedPassenger[] }[]>([]);
  const [busy, setBusy] = useState<string | null>(null); // the ride being cancelled
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // `quiet`: a background re-read (Realtime, app foregrounded) that fails must
  // not replace a working screen with an error.
  const refresh = useCallback(async (quiet = false) => {
    const p = useSession.getState().profile;
    if (!p) return;
    if (!quiet) setLoadError(null);
    try {
      const [d, { active: t, upcoming: next }] = await Promise.all([
        getDriverStatus(p.id),
        p.is_driver_verified ? getMyRides(p.id) : Promise.resolve({ active: null, upcoming: [] }),
      ]);
      const [mine, later] = await Promise.all([
        t ? getMatchedPassengers(t.id) : [],
        Promise.all(next.map(async (ride) => ({ ride, passengers: await getMatchedPassengers(ride.id) }))),
      ]);
      setStatus(d.status);
      setToken(t);
      setMatched(mine);
      setUpcoming(later);
      setLoadError(null);
    } catch {
      if (!quiet) setLoadError("We couldn't verify your active ride. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void refreshProfile()
        .catch(() => {})
        .then(() => {
          if (alive) return refresh();
        });
      return () => {
        alive = false;
      };
    }, [refreshProfile, refresh])
  );

  // Realtime: a passenger cancelling a matched ride flips their ride_requests
  // row to 'cancelled' -> re-run refresh so the stale card drops without a
  // manual refocus (BUG 3).
  useEffect(() => {
    if (!profile?.id) return;
    return subscribeMatchedRequests(profile.id, () => refresh(true));
  }, [profile?.id, refresh]);

  // A booking turns into the live ride when it is nearly time to leave.
  useWhenDue(upcoming.map((u) => u.ride.depart_at), () => refresh(true));

  function onCancel(ride: RideToken, n: number) {
    const message = n
      ? `${n} matched passenger${n > 1 ? 's' : ''} will be told it's cancelled.`
      : 'Passengers will no longer be able to find it.';
    Alert.alert('Cancel this ride?', message, [
      { text: 'Keep ride', style: 'cancel' },
      { text: 'Cancel ride', style: 'destructive', onPress: () => cancelRide(ride) },
    ]);
  }

  async function cancelRide(ride: RideToken) {
    if (!profile) return;
    setBusy(ride.id);
    setCancelError(null);
    try {
      await cancelRideToken(ride.id, profile.id);
      if (ride.id === token?.id) {
        setToken(null);
        setMatched([]);
      }
      setUpcoming((list) => list.filter((u) => u.ride.id !== ride.id));
    } catch (e) {
      // A failed cancel used to escape as an unhandled rejection: the spinner
      // stopped, the live card stayed exactly as it was, and nothing told the
      // driver their ride is still published. Say so, and re-read from the
      // server rather than trusting local state after a write we know failed.
      setCancelError(e instanceof Error ? e.message : 'Could not cancel the ride. Try again.');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  // Lock the other tabs while a ride is live (store/driverLive) so the driver
  // can't switch to Passenger and request their own ride.
  const setLive = useDriverLive((s) => s.setLive);
  useEffect(() => {
    if (loading || loadError) return;
    setLive(locksDriver(token));
  }, [token, loading, loadError, setLive]);

  // Live ride -> open the sheet expanded so the whole live card (incoming
  // requests, matched passengers, and the Cancel ride button) is reachable; at
  // the collapsed snap the Cancel button sat below the fold, hidden behind the
  // dock with nothing signalling the sheet could be dragged up.
  const sheetRef = useRef<ElementRef<typeof BottomSheet>>(null);
  useEffect(() => {
    sheetRef.current?.snapToIndex(token ? 1 : 0);
  }, [token]);

  // Bookings for later wait under the posting form as a pill (UpcomingRides), so
  // they never push the map or the form out of view.
  const hasUpcoming = upcoming.length > 0;
  const sheetPosition = useSharedValue(0);
  const [raised, setRaised] = useState(false);

  // --- Map-first presentation ---
  const mapRef = useRef<MapView>(null);
  const insets = useSafeAreaInsets();
  const [headerHeight, setHeaderHeight] = useState(0);
  const [currentLocation, setCurrentLocation] = useState<Place | null>(null);
  // The Driver tab mounts lazily (first tab switch), so its native map is often
  // still initializing when currentLocation/origin resolve — a camera move then
  // is dropped, stranding the view at DEFAULT_REGION. Gate the camera effect on
  // this and it re-runs the move the moment the map is ready. It counts, because
  // Android rebuilds the map after another screen covered it (see HomeMap).
  const [mapReady, setMapReady] = useState(0);

  useEffect(() => {
    currentPlace().then(setCurrentLocation);
  }, []);

  // --- Posting flow (only relevant once verified & no live token) ---
  const { origin, dest, reset: resetDraft } = useDriverRideDraft();
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [seats, setSeats] = useState(3);
  const [price, setPrice] = useState(60);
  const [now, setNow] = useState(true);
  const [when, setWhen] = useState(() => new Date(Date.now() + 10 * 60_000));
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [startBusy, setStartBusy] = useState(false);
  const seatSheetRef = useRef<ElementRef<typeof BottomSheetModal>>(null);
  const whenSheetRef = useRef<ElementRef<typeof BottomSheetModal>>(null);

  // Fresh start each time the driver has no live ride to post one — mirrors
  // passenger.tsx's mount-only reset (not on every focus, so returning from
  // the location-picker modal doesn't wipe what was just picked).
  useEffect(() => {
    resetDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (profile?.is_driver_verified) {
      getMyVehicle(profile.id)
        .then((v) => {
          setVehicle(v);
          if (v) setSeats(Math.min(v.seats, 6));
        })
        .catch(() => {}); // openSeatsConfirm looks it up again
    }
  }, [profile?.id, profile?.is_driver_verified]);

  // Auto-fill origin with current location once, same idiom as Passenger's
  // auto-pickup (only while there's no live token and nothing picked yet).
  useEffect(() => {
    if (!token && !origin && currentLocation) {
      useDriverRideDraft.getState().setPlace('origin', currentLocation);
    }
  }, [token, origin, currentLocation]);

  useEffect(() => {
    let current = true;
    // Never allow the previous endpoints' route to be submitted while the new
    // route is still resolving.
    setFormError(null); // "Set your drop" is stale once a place changes
    setRoute(null);
    if (!origin || !dest) {
      return () => {
        current = false;
      };
    }
    getRoute(origin, dest).then((r) => {
      if (!current) return;
      setRoute(r);
      setPrice(suggestedPrice(r.distanceKm));
    });
    return () => {
      current = false;
    };
  }, [origin, dest]);

  const path = useMemo(() => (token ? decodeRoute(token.route_polyline) : undefined), [token?.route_polyline]);
  const routeA = path?.[0];
  const routeB = path && path.length > 0 ? path[path.length - 1] : undefined;

  // Camera follows: a live token's route > the in-progress pickup/drop draft >
  // just-picked origin > current location. Mirrors passenger.tsx's structure.
  useEffect(() => {
    if (!mapReady) return; // wait for the native map, or the move is dropped
    if (token && routeA && routeB) {
      mapRef.current?.animateToRegion(regionFor(routeA, routeB), 700);
    } else if (origin && dest) {
      mapRef.current?.animateToRegion(regionFor(origin, dest), 700);
    } else if (origin) {
      mapRef.current?.animateToRegion(
        { latitude: origin.latitude, longitude: origin.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 },
        600
      );
    } else if (currentLocation) {
      mapRef.current?.animateToRegion(
        { latitude: currentLocation.latitude, longitude: currentLocation.longitude, latitudeDelta: 0.05, longitudeDelta: 0.05 },
        600
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, token?.id, origin, dest, currentLocation?.label]);

  function pickWhen() {
    whenSheetRef.current?.present();
  }

  async function openSeatsConfirm() {
    setFormError(null);
    if (!origin) return setFormError('Set your pickup.');
    if (!dest) return setFormError('Set your drop.');
    const time = now ? new Date() : when;
    const clash = upcoming.find((u) => ridesClash(u.ride.depart_at, time));
    if (clash) return setFormError(`You already have a ride at ${formatDepart(clash.ride.depart_at)}.`);
    if (!vehicle) {
      try {
        const v = await getMyVehicle(profile!.id);
        if (!v) return setFormError('Add a vehicle in your profile first.');
        setVehicle(v);
        setSeats(Math.min(v.seats, 6));
      } catch (e) {
        return setFormError(e instanceof Error ? e.message : 'Could not load your vehicle. Try again.');
      }
    }
    if (!route) return setFormError('Still getting the route — try again in a moment.');
    setConfirmError(null);
    seatSheetRef.current?.present();
  }

  async function confirmStartRide() {
    setConfirmError(null);
    setStartBusy(true);
    try {
      const departAt = now ? new Date() : when;
      // Only a *scheduled* time must be in the future. For "now", departAt is
      // captured a few ms before this check, so guarding it would always fail.
      if (!now && departAt.getTime() <= Date.now()) throw new Error('Pick a departure time in the future.');
      await createRideToken({
        driverId: profile!.id,
        vehicleId: vehicle!.id,
        origin: origin!,
        dest: dest!,
        routePolyline: route!.encoded,
        departAt,
        seats,
        pricePerSeat: price,
      });
      resetDraft();
      seatSheetRef.current?.dismiss();
      await refresh();
    } catch (e) {
      setConfirmError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setStartBusy(false);
    }
  }

  const dockFootprint = insets.bottom + DOCK_MARGIN + DOCK_HEIGHT + spacing.md;
  const topOffset = insets.top + spacing.md;

  const posting = !!profile?.is_driver_verified && !loading && !loadError && !token;
  const sheetLow = posting && hasUpcoming ? SHEET_LOW + PILL : SHEET_LOW;

  // Stable object/array identities — recreating either every render makes
  // react-native-maps re-apply them via the native bridge on every re-render
  // (subscriptions, focus effects fire often), a real jank source.
  const mapPadding = useMemo(
    () => ({
      top: topOffset + headerHeight + spacing.md,
      bottom: dockFootprint + sheetLow,
      left: 0,
      right: 0,
    }),
    [topOffset, headerHeight, dockFootprint, sheetLow]
  );

  // While posting, the open sheet stops below the pickup/drop card: the form is
  // useless with those two covered. The rest of it scrolls.
  const [sheetSpace, setSheetSpace] = useState(0);
  const roomBelowCard = sheetSpace - topOffset - headerHeight - spacing.md;
  const sheetHigh =
    posting && sheetSpace && headerHeight
      ? Math.round(Math.min(SHEET_HIGH, Math.max(sheetLow + 40, roomBelowCard)))
      : SHEET_HIGH;
  const snapPoints = useMemo(() => [sheetLow, sheetHigh], [sheetLow, sheetHigh]);
  // Memoized on route.encoded (not on every render) — same reason as `path`
  // above: decodeRoute allocates a new array each call.
  const draftPath = useMemo(() => (route ? decodeRoute(route.encoded) : undefined), [route?.encoded]);
  const mapPickup = token && routeA ? routeA : posting && origin ? origin : null;
  const mapDrop = token && routeB ? routeB : posting && dest ? dest : null;
  const mapPath = token ? path : posting ? draftPath : undefined;

  const upcomingCards = hasUpcoming ? (
    <View className="gap-3">
      {upcoming.map((u) => (
        <UpcomingRideCard
          key={u.ride.id}
          ride={u.ride}
          passengers={u.passengers}
          busy={busy === u.ride.id}
          onCancel={() => onCancel(u.ride, u.passengers.length)}
        />
      ))}
      {cancelError && !token ? <Text className="text-danger text-sm">{cancelError}</Text> : null}
    </View>
  ) : null;

  return (
    <View style={{ flex: 1 }}>
      <HomeMap
        ref={mapRef}
        initialRegion={DEFAULT_REGION}
        // Matches passenger.tsx's exact gate (!pickup && currentLocation) — an
        // earlier extra `!posting` condition here could go false (loading
        // resolves) BEFORE `origin` auto-filled (geolocation resolves at its
        // own pace), leaving a window with neither marker shown and a visibly
        // different transition than Passenger's. `!origin` alone is the
        // correct, equivalent condition; `!token` is still needed since Driver
        // (unlike Passenger) renders the live-ride state in this same component
        // rather than an early return.
        currentLocation={!token && !origin && currentLocation ? { latitude: currentLocation.latitude, longitude: currentLocation.longitude } : null}
        pickup={mapPickup}
        drop={mapDrop}
        path={mapPath}
        mapPadding={mapPadding}
        recenterBottomOffset={dockFootprint + sheetLow + spacing.md}
        onReady={() => setMapReady((n) => n + 1)}
      />

      {/* Floating header — pickup/drop picker while posting (the literal same
          component Passenger uses, just relabeled), otherwise a simple
          title+avatar row. Solid dark glass either way, matching the tab bar. */}
      <View
        style={{ position: 'absolute', top: topOffset, left: 0, right: 0 }}
        className="px-6"
        onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
      >
        {posting ? (
          <FloatingSearchCard
            title="Post a ride"
            pickupLabel={origin?.label}
            dropLabel={dest?.label}
            onPressPickup={() => router.push('/modal/location-picker?field=origin&role=driver')}
            onPressDrop={() => router.push('/modal/location-picker?field=dest&role=driver')}
          />
        ) : (
          <DarkGlass className="flex-row items-center justify-between px-4 py-3" radius={24}>
            <View>
              <Text className="text-muted text-xs">Driver</Text>
              <Text className="text-text text-lg font-bold">
                {token ? 'Live' : status === 'pending' ? 'Under review' : 'Driver'}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/profile')}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              className="active:opacity-70"
            >
              <Avatar name={profile?.full_name ?? 'MeAau'} uri={profile?.photo_url} size={40} />
            </Pressable>
          </DarkGlass>
        )}
      </View>

      {/* Persistent sheet — same non-modal BottomSheet + dock-clearance pattern
          as passenger.tsx. Content transforms per state; the map never remounts. */}
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: dockFootprint }}
        onLayout={(e) => setSheetSpace(e.nativeEvent.layout.height)}
      >
        <BottomSheet
          ref={sheetRef}
          snapPoints={snapPoints}
          index={0}
          animatedIndex={sheetPosition}
          onAnimate={(_, to) => setRaised(to === 1)}
          enableDynamicSizing={false}
          enablePanDownToClose={false}
          backgroundStyle={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: radius.xxl,
            borderTopRightRadius: radius.xxl,
          }}
          handleIndicatorStyle={{ backgroundColor: colors.glassBorder }}
        >
          <BottomSheetScrollView contentContainerClassName="px-6 pt-2 pb-8 gap-4">
            {loading ? (
              <TokenCardSkeleton />
            ) : loadError && !token ? (
              <EmptyState
                icon={WifiOff}
                title="Couldn't check your ride"
                description={loadError}
                actionLabel="Try again"
                onAction={() => refresh()}
              />
            ) : !profile?.is_driver_verified ? (
              status === 'pending' ? (
                <EmptyState
                  icon={Clock}
                  title="Licence under review"
                  description="We'll unlock the Driver tab once you're approved — usually within a few hours."
                />
              ) : (
                <EmptyState
                  icon={Car}
                  title="Verify your licence to offer rides"
                  description="Drivers are licence-checked so every ride stays safe."
                  actionLabel="Become a driver"
                  onAction={() => router.push('/profile/become-driver')}
                />
              )
            ) : token ? (
              <>
                <IncomingRequests driverId={profile.id} onMatched={refresh} />
                <MatchedPassengers passengers={matched} />
                <ActiveTokenCard
                  token={token}
                  onCancel={() => onCancel(token, matched.length)}
                  busy={busy === token.id}
                  error={cancelError}
                />
                {upcomingCards ? (
                  <View className="gap-3">
                    <Text className="text-text text-base font-semibold">Your upcoming rides</Text>
                    {upcomingCards}
                  </View>
                ) : null}
              </>
            ) : (
              <View className="gap-4">
                {/* Requests for a daily routine arrive with no ride on screen. */}
                <IncomingRequests
                  driverId={profile.id}
                  onMatched={refresh}
                  onWaiting={(waiting) => sheetRef.current?.snapToIndex(waiting ? 1 : 0)}
                >
                  <Text className="text-text text-base font-semibold mt-3">Or post a new ride</Text>
                </IncomingRequests>
                <View className="gap-2">
                  <Text className="text-sm text-muted">When</Text>
                  <View className="flex-row items-center gap-2">
                    <Chip label="Now" selected={now} onPress={() => setNow(true)} />
                    <Pressable onPress={pickWhen} accessibilityRole="button" className="flex-1">
                      <View
                        className={`flex-row items-center gap-2 rounded-full px-4 py-2 border ${
                          !now ? 'bg-accent border-accent' : 'bg-surface2 border-surface2'
                        }`}
                      >
                        <Clock color={now ? colors.text : colors.bg} size={16} />
                        <Text className={`text-sm font-medium ${now ? 'text-text' : 'text-bg'}`}>
                          {now ? 'Pick a time' : formatDepart(when)}
                        </Text>
                      </View>
                    </Pressable>
                  </View>
                </View>

                {formError ? <Text className="text-danger text-sm">{formError}</Text> : null}

                <Button label="Start ride" onPress={openSeatsConfirm} />

                {upcomingCards ? (
                  <UpcomingRides
                    rides={upcoming}
                    progress={sheetPosition}
                    raised={raised}
                    onToggle={() => sheetRef.current?.snapToIndex(raised ? 0 : 1)}
                  >
                    {upcomingCards}
                  </UpcomingRides>
                ) : null}

                {/* F4 — for the trip they make every day, so they stop posting
                    it by hand every morning. */}
                <Pressable
                  onPress={() => router.push('/ride/routines')}
                  accessibilityRole="button"
                  className="flex-row items-center justify-center gap-2 py-2 active:opacity-60"
                >
                  <CalendarClock color={colors.muted} size={16} />
                  <Text className="text-muted text-sm">Set up a daily routine</Text>
                </Pressable>
              </View>
            )}
          </BottomSheetScrollView>
        </BottomSheet>
      </View>

      <SeatsConfirmSheet
        ref={seatSheetRef}
        seats={seats}
        onSeatsChange={setSeats}
        maxSeats={vehicle ? Math.min(vehicle.seats, 6) : 6}
        onConfirm={confirmStartRide}
        loading={startBusy}
        error={confirmError}
      />

      <TimePickerSheet
        ref={whenSheetRef}
        onConfirm={(d) => {
          setWhen(d);
          setNow(false);
          whenSheetRef.current?.dismiss();
        }}
      />
    </View>
  );
}

function ActiveTokenCard({
  token,
  onCancel,
  busy,
  error,
}: {
  token: RideToken;
  onCancel: () => void;
  busy: boolean;
  error: string | null;
}) {
  // No embedded MapPreview here — the background map already shows this exact
  // route, so a second small map would be a redundant "map inside a map."
  return (
    <Card className="gap-4">
      <View className="flex-row items-center justify-between">
        <Badge label="● LIVE" tone="success" />
        <Text className="text-text text-base font-bold tabular-nums">₹{token.price_per_seat}/seat</Text>
      </View>

      <View className="gap-1">
        <Text className="text-text text-base" numberOfLines={1}>
          {token.origin_label}
        </Text>
        <Text className="text-muted text-xs">to</Text>
        <Text className="text-text text-base" numberOfLines={1}>
          {token.dest_label}
        </Text>
      </View>

      <View className="flex-row justify-between">
        <Info label="Departs" value={formatDepart(token.depart_at)} />
        <Info label="Seats left" value={`${token.seats_left}/${token.seats_total}`} />
      </View>

      {error ? <Text className="text-danger text-sm">{error}</Text> : null}

      <Button label="Cancel ride" variant="secondary" loading={busy} onPress={onCancel} />
    </Card>
  );
}

function TokenCardSkeleton() {
  return (
    <Card className="gap-4">
      <View className="flex-row items-center justify-between">
        <Skeleton width={70} height={20} radius={10} />
        <Skeleton width={64} height={20} radius={6} />
      </View>
      <View className="gap-2">
        <Skeleton width="80%" height={16} />
        <Skeleton width="30%" height={12} />
        <Skeleton width="60%" height={16} />
      </View>
      <View className="flex-row justify-between">
        <Skeleton width={80} height={32} />
        <Skeleton width={80} height={32} />
      </View>
      <Skeleton height={48} radius={12} />
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View>
      <Text className="text-muted text-xs">{label}</Text>
      <Text className="text-text text-sm font-medium tabular-nums">{value}</Text>
    </View>
  );
}
