import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View, Text, Pressable } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { router } from 'expo-router';
import { colors, motion } from '../theme/tokens';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { Card } from './Card';
import { Collapse } from './Collapse';
import { Button } from './Button';
import { Avatar } from './Avatar';
import {
  getIncoming,
  getIncomingDetail,
  subscribeDriverTargets,
  acceptRequest,
  declineTarget,
  type Incoming,
  type IncomingDetail,
} from '../lib/requests';
import { formatDepart } from '../lib/format';
import { usePickup } from '../lib/usePickup';
import { matchHaptic, selectionHaptic } from '../lib/haptics';

// Live list of pending ride requests aimed at this driver's token. Accept is
// atomic (race winner); losing requests vanish via realtime (target dismissed).
export function IncomingRequests({
  driverId,
  onMatched,
  onWaiting,
  children,
}: {
  driverId: string;
  onMatched: () => void;
  onWaiting?: (waiting: boolean) => void; // the first request showed up, or the last one is gone
  children?: ReactNode; // shown below the requests, only while there are some
}) {
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);

  // On failure keep whatever is already listed: a dropped connection must not
  // make a waiting passenger silently vanish from the driver's screen.
  const load = useCallback(async () => {
    try {
      setIncoming(await getIncoming(driverId));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [driverId]);

  useEffect(() => {
    load();
    return subscribeDriverTargets(driverId, load);
  }, [driverId, load]);

  const waiting = incoming.length > 0;
  useEffect(() => {
    onWaiting?.(waiting);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  async function accept(i: Incoming) {
    setBusy(i.target_id);
    setNote(null);
    try {
      const matchId = await acceptRequest({ requestId: i.request_id, tokenId: i.token_id, driverId });
      matchHaptic();
      onMatched();
      router.push(`/ride/matched/${matchId}`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not accept. Try again.');
    } finally {
      setBusy(null);
      load();
    }
  }

  async function decline(i: Incoming) {
    setBusy(i.target_id);
    setNote(null);
    try {
      await declineTarget(i.target_id);
    } catch {
      setNote("Couldn't decline that request. Try again.");
    } finally {
      setBusy(null);
      load();
    }
  }

  if (incoming.length === 0 && !note && !loadFailed) return null;

  return (
    <View className="gap-3">
      <Text className="text-text text-base font-semibold">Incoming requests</Text>
      {note ? <Text className="text-danger text-sm">{note}</Text> : null}
      {loadFailed ? (
        <Pressable onPress={load} accessibilityRole="button" className="py-2 active:opacity-60">
          <Text className="text-danger text-sm">Couldn't refresh requests. Tap to try again.</Text>
        </Pressable>
      ) : null}
      {incoming.map((i) => (
        <Animated.View
          key={i.target_id}
          entering={FadeInDown.duration(motion.slow)}
          exiting={FadeOut.duration(motion.fast)}
          layout={LinearTransition.duration(motion.base)}
        >
          <RequestCard
            request={i}
            busy={busy === i.target_id}
            onAccept={() => accept(i)}
            onDecline={() => decline(i)}
          />
        </Animated.View>
      ))}
      {waiting ? children : null}
    </View>
  );
}

// Who, how much, when and where at a glance. Tapping opens the full addresses
// and the answer buttons.
function RequestCard({
  request: r,
  busy,
  onAccept,
  onDecline,
}: {
  request: Incoming;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<IncomingDetail | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    getIncomingDetail(r.request_id)
      .then(setDetail)
      .catch(() => setFailed(true));
  }, [r.request_id]);
  useEffect(load, [load]);

  const pickup = usePickup({
    route: detail?.route_polyline,
    lat: detail?.pickup_lat,
    lng: detail?.pickup_lng,
    departAt: detail?.depart_at,
  });

  return (
    <Card>
      <Pressable
        onPress={() => {
          selectionHaptic();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="active:opacity-80"
      >
        <View className="gap-4">
          <View className="flex-row items-center gap-3">
            <Avatar name={r.passenger_name || 'Passenger'} uri={r.passenger_photo} size={44} />
            <View className="flex-1">
              <Text className="text-text text-base font-semibold" numberOfLines={1}>
                {r.passenger_name || 'Passenger'}
              </Text>
              <Text className="text-muted text-xs">wants to join your ride</Text>
            </View>
            <Text className="text-text text-lg font-bold tabular-nums">₹{r.offered_price}</Text>
          </View>

          <View className="gap-1">
            <Text className="text-muted text-xs">Pick them up</Text>
            <Text className={`text-lg font-bold ${pickup ? 'text-accent' : 'text-muted'}`}>
              {pickup ? formatDepart(pickup.at, '~') : failed ? 'Time not loaded' : 'Working out the time…'}
            </Text>
            <Text className="text-text text-sm" numberOfLines={open ? undefined : 1}>
              {r.pickup_label}
            </Text>
          </View>
        </View>

        <Collapse open={!open}>
          <View className="flex-row items-center justify-center gap-1 pt-4">
            <Text className="text-muted text-sm">See details and answer</Text>
            <ChevronDown color={colors.muted} size={16} />
          </View>
        </Collapse>
      </Pressable>

      <Collapse open={open}>
        <View className="gap-4 pt-4">
          <View className="gap-1">
            <Text className="text-muted text-xs">Drop them at</Text>
            <Text className="text-text text-sm">{r.drop_label}</Text>
          </View>

          {detail && pickup ? (
            <View className="flex-row justify-between gap-3">
              <View className="flex-1 gap-1">
                <Text className="text-muted text-xs">You leave</Text>
                <Text className="text-text text-sm font-medium">{formatDepart(detail.depart_at)}</Text>
              </View>
              <View className="flex-1 gap-1">
                <Text className="text-muted text-xs">Drive to pickup</Text>
                <Text className="text-text text-sm font-medium">
                  {pickup.meters < 100 ? 'Where you start' : `${(pickup.meters / 1000).toFixed(1)} km`}
                </Text>
              </View>
            </View>
          ) : null}

          {failed ? (
            <Pressable onPress={load} accessibilityRole="button" className="py-2 active:opacity-60">
              <Text className="text-danger text-sm">Couldn't load the time. Tap to try again.</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => router.push(`/ride/request/${r.request_id}`)}
              accessibilityRole="button"
              className="py-1 active:opacity-60"
            >
              <Text className="text-accent text-sm font-medium">See the route on the map</Text>
            </Pressable>
          )}

          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button label="Decline" variant="secondary" onPress={onDecline} disabled={busy} />
            </View>
            <View className="flex-1">
              <Button label="Accept" loading={busy} onPress={onAccept} />
            </View>
          </View>

          <Pressable
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            className="flex-row items-center justify-center gap-1 active:opacity-60"
          >
            <Text className="text-muted text-sm">Hide details</Text>
            <ChevronUp color={colors.muted} size={16} />
          </Pressable>
        </View>
      </Collapse>
    </Card>
  );
}
