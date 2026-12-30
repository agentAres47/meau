import { Stack } from 'expo-router';
import { colors } from '../../theme/tokens';

export default function RideLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      {/* A fresh match opens on the same picture the waiting screen left, so
          the swap itself must be invisible. */}
      <Stack.Screen
        name="matched/[matchId]"
        options={({ route }) => ({
          animation: (route.params as { fresh?: string } | undefined)?.fresh ? 'none' : 'default',
        })}
      />
    </Stack>
  );
}
