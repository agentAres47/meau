import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { router } from 'expo-router';
import { colors } from '../theme/tokens';
import { ArrowRight } from 'lucide-react-native';
import { Card } from './Card';
import { Button } from './Button';
import { Avatar } from './Avatar';
import {
  getIncoming,
  subscribeDriverTargets,
  acceptRequest,
  declineTarget,
  type Incoming,
} from '../lib/requests';
import { matchHaptic } from '../lib/haptics';

// Live list of pending ride requests aimed at this driver's token. Accept is
// atomic (race winner); losing requests vanish via realtime (target dismissed).
export function IncomingRequests({ driverId, onMatched }: { driverId: string; onMatched: () => void }) {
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
        <Card key={i.target_id} className="gap-3">
          <View className="flex-row items-center gap-3">
            <Avatar name={i.passenger_name || 'Passenger'} uri={i.passenger_photo} size={40} />
            <Text className="text-text text-base font-semibold flex-1" numberOfLines={1}>
              {i.passenger_name || 'Passenger'}
            </Text>
            <Text className="text-text text-base font-bold tabular-nums">₹{i.offered_price}</Text>
          </View>

          <View className="flex-row items-center gap-2">
            <Text className="text-text text-sm flex-1" numberOfLines={1}>
              {i.pickup_label}
            </Text>
            <ArrowRight color={colors.muted} size={14} />
            <Text className="text-text text-sm flex-1 text-right" numberOfLines={1}>
              {i.drop_label}
            </Text>
          </View>

          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button label="Decline" variant="secondary" onPress={() => decline(i)} disabled={busy === i.target_id} />
            </View>
            <View className="flex-1">
              <Button label="Accept" loading={busy === i.target_id} onPress={() => accept(i)} />
            </View>
          </View>
        </Card>
      ))}
    </View>
  );
}
