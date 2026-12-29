import { useEffect, type ReactNode } from 'react';
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from 'react-native';
import Animated, { FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { create } from 'zustand';
import { motion } from '../theme/tokens';
import { Button } from './Button';

type Item = { title: string; message?: string; buttons: AlertButton[] };

const useAlerts = create<{ queue: Item[] }>(() => ({ queue: [] }));

// Drop-in for React Native's Alert, whose popup is a white box on Android.
export const Alert = {
  alert(title: string, message?: string, buttons: AlertButton[] = [{ text: 'OK' }]) {
    Keyboard.dismiss();
    useAlerts.setState((s) => ({ queue: [...s.queue, { title, message, buttons }] }));
  },
};

function press(item: Item, button: AlertButton) {
  // A second tap while the popup fades out must not run the action twice.
  if (useAlerts.getState().queue[0] !== item) return;
  useAlerts.setState((s) => ({ queue: s.queue.slice(1) }));
  button.onPress?.();
}

// Wraps the whole app, outside the bottom-sheet provider, so popups cover sheets.
// An overlay, not a Modal: iOS drops a Modal opened while another is closing.
export function AlertHost({ children }: { children: ReactNode }) {
  const item = useAlerts((s) => s.queue[0]);
  return (
    <View className="flex-1">
      <View className="flex-1" importantForAccessibility={item ? 'no-hide-descendants' : 'auto'}>
        {children}
      </View>
      {item ? <Popup key={item.title + item.message} item={item} /> : null}
    </View>
  );
}

function Popup({ item }: { item: Item }) {
  const cancel = item.buttons.find((b) => b.style === 'cancel');
  // Back closes it the safe way: Cancel, or OK when that is the only choice.
  const back = cancel ?? (item.buttons.length === 1 ? item.buttons[0] : undefined);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (back) press(item, back);
      return true;
    });
    return () => sub.remove();
  }, [item, back]);

  return (
    <Animated.View
      entering={FadeIn.duration(motion.fast)}
      exiting={FadeOut.duration(motion.fast)}
      accessibilityViewIsModal
      onAccessibilityEscape={() => back && press(item, back)}
      style={[StyleSheet.absoluteFill, styles.backdrop]}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        accessible={false}
        onPress={() => cancel && press(item, cancel)}
      />
      <Animated.View
        entering={ZoomIn.duration(motion.base).withInitialValues({ transform: [{ scale: 0.95 }] })}
        style={styles.panel}
      >
        <View className="bg-surface border border-glassBorder rounded-[28px] p-6 gap-5 shrink">
          <ScrollView style={styles.text} alwaysBounceVertical={false} contentContainerClassName="gap-2">
            <Text accessibilityRole="header" className="text-text text-lg font-bold">
              {item.title}
            </Text>
            {item.message ? <Text className="text-muted text-base leading-6">{item.message}</Text> : null}
          </ScrollView>
          <View className="gap-3">
            {/* Stacked, action first: long labels and large text still fit. */}
            {[...item.buttons.filter((b) => b !== cancel), ...(cancel ? [cancel] : [])].map((b) => (
              <Button
                key={b.text}
                label={b.text ?? 'OK'}
                variant={b.style === 'destructive' ? 'danger' : b === cancel ? 'secondary' : 'primary'}
                onPress={() => press(item, b)}
              />
            ))}
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#000000B3', justifyContent: 'center', alignItems: 'center', padding: 24 },
  panel: { width: '100%', maxWidth: 400, maxHeight: '85%' },
  text: { flexGrow: 0, flexShrink: 1 },
});
