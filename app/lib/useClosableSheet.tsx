import { useCallback, useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { BottomSheetBackdrop, useBottomSheetModal, type BottomSheetBackdropProps } from '@gorhom/bottom-sheet';

const renderBackdrop = (props: BottomSheetBackdropProps) => (
  <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
);

// Spread onto a BottomSheetModal: Android's Back and a tap outside close it.
// The sheet does neither by itself, so Back left the screen with it still open.
export function useClosableSheet() {
  const [open, setOpen] = useState(false);
  const { dismiss } = useBottomSheetModal();

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss();
      return true;
    });
    return () => sub.remove();
  }, [open, dismiss]);

  return {
    backdropComponent: renderBackdrop,
    onChange: useCallback((index: number) => setOpen(index >= 0), []),
    onDismiss: useCallback(() => setOpen(false), []),
  };
}
