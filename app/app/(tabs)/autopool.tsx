import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Screen } from '../../components/Screen';
import { colors } from '../../theme/tokens';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { SleepingCat } from '../../components/SleepingCat';
import { useSession } from '../../store/session';
import {
  PRESET_ROUTES,
  nextSlots,
  createPoolSession,
  getActivePoolSession,
  cancelPoolSession,
  subscribePoolSession,
  getPoolMatchId,
  type PoolSession,
  type PoolMode,
  type RouteCode,
} from '../../lib/autopool';
import { matchHaptic } from '../../lib/haptics';
import { formatDepart } from '../../lib/format';

export default function AutoPool() {
  const profile = useSession((s) => s.profile);
  const [session, setSession] = useState<PoolSession | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Bug 5: always resolve `session` to a definite value. Previously an early
  // return when `profile` was momentarily null (e.g. right after navigating
  // back from a pooled match) left `session === undefined` forever → the
  // endless loading spinner. Now it falls back to null (renders the Picker),
  // and re-runs once profile repopulates.
  const load = useCallback(async () => {
    if (!profile) {
      setSession(null);
      return;
    }
    try {
      setSession(await getActivePoolSession(profile.id));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true); // only shown before the first successful check
    }
  }, [profile]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // While waiting, watch our own session row for a match (or expiry/cancel).
  const profileId = profile?.id;
  const waitingId = session?.status === 'waiting' ? session.id : null;
  useEffect(() => {
    if (!waitingId || !profileId) return;
    let active = true;

    const onChange = async () => {
      const s = await getActivePoolSession(profileId);
      if (!active) return;
      if (!s) {
        setNotice('No one right now — try scheduled or retry.');
        setSession(null);
        return;
      }
      if (s.status === 'matched' && s.pool_group_id) {
        active = false; // one navigation, even if two re-reads overlap
        matchHaptic();
        setSession(s); // coming back to this tab shows the pool, not the picker
        const matchId = await getPoolMatchId(s.pool_group_id);
        if (matchId) router.dismissTo(`/match/${matchId}`);
      }
    };

    // Also re-reads once connected, which closes the subscribe-after-match race
    // (a pool formed in the gap before we were listening). See
    // PHASE0_FAILURE_ANALYSIS.md.
    const unsub = subscribePoolSession(waitingId, onChange);

    return () => {
      active = false;
      unsub();
    };
  }, [waitingId, profileId]);

  if (session === undefined && loadFailed) {
    return (
      <Screen className="items-center justify-center px-6 gap-4" edges={['top']}>
        <Text className="text-muted text-sm text-center">
          Couldn't check for a pool in progress. Check your connection.
        </Text>
        <Button label="Try again" onPress={load} />
      </Screen>
    );
  }

  // Still in a pool but not in its chat (e.g. swiped back). Showing the picker
  // here would strand them: no way back in, and able to start a second pool.
  if (session?.status === 'matched') {
    return (
      <Screen className="items-center justify-center px-6 gap-4" edges={['top']}>
        <Text className="text-text text-lg font-bold">You're in a pool</Text>
        <Text className="text-muted text-sm text-center">
          {PRESET_ROUTES.find((r) => r.code === session.route_code)?.label}
        </Text>
        {notice ? <Text className="text-danger text-sm text-center">{notice}</Text> : null}
        <Button
          label="Open chat"
          onPress={async () => {
            setNotice(null);
            const matchId = session.pool_group_id ? await getPoolMatchId(session.pool_group_id) : null;
            if (matchId) router.push(`/match/${matchId}`);
            else setNotice("Couldn't open the chat. Try again.");
          }}
        />
      </Screen>
    );
  }

  if (session === undefined) {
    return (
      <Screen className="items-center justify-center" edges={['top']}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  if (session?.status === 'waiting') {
    return (
      <Waiting
        session={session}
        notice={notice}
        cancelling={cancelling}
        onCancel={async () => {
          setNotice(null);
          setCancelling(true);
          try {
            await cancelPoolSession(session.id);
            setNotice(null); // Realtime may have beaten us to "No one right now"
            setSession(null);
          } catch {
            setNotice("Couldn't cancel this pool. Check your connection and try again.");
          } finally {
            setCancelling(false);
          }
        }}
      />
    );
  }

  return (
    <Picker
      notice={notice}
      onStarted={(s) => {
        setNotice(null);
        setSession(s);
      }}
    />
  );
}

function Waiting({
  session,
  notice,
  cancelling,
  onCancel,
}: {
  session: PoolSession;
  notice: string | null;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const route = PRESET_ROUTES.find((r) => r.code === session.route_code);
  return (
    <Screen className="items-center justify-center px-6" edges={['top', 'bottom']}>
      <View className="items-center gap-6">
        <SleepingCat />
        <View className="items-center gap-1">
          <Text className="text-text text-lg font-bold">
            {session.mode === 'now' ? 'Searching now…' : `Queued for ${formatDepart(session.slot_time!)}`}
          </Text>
          <Text className="text-muted text-sm text-center">
            {route?.label} · we'll pool you with others on this route.
          </Text>
        </View>
        {notice ? <Text className="text-danger text-sm text-center">{notice}</Text> : null}
        <Button label="Cancel" variant="ghost" loading={cancelling} onPress={onCancel} />
      </View>
    </Screen>
  );
}

function Picker({
  notice,
  onStarted,
}: {
  notice: string | null;
  onStarted: (s: PoolSession) => void;
}) {
  const profile = useSession((s) => s.profile);
  const [mode, setMode] = useState<PoolMode>('now');
  const [route, setRoute] = useState<RouteCode | null>(null);
  const [slot, setSlot] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slots = nextSlots();

  async function start() {
    setError(null);
    if (!route || !profile) return setError('Pick a route.');
    if (mode === 'scheduled' && !slot) return setError('Pick a time slot.');
    setBusy(true);
    try {
      const id = await createPoolSession({
        profileId: profile.id,
        routeCode: route,
        mode,
        slotTime: mode === 'scheduled' ? slot! : undefined,
      });
      onStarted({
        id,
        route_code: route,
        mode,
        slot_time: slot ? slot.toISOString() : null,
        status: 'waiting',
        pool_group_id: null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={['top']}>
      <ScreenHeader title="Auto Pool" subtitle="Share an auto" />
      <ScrollView contentContainerClassName="px-6 pt-2 pb-28 gap-5">
        {notice ? <Text className="text-danger text-sm">{notice}</Text> : null}

        <View className="flex-row gap-2">
          <Chip label="Right now" selected={mode === 'now'} onPress={() => setMode('now')} />
          <Chip label="Scheduled" selected={mode === 'scheduled'} onPress={() => setMode('scheduled')} />
        </View>

        <View className="gap-2">
          <Text className="text-sm text-muted">Route</Text>
          <View className="gap-2">
            {PRESET_ROUTES.map((r) => (
              <Pressable key={r.code} onPress={() => setRoute(r.code)} accessibilityRole="button">
                <View
                  className={`bg-surface rounded-2xl p-4 border ${
                    route === r.code ? 'border-accent' : 'border-surface2'
                  }`}
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="text-text text-base font-semibold">{r.label}</Text>
                    {/* Fare estimate hidden until pricing is reworked (#7). */}
                  </View>
                </View>
              </Pressable>
            ))}
          </View>
        </View>

        {mode === 'scheduled' ? (
          <View className="gap-2">
            <Text className="text-sm text-muted">Time slot</Text>
            <View className="flex-row flex-wrap gap-2">
              {slots.map((s) => (
                <Chip
                  key={s.toISOString()}
                  label={formatDepart(s)}
                  selected={slot?.getTime() === s.getTime()}
                  onPress={() => setSlot(s)}
                />
              ))}
            </View>
          </View>
        ) : null}

        {error ? <Text className="text-danger text-sm">{error}</Text> : null}

        <Button label={mode === 'now' ? 'Find a pool now' : 'Join this slot'} loading={busy} onPress={start} />
      </ScrollView>
    </Screen>
  );
}
