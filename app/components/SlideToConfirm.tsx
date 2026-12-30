import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { LucideIcon } from 'lucide-react-native';
import { colors, motion } from '../theme/tokens';
import { warningHaptic } from '../lib/haptics';

const HEIGHT = 80;
const GAP = 6;
const KNOB = HEIGHT - GAP * 2;

type Props = { label: string; icon: LucideIcon; onConfirm: () => void; disabled?: boolean };

// Like iPhone's "slide to power off": only a full drag counts, letting go early
// springs back. A tap does nothing.
export function SlideToConfirm({ label, icon: Icon, onConfirm, disabled = false }: Props) {
  const [width, setWidth] = useState(0);
  const end = Math.max(width - KNOB - GAP * 2, 1);
  const x = useSharedValue(0);
  const pulse = useSharedValue(1);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    pulse.value = withRepeat(withTiming(0.45, { duration: 1100 }), -1, true);
    return () => cancelAnimation(pulse);
  }, [pulse, reduced]);

  function confirm() {
    warningHaptic();
    onConfirm();
  }

  const pan = usePanGesture({
    enabled: !disabled && width > 0,
    onUpdate: (e) => {
      'worklet';
      x.value = Math.min(Math.max(e.translationX, 0), end);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && x.value >= end * 0.92) scheduleOnRN(confirm);
      x.value = withSpring(0, motion.spring);
    },
  });

  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const text = useAnimatedStyle(() => ({ opacity: pulse.value * Math.max(0, 1 - (x.value / end) * 2) }));

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.track, disabled && { opacity: 0.5 }]}
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      // Screen readers can't drag; their double-tap is already deliberate.
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={() => !disabled && confirm()}
    >
      <Animated.Text className="text-text text-lg font-medium" style={[styles.label, text]} numberOfLines={1}>
        {label}
      </Animated.Text>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.knob, knob]}>
          <Icon color={colors.danger} size={30} strokeWidth={2.5} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: HEIGHT,
    borderRadius: HEIGHT / 2,
    padding: GAP,
    justifyContent: 'center',
    backgroundColor: `${colors.danger}33`,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${colors.danger}80`,
  },
  label: { position: 'absolute', left: KNOB + GAP * 2, right: GAP * 3, textAlign: 'center' },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
});
