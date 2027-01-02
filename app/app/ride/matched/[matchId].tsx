import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { Alert } from '../../../components/AppAlert';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { Shield } from 'lucide-react-native';
import { Screen } from '../../../components/Screen';
import { colors, radius } from '../../../theme/tokens';
import { Button } from '../../../components/Button';
import { MatchHero, useMatchMoment } from '../../../components/MatchHero';
import { MapPreview } from '../../../components/MapPreview';
import { RideComplete } from '../../../components/RideComplete';
import { getMatchStatus, cancelMatch, endRide, subscribeMatch, getMatchOfferedPrice, type MatchStatus } from '../../../lib/match';
import { subscribeRequest } from '../../../lib/passenger';
import { decodeRoute, openNavigationTo } from '../../../lib/maps';
import { formatDepart, formatPickup, isUpcoming } from '../../../lib/format';
import { useWhenDue } from '../../../lib/useWhenDue';
import { usePickup } from '../../../lib/usePickup';
import { useSession } from '../../../store/session';
import { ensureNotificationPermission } from '../../../lib/notifications';
import { matchHaptic } from '../../../lib/haptics';

// Shared by both sides of a match so driver + passenger see the exact same
// "we're on the same page" screen: each other's info, the route, a seat
// map, and Message/Cancel. Cancelling disbands only THIS match (other
// passengers matched to the same driver token, if any, are unaffected) and
// gives the driver's seat back (cancel_match RPC).
export default function MatchedRide() {
  const { matchId, fresh } = useLocalSearchParams<{ matchId: string; fresh?: string }>();
  const profileId = useSession((s) => s.profile?.id);
  const [status, setStatus] = useState<MatchStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [endBusy, setEndBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // F7: first time a user reaches a match is the contextual moment to ask for
  // notification permission (not cold on launch). No-op once decided.
  useEffect(() => {
    if (profileId) void ensureNotificationPermission(profileId).catch(() => {});
  }, [profileId]);

  // #7: the ride/matched screen no longer suppresses this match's pushes — only
  // the chat screen does. So a new message buzzes while you're on the ride view.

  // Signature match moment (11-UI-DESIGN.md): the waiting cat becomes the other
  // person, then the ride card slides up. Only when arriving straight from a
  // match (`fresh`); opening the ride later goes straight to it.
  const insets = useSafeAreaInsets();
  const moment = useMatchMoment(fresh === '1', status?.request_status === 'matched');

  const load = useCallback(async () => {
    if (!matchId) return;
    try {
      const next = await getMatchStatus(matchId);
      // A ride that vanishes while on screen was cancelled by an account deletion.
      setStatus((prev) => next ?? (prev ? { ...prev, request_status: 'cancelled' } : null));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true); // only shown when there is no ride on screen yet
    }
  }, [matchId]);

  // #13 — the passenger's offered price is the final agreed fare (shown instead
  // of the driver's token price).
  const [fare, setFare] = useState<number | null>(null);
  useEffect(() => {
    if (!matchId) return;
    let alive = true;
    getMatchOfferedPrice(matchId).then((p) => {
      if (alive) setFare(p);
    });
    return () => {
      alive = false;
    };
  }, [matchId]);

  const pickupTime = usePickup({
    route: status?.route_polyline,
    lat: status?.pickup_lat,
    lng: status?.pickup_lng,
    departAt: status?.depart_at,
    agreedAt: status?.matched_at ?? status?.depart_at,
  });

  useEffect(() => {
    load();
  }, [load]);

  // Booked for later: details, chat and cancel only. It becomes the ride page
  // when it is nearly time to leave.
  const booked = isUpcoming(status?.depart_at);
  useWhenDue([status?.depart_at], load);

  // Realtime: if the OTHER side cancels while we're both looking at this
  // screen, we should leave too instead of sitting on a dead match.
  useEffect(() => {
    if (!status?.ride_request_id) return;
    return subscribeRequest(status.ride_request_id, load);
  }, [status?.ride_request_id, load]);

  // F8: if the OTHER side ends the ride (or our own end_ride's DB write lands),
  // completed_at appears on the matches row -> reload picks it up.
  useEffect(() => {
    if (!matchId) return;
    return subscribeMatch(matchId, load);
  }, [matchId, load]);

  const home = status?.my_role === 'driver' ? '/(tabs)/driver' : '/(tabs)/passenger';
  const goHome = useCallback(() => router.dismissTo(home), [home]);

  // F8: once completed, show "Ride complete" to whoever is watching the ride.
  // Anyone else (in the chat, or opening a ride that was already over) goes
  // straight to their tab. Guarded so it fires exactly once even if both the
  // manual endRide() call and this realtime-driven reload land.
  const navigation = useNavigation();
  const [complete, setComplete] = useState(false);
  const ratedRef = useRef(false);
  const sawRideRef = useRef(false);
  useEffect(() => {
    if (!status || ratedRef.current) return;
    if (!status.completed_at) {
      sawRideRef.current = true;
      return;
    }
    ratedRef.current = true;
    if (sawRideRef.current && navigation.isFocused()) setComplete(true);
    else goHome();
  }, [status, navigation, goHome]);

  // On the other side cancelling (BUG 3), tell this user explicitly instead of a
  // silent redirect, then leave. Guarded so it fires exactly once.
  const leftRef = useRef(false);
  useEffect(() => {
    if (!status || status.completed_at || status.request_status === 'matched' || leftRef.current) return;
    leftRef.current = true;
    const dest = status.my_role === 'driver' ? '/(tabs)/driver' : '/(tabs)/passenger';
    if (status.request_status === 'cancelled') {
      const who = status.my_role === 'driver' ? 'Passenger' : 'Driver';
      Alert.alert('Ride cancelled', `${who} cancelled the ride.`, [
        { text: 'OK', onPress: () => router.dismissTo(dest) },
      ]);
    } else {
      router.dismissTo(dest);
    }
  }, [status]);

  function confirmEnd() {
    const who = status?.other_name || 'the other person';
    Alert.alert('End this ride?', `It ends for you and ${who}. Do this once the trip is over.`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'End ride', onPress: onEndRide },
    ]);
  }

  function confirmCancel() {
    const who = status?.other_name || 'The other person';
    Alert.alert('Cancel this ride?', `${who} will be told you cancelled.`, [
      { text: 'Keep ride', style: 'cancel' },
      { text: 'Cancel ride', style: 'destructive', onPress: onCancel },
    ]);
  }

  // Both can run after the other side already ended or cancelled the ride while
  // the "Are you sure?" popup was open; then there is nothing left to do.
  async function onEndRide() {
    if (!matchId || !status || ratedRef.current || leftRef.current) return;
    setEndBusy(true);
    setError(null);
    try {
      await endRide(matchId);
      matchHaptic();
      ratedRef.current = true; // already shown; skip the realtime-driven duplicate
      setComplete(true);
    } catch {
      setError('Could not end the ride. Try again.');
      setEndBusy(false);
    }
  }

  async function onCancel() {
    if (!matchId || !status || ratedRef.current || leftRef.current) return;
    setBusy(true);
    setError(null);
    // Our own cancel also arrives over Realtime; without this the person who
    // cancelled could be told "Driver cancelled the ride".
    leftRef.current = true;
    try {
      await cancelMatch(matchId);
      router.dismissTo(status.my_role === 'driver' ? '/(tabs)/driver' : '/(tabs)/passenger');
    } catch {
      leftRef.current = false;
      setError('Could not cancel. Try again.');
      setBusy(false);
    }
  }

  if (complete && status) {
    return (
      <RideComplete
        name={status.other_name || (status.other_role === 'driver' ? 'your driver' : 'your passenger')}
        place={status.drop_label ?? status.dest_label}
        fare={fare ?? status.price_per_seat}
        onDone={goHome}
      />
    );
  }

  const hero = (
    <MatchHero
      moment={moment}
      name={status ? status.other_name || (status.other_role === 'driver' ? 'Your driver' : 'Your passenger') : ''}
      photo={status?.other_photo}
      role={status?.other_role ?? ''}
    />
  );

  if (status === undefined && !loadFailed) {
    // Fresh match, details still loading: hold on "You matched", never an empty
    // card. Same tree as the full screen below, so nothing remounts.
    if (moment.playing) {
      return (
        <Screen edges={['top']}>
          <ScrollView contentContainerClassName="grow pt-7" scrollEnabled={false}>
            {hero}
            {null}
          </ScrollView>
        </Screen>
      );
    }
    return (
      <Screen className="items-center justify-center" edges={['top']}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  if (!status) {
    return (
      <Screen className="items-center justify-center px-6" edges={['top']}>
        <Text className="text-muted text-sm text-center">Couldn't load this ride.</Text>
        <Button label="Try again" className="mt-4" onPress={load} />
        <Button
          label="Back"
          variant="secondary"
          className="mt-4"
          onPress={() => router.dismissTo('/(tabs)/passenger')}
        />
      </Screen>
    );
  }

  if (status.request_status !== 'matched') {
    // Already cancelled/expired -- the effect above is redirecting us away.
    return (
      <Screen className="items-center justify-center" edges={['top']}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  const path = status.route_polyline ? decodeRoute(status.route_polyline) : [];
  const pickup =
    status.pickup_lat != null && status.pickup_lng != null
      ? { latitude: status.pickup_lat, longitude: status.pickup_lng }
      : path[0];
  const drop =
    status.drop_lat != null && status.drop_lng != null
      ? { latitude: status.drop_lat, longitude: status.drop_lng }
      : path[path.length - 1];
  const region =
    pickup && drop
      ? {
          latitude: (pickup.latitude + drop.latitude) / 2,
          longitude: (pickup.longitude + drop.longitude) / 2,
          latitudeDelta: Math.abs(pickup.latitude - drop.latitude) * 1.6 + 0.02,
          longitudeDelta: Math.abs(pickup.longitude - drop.longitude) * 1.6 + 0.02,
        }
      : undefined;

  return (
    <Screen edges={['top']}>
      <ScrollView contentContainerClassName="grow pt-7" scrollEnabled={!moment.playing}>
        {hero}
        <Animated.View
          style={[styles.sheet, { paddingBottom: SHEET_BLEED + insets.bottom + 16 }, moment.cardStyle]}
          className="grow mt-5 px-6 pt-5 gap-4"
        >
          {booked ? (
            <View className="items-center gap-1">
              <Text className="text-success text-base font-semibold">Ride booked</Text>
              <Text className="text-muted text-sm text-center">
                Nothing to do until then. This turns into your ride page 45 minutes before{' '}
                {status.my_role === 'driver' ? 'you leave' : 'the driver leaves'}.
              </Text>
            </View>
          ) : null}
          {pickupTime ? (
            <Text className="text-accent text-base font-semibold text-center">
              {formatPickup(pickupTime, status.my_role === 'driver')}
            </Text>
          ) : null}

          {/* The map waits for the card to land: starting a native map mid-slide
              is what drops frames on Android. The box holds its place. */}
          {region ? (
            <View className="bg-surface2 rounded-2xl overflow-hidden" style={{ height: 160 }}>
              {moment.playing ? null : (
                <MapPreview
                  region={region}
                  path={path}
                  markers={[pickup, drop].filter(Boolean) as { latitude: number; longitude: number }[]}
                  height={160}
                />
              )}
            </View>
          ) : null}

          {/* Plain fill, not Card: its live blur would redraw on every frame of
              the slide. */}
          <View className="bg-surface2 rounded-2xl p-4 gap-1">
            <Text className="text-text text-sm" numberOfLines={1}>
              {status.pickup_label ?? status.origin_label}
            </Text>
            <Text className="text-muted text-xs">to</Text>
            <Text className="text-text text-sm" numberOfLines={1}>
              {status.drop_label ?? status.dest_label}
            </Text>
            <View className="flex-row justify-between mt-2">
              <Text className="text-muted text-xs">
                {status.depart_at
                  ? `${status.my_role === 'driver' ? 'You leave' : 'Driver leaves'}: ${formatDepart(status.depart_at)}`
                  : ''}
              </Text>
              <Text className="text-text text-sm font-semibold tabular-nums">₹{fare ?? status.price_per_seat}</Text>
            </View>
          </View>

          {error ? <Text className="text-danger text-sm text-center">{error}</Text> : null}

          {/* Driver one-tap navigation to the passenger's pickup (Phase A). */}
          {!booked && status.my_role === 'driver' && status.pickup_lat != null && status.pickup_lng != null ? (
            <Button
              label="Navigate to pickup"
              onPress={() => openNavigationTo(status.pickup_lat!, status.pickup_lng!)}
            />
          ) : null}

          {booked ? (
            <Button
              label="Done"
              onPress={() => router.dismissTo(status.my_role === 'driver' ? '/(tabs)/driver' : '/(tabs)/passenger')}
            />
          ) : null}
          <Button
            label="Message"
            variant={booked ? 'secondary' : 'primary'}
            onPress={() => router.push(`/match/${matchId}`)}
          />
          {/* F8: either participant can mark the ride done. Manual only for now
              (ponytail: no auto-complete timeout yet). */}
          <View className="flex-row gap-3">
            {booked ? null : (
              <View className="flex-1">
                <Button label="End ride" variant="secondary" loading={endBusy} onPress={confirmEnd} />
              </View>
            )}
            <View className="flex-1">
              <Button label="Cancel ride" variant="secondary" loading={busy} onPress={confirmCancel} />
            </View>
          </View>
        </Animated.View>
      </ScrollView>
      {moment.playing || booked ? null : (
        <Pressable
          onPress={() => router.push(`/ride/safety/${matchId}`)}
          accessibilityRole="button"
          hitSlop={8}
          style={{ top: insets.top + 8 }}
          className="absolute right-4 flex-row items-center gap-1.5 rounded-full bg-surface2 border border-glassBorder px-3 py-2 active:opacity-60"
        >
          <Shield color={colors.danger} size={16} />
          <Text className="text-text text-sm font-medium">Safety</Text>
        </Pressable>
      )}
    </Screen>
  );
}

// Extra card below the screen edge, so the spring's overshoot never shows a gap.
const SHEET_BLEED = 80;

const styles = StyleSheet.create({
  sheet: {
    marginBottom: -SHEET_BLEED,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassBorder,
  },
});
