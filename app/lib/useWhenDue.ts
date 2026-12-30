import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { rideOpensAt } from './format';

// Calls back when the earliest of these booked rides stops being a booking and
// becomes the ride in progress, also if that happened with the app in the background.
export function useWhenDue(departAts: (string | null | undefined)[], onDue: () => void) {
  const callback = useRef(onDue);
  useEffect(() => {
    callback.current = onDue;
  });
  const next = Math.min(...departAts.map((d) => (d ? rideOpensAt(d) : Infinity)));

  useEffect(() => {
    if (!Number.isFinite(next) || next <= Date.now()) return;
    const check = () => {
      if (Date.now() >= next) callback.current();
    };
    const timer = setTimeout(check, next - Date.now() + 500);
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => {
      clearTimeout(timer);
      appState.remove();
    };
  }, [next]);
}
