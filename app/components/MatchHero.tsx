import { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import { Check, ShieldCheck } from 'lucide-react-native';
import { colors, motion } from '../theme/tokens';
import { Avatar } from './Avatar';
import { SleepingCat } from './SleepingCat';

export const DISC = 120; // size of the cat / face while it is centre stage
const REST = 72; // size of the face once it has moved to the top
const TOP = 28; // the ride screen's top padding (pt-7)
const GLOW = 320;

// Where the cat sits, measured from the top safe edge. The waiting and ride
// screens both use this, which is what hides the swap between them.
export function useMatchCenter() {
  const { height } = useSafeAreaFrame();
  const { top, bottom } = useSafeAreaInsets();
  return Math.round((height - top - bottom) * 0.38);
}

// Timeline: "You matched" shows at once; when the ride has loaded (`ready`) the
// cat becomes the person, a tick pops, a pause, then the face goes up and the
// card comes in. Only transform and opacity move.
export function useMatchMoment(fresh: boolean, ready: boolean) {
  const reduced = useReducedMotion();
  const navigation = useNavigation();
  const [playing, setPlaying] = useState(fresh && !reduced);
  const center = useMatchCenter();
  const { height } = useSafeAreaFrame();

  const title = useSharedValue(0);
  const cat = useSharedValue(playing ? 1 : 0);
  const face = useSharedValue(0); // opacity of the person
  const pop = useSharedValue(playing ? 0 : 1); // their springy arrival
  const tick = useSharedValue(playing ? 0 : 1);
  const glow = useSharedValue(0);
  const travel = useSharedValue(playing ? 0 : 1); // 0 centre stage, 1 at rest
  const card = useSharedValue(playing ? 0 : 1); // 0 below the screen, 1 at rest

  useEffect(() => {
    if (playing) title.value = withTiming(1, { duration: motion.base });
  }, [playing, title]);

  useEffect(() => {
    if (!ready) return;
    if (!playing) {
      // Opened later, or Reduce Motion: one plain fade.
      face.value = withTiming(1, { duration: motion.base, reduceMotion: ReduceMotion.Never });
      return;
    }
    const { spring, cardSpring, tickSpring, hold } = motion.match;
    const leave = 300 + hold;
    cat.value = withTiming(0, { duration: motion.base });
    face.value = withTiming(1, { duration: motion.base });
    pop.value = withSpring(1, spring);
    glow.value = withTiming(1, { duration: motion.slow });
    tick.value = withDelay(300, withSpring(1, tickSpring));
    const go = setTimeout(() => {
      title.value = withTiming(0, { duration: motion.fast });
      glow.value = withTiming(0, { duration: motion.slow });
      travel.value = withSpring(1, spring);
      card.value = withSpring(1, cardSpring);
    }, leave);
    const end = setTimeout(() => {
      setPlaying(false);
      // Played once. Back to this screen's normal transitions.
      navigation.setParams({ fresh: undefined } as never);
    }, leave + 800);
    return () => {
      clearTimeout(go);
      clearTimeout(end);
    };
  }, [ready, playing, navigation, title, cat, face, pop, glow, tick, travel, card]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - card.value) * height }],
  }));

  return { playing, center, title, cat, face, pop, tick, glow, travel, cardStyle };
}

type Props = {
  moment: ReturnType<typeof useMatchMoment>;
  name: string;
  photo?: string | null;
  role: string;
};

export function MatchHero({ moment, name, photo, role }: Props) {
  const { playing, center, title, cat, face, pop, tick, glow, travel } = moment;
  const discTravel = center - (TOP + REST / 2);
  // Centre stage the name sits under "You matched"; at rest, right under the face.
  const nameTravel = center + DISC / 2 + 64 - (TOP + REST + 8);

  const discStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: (1 - travel.value) * discTravel },
      { scale: 1 - travel.value * (1 - REST / DISC) },
    ],
  }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));
  const catStyle = useAnimatedStyle(() => ({
    opacity: cat.value,
    transform: [{ scale: 0.8 + cat.value * 0.2 }],
  }));
  const faceStyle = useAnimatedStyle(() => ({
    opacity: face.value,
    transform: [{ scale: 0.8 + pop.value * 0.2 }],
  }));
  const tickStyle = useAnimatedStyle(() => ({ transform: [{ scale: Math.max(0, tick.value) }] }));
  const titleStyle = useAnimatedStyle(() => ({
    opacity: title.value,
    transform: [{ translateY: (1 - title.value) * 12 }],
  }));
  const nameStyle = useAnimatedStyle(() => ({
    opacity: face.value,
    transform: [{ translateY: (1 - travel.value) * nameTravel + (1 - pop.value) * 12 }],
  }));

  return (
    <View className="items-center gap-2">
      <View style={styles.slot}>
        <Animated.View style={[styles.disc, discStyle]}>
          {playing ? (
            <>
              <Animated.View style={[styles.glow, glowStyle]} pointerEvents="none">
                <Svg width={GLOW} height={GLOW}>
                  <Defs>
                    <RadialGradient id="matchGlow" cx="50%" cy="50%" r="50%">
                      <Stop offset="0" stopColor={colors.accent} stopOpacity={0.18} />
                      <Stop offset="1" stopColor={colors.accent} stopOpacity={0} />
                    </RadialGradient>
                  </Defs>
                  <Circle cx={GLOW / 2} cy={GLOW / 2} r={GLOW / 2} fill="url(#matchGlow)" />
                </Svg>
              </Animated.View>
              <Animated.View style={[styles.fill, catStyle]}>
                <SleepingCat size={104} still />
              </Animated.View>
            </>
          ) : null}
          <Animated.View style={[styles.fill, faceStyle]}>
            {name ? <Avatar name={name} uri={photo} size={DISC} /> : null}
            <Animated.View style={[styles.tick, tickStyle]}>
              <Check color={colors.bg} size={20} strokeWidth={3} />
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </View>

      <Animated.View style={nameStyle} className="items-center gap-1 px-6">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-text text-lg font-bold shrink" numberOfLines={1}>
            {name}
          </Text>
          {name ? <ShieldCheck color={colors.success} size={16} /> : null}
        </View>
        <Text className="text-muted text-sm capitalize">{role}</Text>
      </Animated.View>

      {playing ? (
        <Animated.View
          style={[styles.title, { top: center - TOP + DISC / 2 + 16 }, titleStyle]}
          pointerEvents="none"
          accessibilityLiveRegion="polite"
        >
          <Text className="text-text text-xl font-bold">You matched</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { width: REST, height: REST },
  disc: {
    position: 'absolute',
    width: DISC,
    height: DISC,
    left: (REST - DISC) / 2,
    top: (REST - DISC) / 2,
  },
  fill: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', left: (DISC - GLOW) / 2, top: (DISC - GLOW) / 2 },
  tick: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: colors.bg,
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
});
