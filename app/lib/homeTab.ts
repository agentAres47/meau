import AsyncStorage from '@react-native-async-storage/async-storage';

export type HomeTab = 'driver' | 'passenger' | 'autopool';

const HOME_TABS = new Set<HomeTab>(['driver', 'passenger', 'autopool']);

function storageKey(profileId: string) {
  return `@meaau:last-home-tab:${profileId}`;
}

export function isHomeTab(value: string): value is HomeTab {
  return HOME_TABS.has(value as HomeTab);
}

export async function saveLastHomeTab(profileId: string, tab: HomeTab): Promise<void> {
  await AsyncStorage.setItem(storageKey(profileId), tab);
}

export async function getLastHomeTabHref(profileId: string): Promise<`/(tabs)/${HomeTab}`> {
  const stored = await AsyncStorage.getItem(storageKey(profileId));
  const tab: HomeTab = stored && isHomeTab(stored) ? stored : 'passenger';
  return `/(tabs)/${tab}`;
}
