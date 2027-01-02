import { useEffect } from 'react';
import { BackHandler, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import { Check } from 'lucide-react-native';
import { colors, motion } from '../theme/tokens';
import { Button } from './Button';
import { Screen } from './Screen';

// The end of a ride, for both people: who, where and how much, until they tap
// Done (so nobody misses the fare).
export function RideComplete({
  name,
  place,
  fare,
  onDone,
}: {
  name: string;
  place: string | null;
  fare: number | null;
  onDone: () => void;
}) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onDone();
      return true;
    });
    return () => sub.remove();
  }, [onDone]);

  return (
    <Screen edges={['top', 'bottom']}>
      <View className="flex-1 items-center justify-center px-6 gap-6" accessibilityLiveRegion="polite">
        <Animated.View entering={FadeIn.duration(motion.base)}>
          <Animated.View
            entering={ZoomIn.duration(motion.slow).withInitialValues({ transform: [{ scale: 0.8 }] })}
            className="w-24 h-24 rounded-full bg-success items-center justify-center"
          >
            <Check color={colors.bg} size={48} strokeWidth={3} />
          </Animated.View>
        </Animated.View>

        <Animated.View entering={FadeInDown.duration(motion.slow).delay(motion.fast)} className="items-center gap-2">
          <Text accessibilityRole="header" className="text-text text-2xl font-bold">
            Ride complete
          </Text>
          <Text className="text-muted text-base text-center" numberOfLines={3}>
            With {name}
            {place ? `, to ${place}` : ''}
          </Text>
        </Animated.View>

        {fare != null ? (
          <Animated.View entering={FadeInDown.duration(motion.slow).delay(motion.slow)} className="items-center">
            <Text className="text-muted text-sm">Fare</Text>
            <Text className="text-text text-3xl font-bold tabular-nums">₹{fare}</Text>
          </Animated.View>
        ) : null}
      </View>

      <Animated.View entering={FadeIn.duration(motion.base).delay(motion.slow)} className="px-6 pb-6">
        <Button label="Done" onPress={onDone} />
      </Animated.View>
    </Screen>
  );
}
