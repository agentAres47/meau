import { supabase } from './supabase';
import { forgetTrustedContact } from './safety';
import type { Profile } from '../store/session';

// Removes files and fails if any survive: remove() reports no error for a file
// it was not allowed to delete, so check whether we can still open it.
async function removeFiles(bucket: 'licences' | 'avatars', paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const store = supabase.storage.from(bucket);
  const { data, error } = await store.remove(paths);
  if (error) throw error;
  const removed = new Set(data.map((f) => f.name));
  for (const path of paths.filter((p) => !removed.has(p))) {
    const { data: stillThere } = await store.createSignedUrl(path, 60);
    if (stillThere) throw new Error('file_not_removed');
  }
}

// Permanently deletes the signed-in user. Files go first: SQL can't delete them,
// and once the account is gone we no longer know which were theirs. Every step
// can be repeated, so a failure part-way is fixed by trying again.
export async function deleteMyAccount(profile: Profile): Promise<void> {
  const { data: licences, error: licenceError } = await supabase
    .from('driver_verifications')
    .select('licence_image_url')
    .eq('profile_id', profile.id);
  if (licenceError) throw licenceError;

  await removeFiles('licences', licences.map((l) => l.licence_image_url as string));
  const photo = profile.photo_url?.split('/avatars/')[1];
  await removeFiles('avatars', photo ? [photo] : []);

  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  await forgetTrustedContact(profile.id).catch(() => {});
}
