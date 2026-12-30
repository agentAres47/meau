import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CalendarCheck, MessageCircle } from 'lucide-react-native';
import { colors } from '../theme/tokens';
import type { BookedRide } from '../lib/match';
import { formatDepart } from '../lib/format';
import { subscribeRows } from '../lib/supabase';
import { DarkGlass } from './DarkGlass';

// Opens the chat straight from a booking.
export function ChatButton({ matchId, name }: { matchId: string; name: string }) {
  return (
    <Pressable
      onPress={() => router.push(`/match/${matchId}`)}
      accessibilityRole="button"
      accessibilityLabel={`Message ${name}`}
      hitSlop={8}
      className="w-10 h-10 rounded-full bg-surface2 border border-glassBorder items-center justify-center active:opacity-60"
    >
      <MessageCircle color={colors.accent} size={18} />
    </Pressable>
  );
}

// A passenger's ride for later, shown over the map. Tapping opens its details.
export function BookedRideBanner({ ride, onChange }: { ride: BookedRide; onChange: () => void }) {
  // The driver cancelling makes it disappear without reopening the tab.
  const id = ride.ride_request_id;
  useEffect(() => {
    if (!id) return;
    return subscribeRows(`booked-${id}`, { event: 'UPDATE', table: 'ride_requests', filter: `id=eq.${id}` }, onChange);
  }, [id, onChange]);

  const name = ride.other_name || 'your driver';
  return (
    <DarkGlass className="flex-row items-center gap-3 px-4 py-3" radius={24}>
      <Pressable
        onPress={() => router.push(`/ride/matched/${ride.match_id}`)}
        accessibilityRole="button"
        className="flex-1 flex-row items-center gap-3 active:opacity-70"
      >
        <CalendarCheck color={colors.success} size={22} />
        <View className="flex-1">
          <Text className="text-text text-sm font-semibold" numberOfLines={1}>
            Booked: {ride.depart_at ? formatDepart(ride.depart_at) : ''}
          </Text>
          <Text className="text-muted text-xs" numberOfLines={1}>
            With {name} · tap for details
          </Text>
        </View>
      </Pressable>
      <ChatButton matchId={ride.match_id} name={name} />
    </DarkGlass>
  );
}
