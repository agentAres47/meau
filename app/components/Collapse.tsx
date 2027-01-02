import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { motion } from '../theme/tokens';
import { useReducedMotion } from '../lib/reducedMotion';

// Grows open and folds shut, moving whatever is below it along. The content
// stays mounted so its height is already known; put its top spacing inside it,
// because a parent's `gap` would still show around a closed one.
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const height = useSharedValue(0);
  const progress = useSharedValue(open ? 1 : 0);

  useEffect(() => {
    const to = open ? 1 : 0;
    progress.value = reduced ? to : withTiming(to, { duration: motion.base, easing: Easing.out(Easing.cubic) });
  }, [open, reduced, progress]);

  const style = useAnimatedStyle(() => ({
    height: height.value * progress.value,
    opacity: progress.value,
    // Only clipped while moving, or a button's glow would be cut off.
    overflow: progress.value < 1 ? 'hidden' : 'visible',
  }));

  return (
    <Animated.View
      style={style}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      <View
        className="absolute top-0 left-0 right-0"
        onLayout={(e) => {
          height.value = e.nativeEvent.layout.height;
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
