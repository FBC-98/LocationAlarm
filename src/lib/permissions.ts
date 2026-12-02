import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Alert, Linking, Platform } from 'react-native';
import * as WakeAlarm from '../../modules/wake-alarm';
import { acceptDisclosure, hasAcceptedDisclosure } from './store';

function ask(title: string, message: string, ok: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, onPress: () => resolve(true) },
    ]),
  );
}

/**
 * Prominent disclosure shown before the background-location prompt.
 * Google Play requires this; it also makes the "Always allow" request make sense on iOS.
 */
async function disclosure(): Promise<boolean> {
  if (await hasAcceptedDisclosure()) return true;
  const ok = await ask(
    'Location in the background',
    'WakePoint uses your location in the background, even when the app is closed or the screen is ' +
      'locked, so it can wake you up when you get close to your destination. Your location stays on ' +
      'your phone and is only used while an alarm is set.',
    'Continue',
  );
  if (ok) await acceptDisclosure();
  return ok;
}

const backgroundHelp = Platform.select({
  ios: 'Open Settings → Location and choose "Always", so WakePoint can wake you with the screen locked.',
  default: 'Open Settings → Permissions → Location and choose "Allow all the time".',
});

/** Ask for everything an alarm needs. Returns false if the alarm can't work. */
export async function ensureAlarmPermissions(): Promise<boolean> {
  if (!(await disclosure())) return false;

  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    Alert.alert('Location needed', 'WakePoint needs your location to know when you are close.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
    return false;
  }

  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    Alert.alert('Allow location all the time', backgroundHelp, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
    return false;
  }

  // Notifications are not strictly required (the sound is played natively), but they
  // show the alarm on the lock screen and are required for the Android 13+ alarm screen.
  await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  }).catch(() => undefined);

  if (Platform.OS === 'android' && !WakeAlarm.canUseFullScreenIntent()) {
    const open = await ask(
      'Show alarm on lock screen',
      'Allow WakePoint to show full-screen alarms so the alarm screen appears even when your phone is locked.',
      'Open Settings',
    );
    if (open) await WakeAlarm.openFullScreenIntentSettings();
  }
  return true;
}
