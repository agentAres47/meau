import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as SMS from 'expo-sms';
import { supabase } from './supabase';
import type { MatchStatus } from './match';

// ---- Trusted contact: kept on this phone only, never uploaded. ----

export type TrustedContact = { name: string; phone: string };

const contactKey = (profileId: string) => `@meaau:trusted-contact:${profileId}`;

export function forgetTrustedContact(profileId: string): Promise<void> {
  return AsyncStorage.removeItem(contactKey(profileId));
}

// undefined while reading, null when nobody is set.
export function useTrustedContact(profileId: string | undefined) {
  const [contact, setContact] = useState<TrustedContact | null | undefined>(undefined);
  useEffect(() => {
    if (!profileId) return;
    let alive = true;
    AsyncStorage.getItem(contactKey(profileId))
      .then((v) => alive && setContact(v ? JSON.parse(v) : null))
      .catch(() => alive && setContact(null));
    return () => {
      alive = false;
    };
  }, [profileId]);

  async function save(next: TrustedContact) {
    if (!profileId) return;
    await AsyncStorage.setItem(contactKey(profileId), JSON.stringify(next));
    setContact(next);
  }
  return { contact, save };
}

// ---- Emergency ----

export type RideVehicle = { make_model: string | null; color: string | null; plate_number: string };

export async function getRideVehicle(matchId: string): Promise<RideVehicle | null> {
  const { data, error } = await supabase.rpc('ride_vehicle', { p_match_id: matchId });
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

type Place = { latitude: number; longitude: number };

// Never asks for permission (this runs in an emergency) and never uses an old
// position: sending the wrong place is worse than sending none.
export async function whereAmI(): Promise<Place | null> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 60_000 })) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return pos.coords;
  } catch {
    return null;
  }
}

export function emergencyMessage(p: {
  me: string;
  ride: MatchStatus | null;
  vehicle: RideVehicle | null;
  place: Place | null;
}): string {
  const { me, ride, vehicle, place } = p;
  const from = ride?.pickup_label ?? ride?.origin_label;
  const to = ride?.drop_label ?? ride?.dest_label;
  return [
    `EMERGENCY: I need help. This is ${me}, on a MeAau ride.`,
    ride?.other_name ? `With: ${ride.other_name}${ride.other_role === 'pooler' ? '' : ` (${ride.other_role})`}` : null,
    vehicle ? `Vehicle: ${[vehicle.color, vehicle.make_model, vehicle.plate_number].filter(Boolean).join(' ')}` : null,
    from && to ? `Going from ${from} to ${to}` : null,
    place ? `I am here: https://maps.google.com/?q=${place.latitude},${place.longitude}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

// Only ever opens the dialer with the number typed in; the person presses call.
export function openDialer(): Promise<void> {
  return Linking.openURL('tel:112');
}

// Opens the filled-in message, then the dialer once they come back from it.
// Phones don't let an app send a text by itself, so they press Send. Any trouble
// with the message must not stop the dialer.
export async function messageThenDialer(contact: TrustedContact | null, message: string): Promise<void> {
  try {
    if (contact && (await SMS.isAvailableAsync())) await SMS.sendSMSAsync([contact.phone], message);
  } catch {
    // fall through to the dialer
  }
  await openDialer();
}

// ---- Reports ----

export const REPORT_REASONS = [
  { code: 'unsafe_driving', label: 'Unsafe driving' },
  { code: 'behaviour', label: 'Bad behaviour' },
  { code: 'wrong_person', label: 'Not the right person' },
  { code: 'no_show', label: "Didn't show up" },
  { code: 'payment', label: 'Payment problem' },
  { code: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['code'];

export async function reportRide(matchId: string, reason: ReportReason, note: string): Promise<void> {
  const { error } = await supabase.rpc('report_ride', { p_match_id: matchId, p_reason: reason, p_note: note });
  if (error?.message.includes('too_many_reports')) {
    throw new Error("You've already sent 3 reports about this ride. We'll look at those.");
  }
  if (error) throw new Error("Your report didn't send. Check your connection and try again.");
}
