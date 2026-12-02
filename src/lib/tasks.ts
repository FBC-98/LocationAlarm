/**
 * Background task definitions. Imported from the app entry point (index.ts) so they are
 * registered before anything else runs, including when the OS launches the app in the
 * background just to deliver a location or geofence event.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as WakeAlarm from '../../modules/wake-alarm';
import { GEOFENCE_TASK, handleFixes, handleGeofenceEnter, LOCATION_TASK, markRingingDone } from './engine';

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations) return;
  try {
    await handleFixes(
      data.locations.map((l) => ({
        latitude: l.coords.latitude,
        longitude: l.coords.longitude,
        accuracy: l.coords.accuracy,
        timestamp: l.timestamp,
      })),
    );
  } catch (e) {
    console.warn('[WakePoint] location task failed', e);
  }
});

TaskManager.defineTask<{ eventType: Location.GeofencingEventType; region: Location.LocationRegion }>(
  GEOFENCE_TASK,
  async ({ data, error }) => {
    if (error || !data) return;
    if (data.eventType === Location.GeofencingEventType.Enter && data.region.identifier) {
      await handleGeofenceEnter(data.region.identifier).catch((e) =>
        console.warn('[WakePoint] geofence task failed', e),
      );
    }
  },
);

// "I'm awake" pressed on the Android notification while JS is alive in the background.
WakeAlarm.addStopListener(() => {
  markRingingDone().catch(() => undefined);
});
