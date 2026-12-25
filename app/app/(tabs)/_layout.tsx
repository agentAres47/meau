import { Tabs } from 'expo-router';
import { colors } from '../../theme/tokens';
import { TabBar } from '../../components/TabBar';

// Order = Driver | Passenger | Auto Pool. Onboarding lands on passenger.
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      // Keep React Navigation's native detaching enabled so an off-screen map
      // is removed from the native view hierarchy without unmounting its React
      // state. This is the stable Android path for heavyweight tab screens.
      detachInactiveScreens
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="driver" />
      <Tabs.Screen name="passenger" />
      <Tabs.Screen name="autopool" />
    </Tabs>
  );
}
