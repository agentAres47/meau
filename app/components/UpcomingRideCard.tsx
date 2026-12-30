import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { router } from 'expo-router';
import { CalendarCheck, ChevronDown, ChevronUp } from 'lucide-react-native';
import { colors, motion } from '../theme/tokens';
import type { MatchedPassenger } from '../lib/requests';
import type { RideToken } from '../lib/rides';
import { formatDepart } from '../lib/format';
import { Avatar } from './Avatar';
import { ChatButton } from './BookedRide';
import { Button } from './Button';
import { Card } from './Card';

// A driver's ride for later: when, and who is coming, with their chat one tap
// away. The rest opens on tap.
export function UpcomingRideCard({
  ride,
  passengers,
  busy,
  onCancel,
}: {
  ride: RideToken;
  passengers: MatchedPassenger[];
  busy: boolean;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const booked = passengers.length > 0;
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <Card className="gap-3">
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="flex-row items-center gap-3 active:opacity-70"
      >
        <CalendarCheck color={booked ? colors.success : colors.muted} size={22} />
        <View className="flex-1">
          <Text className="text-text text-base font-semibold">{formatDepart(ride.depart_at)}</Text>
          <Text className="text-muted text-xs" numberOfLines={open ? undefined : 1}>
            {ride.origin_label} → {ride.dest_label}
          </Text>
          {booked ? null : <Text className="text-muted text-xs">Nobody has joined yet</Text>}
        </View>
        <Chevron color={colors.muted} size={18} />
      </Pressable>

      {passengers.map((p) => {
        const name = p.passenger_name || 'Passenger';
        return (
          <View key={p.match_id} className="flex-row items-center gap-3">
            <Pressable
              onPress={() => router.push(`/ride/matched/${p.match_id}`)}
              accessibilityRole="button"
              className="flex-1 flex-row items-center gap-3 active:opacity-70"
            >
              <Avatar name={name} uri={p.passenger_photo} size={36} />
              <View className="flex-1">
                <Text className="text-text text-sm font-semibold" numberOfLines={1}>
                  {name} · ₹{p.offered_price}
                </Text>
                <Text className="text-muted text-xs" numberOfLines={1}>
                  Booked · tap for details
                </Text>
              </View>
            </Pressable>
            <ChatButton matchId={p.match_id} name={name} />
          </View>
        );
      })}

      {open ? (
        <Animated.View entering={FadeIn.duration(motion.base)}>
          <Button label="Cancel this ride" variant="secondary" loading={busy} onPress={onCancel} />
        </Animated.View>
      ) : null}
    </Card>
  );
}
