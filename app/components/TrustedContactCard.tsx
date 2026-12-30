import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { UserRoundCheck } from 'lucide-react-native';
import { colors } from '../theme/tokens';
import type { TrustedContact } from '../lib/safety';
import { Button } from './Button';
import { Card } from './Card';
import { Input } from './Input';
import { Skeleton } from './Skeleton';

type Props = {
  contact: TrustedContact | null | undefined;
  onSave: (c: TrustedContact) => Promise<void>;
};

// Who gets the message in an emergency. Used on Profile and the Safety screen.
export function TrustedContactCard({ contact, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (contact === undefined) return <Skeleton height={72} radius={24} />;

  function edit() {
    setName(contact?.name ?? '');
    setPhone(contact?.phone ?? '');
    setError(null);
    setEditing(true);
  }

  async function save() {
    const number = phone.replace(/[\s()-]/g, '');
    if (!name.trim()) return setError('Enter their name.');
    if (!/^(\d{10}|\+\d{8,15})$/.test(number)) return setError('Enter a 10-digit number, or one starting with +.');
    try {
      await onSave({ name: name.trim(), phone: number });
      setEditing(false);
    } catch {
      setError("Couldn't save. Try again.");
    }
  }

  if (editing) {
    return (
      <Card className="gap-3">
        <Text className="text-text font-semibold">Trusted person</Text>
        <Input label="Name" value={name} onChangeText={setName} maxLength={40} />
        <Input label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={20} />
        {error ? <Text className="text-danger text-sm">{error}</Text> : null}
        <View className="flex-row gap-3">
          <Button label="Cancel" variant="secondary" className="flex-1" onPress={() => setEditing(false)} />
          <Button label="Save" className="flex-1" onPress={save} />
        </View>
      </Card>
    );
  }

  return (
    <Pressable onPress={edit} accessibilityRole="button" className="active:opacity-70">
      <Card className="flex-row items-center gap-3">
        <UserRoundCheck color={contact ? colors.success : colors.muted} size={22} />
        <View className="flex-1">
          <Text className="text-text font-semibold">
            {contact ? `Trusted person: ${contact.name}` : 'Add a trusted person'}
          </Text>
          <Text className="text-muted text-sm">
            {contact ? contact.phone : 'They get your ride details in an emergency. Saved only on this phone.'}
          </Text>
        </View>
        <Text className="text-accent text-sm font-medium">{contact ? 'Change' : 'Add'}</Text>
      </Card>
    </Pressable>
  );
}
