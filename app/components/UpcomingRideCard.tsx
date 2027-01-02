import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { router } from 'expo-router';
import { CalendarCheck, ChevronDown, ChevronUp } from 'lucide-react-native';
import { colors } from '../theme/tokens';
import type { MatchedPassenger } from '../lib/requests';
import type { RideToken } from '../lib/rides';
import { formatDepart } from '../lib/format';
import { useReducedMotion } from '../lib/reducedMotion';
import { Avatar } from './Avatar';
import { ChatButton } from './BookedRide';
import { Button } from './Button';
import { Card } from './Card';
import { Collapse } from './Collapse';

// A driver's rides for later, at the bottom of the posting sheet. With the sheet
// low they are one small pill; as it rises the pill melts into the full cards.
// `progress` is the sheet's own position (0 low, 1 raised), so it follows the finger.
export function UpcomingRides({
  rides,
  progress,
  raised,
  onToggle,
  children,
}: {
  rides: { ride: RideToken; passengers: MatchedPassenger[] }[];
  progress: SharedValue<number>;
  raised: boolean;
  onToggle: () => void;
  children: ReactNode; // the full cards
}) {
  const still = useReducedMotion();
  const pill = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const full = useAnimatedStyle(() => {
    const p = interpolate(progress.value, [0.15, 0.85], [0, 1], Extrapolation.CLAMP);
    return { opacity: p, transform: still ? [] : [{ translateY: (1 - p) * 16 }, { scale: 0.94 + p * 0.06 }] };
  });

  const people = rides.flatMap((r) => r.passengers);
  const next = formatDepart(rides[0].ride.depart_at);
  const who =
    people.length === 0
      ? 'Nobody has joined yet'
      : people.length === 1
        ? `${people[0].passenger_name || 'Passenger'} is booked`
        : `${people.length} passengers booked`;

  return (
    <View>
      <Animated.View
        style={[{ transformOrigin: 'top' }, full]}
        pointerEvents={raised ? 'auto' : 'none'}
        accessibilityElementsHidden={!raised}
        importantForAccessibility={raised ? 'auto' : 'no-hide-descendants'}
      >
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: true }}
          hitSlop={8}
          className="flex-row items-center justify-between pb-3 active:opacity-70"
        >
          <Text className="text-text text-base font-semibold">Your upcoming rides</Text>
          <ChevronDown color={colors.muted} size={18} />
        </Pressable>
        {children}
      </Animated.View>

      <Animated.View
        style={[{ position: 'absolute', top: 0, left: 0, right: 0 }, pill]}
        pointerEvents={raised ? 'none' : 'auto'}
        accessibilityElementsHidden={raised}
        importantForAccessibility={raised ? 'no-hide-descendants' : 'auto'}
      >
        <View className="flex-row items-center gap-3 rounded-full bg-surface2 border border-glassBorder pl-4 pr-1 py-1">
          <Pressable
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityState={{ expanded: false }}
            className="flex-1 min-h-[40px] flex-row items-center gap-3 active:opacity-70"
          >
            <CalendarCheck color={people.length ? colors.success : colors.muted} size={20} />
            <View className="flex-1">
              <Text className="text-text text-sm font-semibold" numberOfLines={1}>
                {rides.length > 1 ? `${rides.length} upcoming rides` : next}
              </Text>
              <Text className="text-muted text-xs" numberOfLines={1}>
                {rides.length > 1 ? `Next: ${next}` : who}
              </Text>
            </View>
            <ChevronUp color={colors.muted} size={18} />
          </Pressable>
          {people.length === 1 ? (
            <ChatButton matchId={people[0].match_id} name={people[0].passenger_name || 'Passenger'} />
          ) : (
            <View className="w-2" />
          )}
        </View>
      </Animated.View>
    </View>
  );
}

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
    <Card>
      <View className="gap-3">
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
      </View>

      <Collapse open={open}>
        <View className="pt-3">
          <Button label="Cancel this ride" variant="secondary" loading={busy} onPress={onCancel} />
        </View>
      </Collapse>
    </Card>
  );
}
