import * as Notifications from 'expo-notifications';
import { router, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { reconcileRingingState, syncTracking } from '../lib/engine';
import { getAlarms, subscribe } from '../lib/store';
import { colors } from '../theme';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export default function RootLayout() {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    const openRingingIfNeeded = async () => {
      if (pathRef.current === '/ringing') return;
      if (await reconcileRingingState()) router.push('/ringing');
    };
    const onActive = () => {
      openRingingIfNeeded();
      syncTracking().catch((e) => console.warn('[WakePoint] sync failed', e));
    };

    onActive();
    const appState = AppState.addEventListener('change', (s) => s === 'active' && onActive());
    // An alarm can start ringing while the app is open on screen.
    const unsubscribe = subscribe(async () => {
      if (pathRef.current === '/ringing') return;
      const alarms = await getAlarms();
      if (alarms.some((a) => a.status === 'ringing')) router.push('/ringing');
    });
    const tap = Notifications.addNotificationResponseReceivedListener(() => openRingingIfNeeded());

    return () => {
      appState.remove();
      unsubscribe();
      tap.remove();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'WakePoint', headerLargeTitle: true }} />
        <Stack.Screen name="new" options={{ title: 'New alarm', presentation: 'modal' }} />
        <Stack.Screen
          name="ringing"
          options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
