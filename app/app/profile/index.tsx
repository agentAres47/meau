import { useCallback, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Alert } from '../../components/AppAlert';
import { router, useFocusEffect } from 'expo-router';
import { Screen } from '../../components/Screen';
import { ChevronLeft, ShieldCheck, Car, Clock, CircleAlert, History } from 'lucide-react-native';
import { colors } from '../../theme/tokens';
import { Avatar } from '../../components/Avatar';
import { Badge } from '../../components/Badge';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Skeleton } from '../../components/Skeleton';
import { useSession } from '../../store/session';
import { getDriverStatus, type DriverStatus } from '../../lib/driver';
import { deleteMyAccount } from '../../lib/account';
import { useTrustedContact } from '../../lib/safety';
import { TrustedContactCard } from '../../components/TrustedContactCard';

const ROLE_LABEL: Record<string, string> = {
  student: 'Student',
  faculty: 'Faculty',
  staff: 'Staff',
};

export default function Profile() {
  const profile = useSession((s) => s.profile);
  const signOut = useSession((s) => s.signOut);
  const [driver, setDriver] = useState<{ status: DriverStatus; reason: string | null } | null>(null);
  const [driverFailed, setDriverFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const trusted = useTrustedContact(profile?.id);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setDriverFailed(false);
      if (profile) {
        getDriverStatus(profile.id)
          .then((d) => alive && setDriver(d))
          .catch(() => alive && setDriverFailed(true));
      }
      return () => {
        alive = false;
      };
    }, [profile])
  );

  if (!profile) return null;

  async function onDelete() {
    setDeleting(true);
    try {
      await deleteMyAccount(profile!);
    } catch {
      setDeleting(false);
      Alert.alert('Account not deleted', 'Something went wrong. Check your connection and try again.');
      return;
    }
    await signOut(); // status flips to 'onboarding' -> welcome
  }

  function confirmDelete() {
    Alert.alert(
      'Delete your account?',
      "This permanently removes your profile, rides, chats and licence photo. Any ride you're in will be cancelled. This can't be undone.",
      [
        { text: 'Keep account', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: onDelete },
      ]
    );
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <View className="px-4 pt-2 pb-2 flex-row items-center">
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          className="w-10 h-10 -ml-2 items-center justify-center active:opacity-60"
        >
          <ChevronLeft color={colors.text} size={24} />
        </Pressable>
        <Text className="text-text text-base font-semibold">Profile</Text>
      </View>

      <KeyboardAwareScrollView
        contentContainerClassName="px-6 pt-4 pb-8 gap-5"
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        <View className="items-center gap-3">
          <Avatar name={profile.full_name || 'MeAau'} uri={profile.photo_url} size={88} />
          <View className="items-center gap-1">
            <Text className="text-text text-xl font-bold">{profile.full_name || 'Amity member'}</Text>
            <Text className="text-muted text-sm">{profile.amizone_id}</Text>
          </View>
          <View className="flex-row gap-2">
            {profile.verified_amity ? <Badge label="Verified Amity" tone="accent" /> : null}
            <Badge label={ROLE_LABEL[profile.role] ?? profile.role} tone="muted" />
          </View>
        </View>

        <Card className="gap-3">
          <Text className="text-muted text-sm">Details</Text>
          <Row label="Phone" value={profile.phone ?? '—'} />
          {profile.batch ? <Row label="Batch" value={profile.batch} /> : null}
          {profile.department ? <Row label="Department" value={profile.department} /> : null}
        </Card>

        <DriverSection isVerified={profile.is_driver_verified} driver={driver} failed={driverFailed} />

        <TrustedContactCard contact={trusted.contact} onSave={trusted.save} />

        <Pressable
          onPress={() => router.push('/profile/history')}
          accessibilityRole="button"
          className="active:opacity-70"
        >
          <Card className="flex-row items-center gap-3">
            <History color={colors.muted} size={20} />
            <Text className="text-text font-semibold flex-1">Ride history</Text>
          </Card>
        </Pressable>

        <Button label="Sign out" variant="secondary" disabled={deleting} onPress={signOut} />

        <Pressable
          onPress={confirmDelete}
          disabled={deleting}
          accessibilityRole="button"
          accessibilityState={{ busy: deleting, disabled: deleting }}
          className="py-4 items-center active:opacity-60"
        >
          <Text className="text-danger text-sm">{deleting ? 'Deleting your account…' : 'Delete account'}</Text>
        </Pressable>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between">
      <Text className="text-muted text-sm">{label}</Text>
      <Text className="text-text text-sm">{value}</Text>
    </View>
  );
}

function DriverSection({
  isVerified,
  driver,
  failed,
}: {
  isVerified: boolean;
  driver: { status: DriverStatus; reason: string | null } | null;
  failed: boolean;
}) {
  if (isVerified) {
    return (
      <Card className="flex-row items-center gap-3">
        <ShieldCheck color={colors.success} size={22} />
        <View className="flex-1">
          <Text className="text-text font-semibold">You're a verified driver</Text>
          <Text className="text-muted text-sm">Post rides from the Driver tab.</Text>
        </View>
      </Card>
    );
  }

  // Unknown is not "never applied": offering the form here would let someone
  // with a pending licence submit a second one.
  if (!driver) {
    return failed ? (
      <Card>
        <Text className="text-muted text-sm">
          Couldn't check your driver status. Reopen this page to try again.
        </Text>
      </Card>
    ) : (
      <Skeleton height={64} radius={24} />
    );
  }

  if (driver.status === 'pending') {
    return (
      <Card className="flex-row items-center gap-3">
        <Clock color={colors.accent} size={22} />
        <View className="flex-1">
          <Text className="text-text font-semibold">Licence under review</Text>
          <Text className="text-muted text-sm">Usually within a few hours.</Text>
        </View>
      </Card>
    );
  }

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Car color={colors.accent} size={22} />
        <View className="flex-1">
          <Text className="text-text font-semibold">Become a driver</Text>
          <Text className="text-muted text-sm">Verify your licence to offer rides.</Text>
        </View>
      </View>
      {driver?.status === 'rejected' ? (
        <View className="flex-row items-start gap-2">
          <CircleAlert color={colors.danger} size={16} />
          <Text className="text-danger text-sm flex-1">
            {driver.reason ? `Rejected: ${driver.reason}` : 'Your last submission was rejected.'}
          </Text>
        </View>
      ) : null}
      <Button
        label={driver?.status === 'rejected' ? 'Re-submit' : 'Become a driver'}
        onPress={() => router.push('/profile/become-driver')}
      />
    </Card>
  );
}
