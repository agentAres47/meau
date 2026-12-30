import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, CircleCheck, Phone, Siren, X } from 'lucide-react-native';
import { Alert } from '../../../components/AppAlert';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { Chip } from '../../../components/Chip';
import { Input } from '../../../components/Input';
import { Screen } from '../../../components/Screen';
import { SlideToConfirm } from '../../../components/SlideToConfirm';
import { TrustedContactCard } from '../../../components/TrustedContactCard';
import { getMatchStatus, type MatchStatus } from '../../../lib/match';
import {
  REPORT_REASONS,
  emergencyMessage,
  getRideVehicle,
  messageThenDialer,
  openDialer,
  reportRide,
  useTrustedContact,
  whereAmI,
  type ReportReason,
  type RideVehicle,
} from '../../../lib/safety';
import { useSession } from '../../../store/session';
import { colors, motion } from '../../../theme/tokens';

const dialerFailed = () => Alert.alert("Couldn't open the phone app", 'Please dial 112 yourself.');

export default function Safety() {
  const { matchId } = useLocalSearchParams<{ matchId: string }>();
  const profile = useSession((s) => s.profile);
  const { contact, save } = useTrustedContact(profile?.id);
  const [armed, setArmed] = useState(false);
  const [opening, setOpening] = useState(false);

  // Read ahead, so the message is ready the moment someone needs it. Nothing
  // here blocks the screen: a missing detail is just left out of the message.
  const ride = useRef<MatchStatus | null>(null);
  const vehicle = useRef<RideVehicle | null>(null);
  useEffect(() => {
    if (!matchId) return;
    getMatchStatus(matchId).then((r) => (ride.current = r)).catch(() => {});
    getRideVehicle(matchId).then((v) => (vehicle.current = v)).catch(() => {});
    void whereAmI(); // wakes up GPS so the next read is quick
  }, [matchId]);

  async function onSlide() {
    if (opening) return;
    setOpening(true);
    try {
      const place = contact
        ? await Promise.race([whereAmI(), new Promise<null>((done) => setTimeout(() => done(null), 2500))])
        : null;
      const message = emergencyMessage({
        me: profile?.full_name || 'a MeAau user',
        ride: ride.current,
        vehicle: vehicle.current,
        place,
      });
      await messageThenDialer(contact ?? null, message);
    } catch {
      dialerFailed();
    } finally {
      setOpening(false);
    }
  }

  if (armed) {
    return (
      <Screen edges={['top', 'bottom']}>
        {/* Otherwise iPhone's swipe-back can take over the slide. */}
        <Stack.Screen options={{ gestureEnabled: false }} />
        <Animated.View entering={FadeIn.duration(motion.base)} className="flex-1 px-6 pt-10 pb-6 justify-between">
          <View className="gap-6">
            <SlideToConfirm
              label={opening ? 'opening…' : 'slide for emergency'}
              icon={Siren}
              disabled={opening}
              onConfirm={onSlide}
            />
            <View className="gap-3">
              {contact ? (
                <>
                  <Text className="text-text text-base">1. A message to {contact.name} opens. Press Send.</Text>
                  <Text className="text-text text-base">2. Come back here and the dialer opens with 112.</Text>
                  <Text className="text-text text-base">3. Press call to talk to emergency services.</Text>
                </>
              ) : (
                <Text className="text-text text-base">
                  The dialer opens with 112 typed in. You haven't added a trusted person, so no message is sent.
                </Text>
              )}
              <Text className="text-muted text-sm">MeAau never calls or sends anything by itself.</Text>
            </View>
            {contact ? (
              <Pressable
                onPress={() => openDialer().catch(dialerFailed)}
                accessibilityRole="button"
                className="flex-row items-center gap-2 py-3 active:opacity-60"
              >
                <Phone color={colors.accent} size={18} />
                <Text className="text-accent text-base font-medium">Skip the message, open 112</Text>
              </Pressable>
            ) : null}
          </View>

          <View className="items-center gap-2">
            <Pressable
              onPress={() => setArmed(false)}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              className="w-16 h-16 rounded-full bg-surface2 border border-glassBorder items-center justify-center active:opacity-60"
            >
              <X color={colors.text} size={26} />
            </Pressable>
            <Text className="text-muted text-sm">Cancel</Text>
          </View>
        </Animated.View>
      </Screen>
    );
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <Stack.Screen options={{ gestureEnabled: true }} />
      <View className="px-4 pt-2 pb-2 flex-row items-center">
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          className="w-10 h-10 -ml-2 items-center justify-center active:opacity-60"
        >
          <ChevronLeft color={colors.text} size={24} />
        </Pressable>
        <Text className="text-text text-base font-semibold">Safety</Text>
      </View>

      <KeyboardAwareScrollView
        contentContainerClassName="px-6 pt-4 pb-8 gap-5"
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        <Pressable
          onPress={() => setArmed(true)}
          accessibilityRole="button"
          className="rounded-3xl bg-danger/15 border border-danger/40 p-5 flex-row items-center gap-4 active:opacity-70"
        >
          <Siren color={colors.danger} size={32} />
          <View className="flex-1">
            <Text className="text-danger text-lg font-bold">Emergency</Text>
            <Text className="text-muted text-sm">Message your trusted person and open 112</Text>
          </View>
        </Pressable>

        <TrustedContactCard contact={contact} onSave={save} />
        {matchId ? <ReportCard matchId={matchId} /> : null}
      </KeyboardAwareScrollView>
    </Screen>
  );
}

function ReportCard({ matchId }: { matchId: string }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!reason || sending) return;
    if (reason === 'other' && !note.trim()) return setError('Tell us what happened.');
    setSending(true);
    setError(null);
    try {
      await reportRide(matchId, reason, note.trim());
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <Card className="flex-row items-center gap-3">
        <CircleCheck color={colors.success} size={22} />
        <View className="flex-1">
          <Text className="text-text font-semibold">Report sent</Text>
          <Text className="text-muted text-sm">The MeAau team will look at it. The other person isn't told.</Text>
        </View>
      </Card>
    );
  }

  return (
    <Card className="gap-3">
      <View>
        <Text className="text-text font-semibold">Report a problem</Text>
        <Text className="text-muted text-sm">The other person isn't told.</Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {REPORT_REASONS.map((r) => (
          <Chip key={r.code} label={r.label} selected={reason === r.code} onPress={() => setReason(r.code)} />
        ))}
      </View>
      {reason ? (
        <>
          <Input
            label={reason === 'other' ? 'What happened?' : 'What happened? (optional)'}
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={1000}
            style={{ minHeight: 90, textAlignVertical: 'top' }}
          />
          {error ? <Text className="text-danger text-sm">{error}</Text> : null}
          <Button label="Send report" loading={sending} onPress={send} />
        </>
      ) : null}
    </Card>
  );
}
