import 'react-native-url-polyfill/auto';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Unique Realtime channel topic. A stable name (e.g. `request-<id>`) collides
// when the same entity is subscribed twice — two screens at once, or a
// a screen re-running its subscribe effect during a navigation race. Supabase
// then throws "cannot add postgres_changes callbacks ... after subscribe()", an
// UNHANDLED error that crashes the app (Android relaunches it to home). A
// per-subscription suffix keeps every channel object distinct; the topic name
// is just a client-side id, so uniqueness doesn't affect the postgres filter.
let channelSeq = 0;
function channelTopic(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${channelSeq++}`;
}

// Realtime does not replay events missed while the socket was down, and the OS
// drops the socket when the phone sleeps. So `onChange` means "go re-read", and
// it also runs whenever we (re)connect or return to the foreground. Without
// that, a driver accepting while the passenger's phone was locked left them on
// "Asked drivers…" for good. Handlers must be safe to call at any time, and a
// failed background re-read leaves the screen exactly as it was.
export function subscribeRows(
  topic: string,
  on: { event: '*' | 'INSERT' | 'UPDATE'; table: string; filter: string },
  onChange: () => unknown
): () => void {
  const run = () => void Promise.resolve(onChange()).catch(() => {});
  const channel = supabase
    .channel(channelTopic(topic))
    // Cast: supabase-js overloads `on` per literal event name, not a union.
    .on('postgres_changes', { schema: 'public', ...on } as { event: '*'; schema: string }, run)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') run();
    });
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') run();
  });
  return () => {
    appState.remove();
    supabase.removeChannel(channel);
  };
}
