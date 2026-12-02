import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import * as WakeAlarm from '../../modules/wake-alarm';
import { evaluateFix, profileFor, PROFILE_SETTINGS, type Fix, type TrackingProfile } from './evaluate';
import { formatDistance } from './geo';
import {
  getAlarms,
  getTrackingState,
  mutateAlarms,
  patchTrackingState,
  type Alarm,
} from './store';

export const LOCATION_TASK = 'wakepoint-location';
export const GEOFENCE_TASK = 'wakepoint-geofence';
export const RINGING_DEEP_LINK = 'wakepoint://ringing';
export const TEST_ALARM_ID = 'test';

const ACCURACY = {
  balanced: Location.Accuracy.Balanced,
  high: Location.Accuracy.High,
  navigation: Location.Accuracy.BestForNavigation,
} as const;

const isWatching = (a: Alarm) => a.status === 'active';

// ------------------------------------------------------------------ location handling

/** Called by the background location task with one or more new fixes. */
export async function handleFixes(fixes: Fix[]): Promise<void> {
  if (fixes.length === 0) return;
  const sorted = [...fixes].sort((a, b) => a.timestamp - b.timestamp);
  let { lastFix } = await getTrackingState();
  const triggered: { alarm: Alarm; distance: number }[] = [];

  await mutateAlarms((alarms) =>
    alarms.map((alarm) => {
      if (!isWatching(alarm)) return alarm;
      let prev = lastFix;
      let distance = alarm.lastDistanceMeters;
      for (const fix of sorted) {
        const r = evaluateFix(alarm.place, alarm.radiusMeters, prev, fix);
        distance = r.distance;
        prev = fix;
        if (r.trigger) {
          triggered.push({ alarm, distance });
          return { ...alarm, status: 'ringing', triggeredAt: Date.now(), lastDistanceMeters: distance, lastUpdateAt: fix.timestamp };
        }
      }
      return { ...alarm, lastDistanceMeters: distance, lastUpdateAt: sorted[sorted.length - 1].timestamp };
    }),
  );

  lastFix = sorted[sorted.length - 1];
  await patchTrackingState({ lastFix });

  if (triggered.length > 0) {
    triggered.sort((a, b) => a.distance - b.distance);
    await ring(triggered[0].alarm, triggered[0].distance);
  }
  await syncTracking();
}

/** Backup path: the OS told us we entered a geofence (works even if the app was terminated on iOS). */
export async function handleGeofenceEnter(alarmId: string): Promise<void> {
  let hit: Alarm | undefined;
  await mutateAlarms((alarms) =>
    alarms.map((a) => {
      if (a.id !== alarmId || !isWatching(a)) return a;
      hit = { ...a, status: 'ringing', triggeredAt: Date.now() };
      return hit;
    }),
  );
  if (hit) {
    await ring(hit, hit.radiusMeters);
    await syncTracking();
  }
}

// ------------------------------------------------------------------ ringing

export async function ring(alarm: Alarm, distance: number): Promise<void> {
  const title = `Wake up! ${alarm.place.name} is close`;
  const body = `You're ${formatDistance(distance)} from ${alarm.place.name}.`;
  let nativeOk = true;
  try {
    await WakeAlarm.start({ alarmId: alarm.id, title, body, deepLink: RINGING_DEEP_LINK });
  } catch (e) {
    console.warn('[WakePoint] native alarm failed, falling back to notification sound', e);
    nativeOk = false;
  }

  // Android: the native module already posted a full-screen notification.
  // iOS: show a lock-screen notification; it only carries sound if native playback failed.
  if (Platform.OS === 'ios' || !nativeOk) {
    await Notifications.scheduleNotificationAsync({
      identifier: `alarm-${alarm.id}`,
      content: {
        title,
        body,
        sound: nativeOk ? false : 'wakepoint_alarm.wav',
        interruptionLevel: 'timeSensitive',
        data: { url: RINGING_DEEP_LINK },
      },
      trigger: null,
    }).catch(() => undefined);
  }
}

/** "I'm awake": stop sound/vibration and retire every ringing alarm. */
export async function stopRinging(): Promise<void> {
  await WakeAlarm.stop();
  await markRingingDone();
  await Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

export async function markRingingDone(): Promise<void> {
  await mutateAlarms((alarms) =>
    alarms.map((a) => (a.status === 'ringing' ? { ...a, status: 'done' } : a)),
  );
  await syncTracking();
}

/** Plays the alarm so the user can check volume and headphone routing. */
export async function testAlarm(): Promise<void> {
  await WakeAlarm.start({
    alarmId: TEST_ALARM_ID,
    title: 'WakePoint test alarm',
    body: 'This is how your alarm will sound.',
    deepLink: RINGING_DEEP_LINK,
  });
}

/** App came to the foreground: fix up state if the alarm was stopped while JS wasn't running. */
export async function reconcileRingingState(): Promise<boolean> {
  const nativeRinging = WakeAlarm.isRinging();
  const alarms = await getAlarms();
  const anyRinging = alarms.some((a) => a.status === 'ringing');
  if (anyRinging && !nativeRinging) {
    await markRingingDone();
    return false;
  }
  return nativeRinging;
}

// ------------------------------------------------------------------ tracking lifecycle

function trackingOptions(profile: TrackingProfile, alarms: Alarm[]): Location.LocationTaskOptions {
  const s = PROFILE_SETTINGS[profile];
  const watching = alarms.filter(isWatching);
  const names = watching.map((a) => a.place.name).join(', ');
  return {
    accuracy: ACCURACY[s.accuracy],
    distanceInterval: s.distanceInterval,
    timeInterval: s.timeInterval, // Android only
    activityType: Location.ActivityType.OtherNavigation,
    pausesUpdatesAutomatically: false, // a stopped train must not pause tracking
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'WakePoint is watching your trip',
      notificationBody: watching.length ? `Alarm for ${names}` : 'Alarm ringing',
      notificationColor: '#7C9CFF',
      killServiceOnDestroy: false,
    },
  };
}

/**
 * Start, retune or stop location updates to match the alarms.
 * Keeps running while an alarm rings so the Android process (and the sound) stays alive.
 */
export async function syncTracking(): Promise<void> {
  const alarms = await getAlarms();
  const watching = alarms.filter(isWatching);
  const keepAlive = watching.length > 0 || alarms.some((a) => a.status === 'ringing');
  const state = await getTrackingState();

  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (!keepAlive) {
    if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
    await stopGeofences();
    await patchTrackingState({ profile: null, lastFix: null, geofenceKey: null });
    return;
  }

  const untilRing = watching.length
    ? Math.min(...watching.map((a) => (a.lastDistanceMeters ?? Infinity) - a.radiusMeters))
    : Infinity;
  const profile = watching.length ? profileFor(untilRing) : 'far';

  if (!started || state.profile !== profile) {
    // Calling start again with the same task name replaces the options.
    await Location.startLocationUpdatesAsync(LOCATION_TASK, trackingOptions(profile, alarms));
    await patchTrackingState({ profile });
  }

  const geofenceKey = watching.map((a) => `${a.id}:${a.radiusMeters}`).sort().join('|');
  if (geofenceKey !== state.geofenceKey) {
    if (watching.length) {
      // iOS allows 20 monitored regions per app; keep the nearest ones.
      const regions = [...watching]
        .sort((a, b) => (a.lastDistanceMeters ?? Infinity) - (b.lastDistanceMeters ?? Infinity))
        .slice(0, 20)
        .map((a) => ({
          identifier: a.id,
          latitude: a.place.latitude,
          longitude: a.place.longitude,
          radius: a.radiusMeters,
          notifyOnEnter: true,
          notifyOnExit: false,
        }));
      await Location.startGeofencingAsync(GEOFENCE_TASK, regions).catch((e) =>
        console.warn('[WakePoint] geofencing unavailable', e),
      );
    } else {
      await stopGeofences();
    }
    await patchTrackingState({ geofenceKey });
  }
}

async function stopGeofences() {
  if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK).catch(() => false)) {
    await Location.stopGeofencingAsync(GEOFENCE_TASK).catch(() => undefined);
  }
}
