import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import { Alert } from '../../components/AppAlert';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '../../components/Screen';
import { Button } from '../../components/Button';
import { SleepingCat } from '../../components/SleepingCat';
import { DISC, useMatchCenter } from '../../components/MatchHero';
import { getRequestState, subscribeRequest, getMatchId, cancelRequest } from '../../lib/passenger';
import { matchHaptic } from '../../lib/haptics';
import { motion } from '../../theme/tokens';

// Bug 6: rotate lightweight status lines so the wait reads as progress, not a
// hang. No redesign — same Radar + text, just a cycling subtitle.
const SEARCH_STEPS = [
  'Searching nearby drivers…',
  'Checking routes…',
  'Finding the best match…',
];

export default function Waiting() {
  const { rid, n } = useLocalSearchParams<{ rid: string; n?: string }>();
  const count = n ? parseInt(n, 10) : 0;
  const done = useRef(false);
  const [step, setStep] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState(false);
  const center = useMatchCenter();
  const words = useSharedValue(1);
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.value }));

  useEffect(() => {
    const t = setInterval(() => setStep((s) => (s + 1) % SEARCH_STEPS.length), 2200);
    return () => clearInterval(t);
  }, []);

  // On match, jump straight to the shared matched-ride screen (same one the
  // driver sees) instead of showing our own "Matched!" card here.
  const refetch = useCallback(async () => {
    if (!rid) return;
    const s = await getRequestState(rid);
    if (!s) return;
    if (s.status === 'matched' && s.matched_driver_id && !done.current) {
      done.current = true;
      matchHaptic();
      // Words fade, the cat stays; the ride screen picks it up from there.
      setFound(true);
      words.value = withTiming(0, { duration: motion.fast });
      const [matchId] = await Promise.all([
        getMatchId(rid),
        new Promise((r) => setTimeout(r, motion.fast)),
      ]);
      if (matchId) router.replace(`/ride/matched/${matchId}?fresh=1`);
      // The match row can lag the status flip. The passenger tab already
      // retries that lookup and offers a Retry, so hand over instead of sitting
      // here forever.
      else router.dismissTo('/(tabs)/passenger');
      return;
    }
    // Terminal without a match (BUG 2): every targeted driver declined, or the
    // request timed out. done.current is set on self-cancel below, so this only
    // fires for a passive passenger whose search failed.
    if ((s.status === 'cancelled' || s.status === 'expired') && !done.current) {
      done.current = true;
      Alert.alert('No ride found', 'No driver was available. Please try again.', [
        { text: 'OK', onPress: () => router.dismissTo('/(tabs)/passenger') },
      ]);
    }
  }, [rid, words]);

  useEffect(() => {
    if (!rid) return;
    refetch();
    return subscribeRequest(rid, refetch);
  }, [rid, refetch]);

  // dismissTo, not back(): this screen is commonly reached via a Redirect
  // (from the passenger tab's active-request gate), which replaces history
  // rather than pushing, so back() here can have nowhere to go. dismissTo also
  // unwinds the `ride` stack cleanly (plain replace left it resurfacing later).
  async function onCancel() {
    if (done.current) return; // already matched
    // Suppress the "No ride found" alert for our OWN cancel (both set 'cancelled').
    done.current = true;
    setCancelling(true);
    setError(null);
    try {
      if (rid) await cancelRequest(rid);
      router.dismissTo('/(tabs)/passenger');
    } catch (e) {
      // Still searching: listen for a match again.
      done.current = false;
      setCancelling(false);
      setError(e instanceof Error ? e.message : 'Could not cancel. Try again.');
    }
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <View className="flex-1">
        <View className="items-center justify-center" style={{ height: DISC, marginTop: center - DISC / 2 }}>
          <SleepingCat size={104} />
        </View>
        <Animated.View
          style={wordsStyle}
          pointerEvents={found ? 'none' : 'auto'}
          className="flex-1 items-center justify-between px-6 pt-4 pb-8"
        >
          <View className="items-center gap-1">
            <Text className="text-text text-lg font-bold text-center">
              {count > 1 ? `Asked ${count} drivers…` : 'Finding your ride…'}
            </Text>
            <Text className="text-muted text-sm text-center">{SEARCH_STEPS[step]}</Text>
            {error ? <Text className="text-danger text-sm text-center mt-4">{error}</Text> : null}
          </View>
          <Button label="Cancel" variant="ghost" loading={cancelling} onPress={onCancel} />
        </Animated.View>
      </View>
    </Screen>
  );
}
