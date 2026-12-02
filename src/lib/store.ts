import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Fix, TrackingProfile } from './evaluate';

export type Place = {
  id: string;
  name: string;
  subtitle?: string;
  latitude: number;
  longitude: number;
};

/**
 * active  - watching location, will ring
 * ringing - currently ringing
 * done    - rang and was dismissed
 * off     - paused by the user
 */
export type AlarmStatus = 'active' | 'ringing' | 'done' | 'off';

export type Alarm = {
  id: string;
  place: Place;
  radiusMeters: number;
  status: AlarmStatus;
  createdAt: number;
  lastDistanceMeters?: number;
  lastUpdateAt?: number;
  triggeredAt?: number;
};

export type TrackingState = {
  lastFix: Fix | null;
  profile: TrackingProfile | null;
  /** Sorted alarm ids currently registered as geofences, to avoid needless re-registration. */
  geofenceKey: string | null;
};

const KEYS = {
  alarms: 'wakepoint.alarms.v1',
  favorites: 'wakepoint.favorites.v1',
  tracking: 'wakepoint.tracking.v1',
  disclosureAccepted: 'wakepoint.disclosure.v1',
};

// --- change notifications (UI and background task share one JS runtime while the app is alive)

type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const emit = () => listeners.forEach((l) => l());

// --- serialise read-modify-write cycles so the UI and the location task don't clobber each other

let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

// --- alarms

export const getAlarms = () => readJson<Alarm[]>(KEYS.alarms, []);

/** Atomically transform the alarm list. Returns the new list. */
export function mutateAlarms(fn: (alarms: Alarm[]) => Alarm[]): Promise<Alarm[]> {
  return locked(async () => {
    const next = fn(await getAlarms());
    await AsyncStorage.setItem(KEYS.alarms, JSON.stringify(next));
    emit();
    return next;
  });
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function addAlarm(place: Place, radiusMeters: number, distanceNow?: number) {
  const alarm: Alarm = {
    id: newId(),
    place,
    radiusMeters,
    status: 'active',
    createdAt: Date.now(),
    lastDistanceMeters: distanceNow,
    lastUpdateAt: distanceNow != null ? Date.now() : undefined,
  };
  return mutateAlarms((alarms) => [alarm, ...alarms]).then(() => alarm);
}

export function updateAlarm(id: string, patch: Partial<Alarm>) {
  return mutateAlarms((alarms) => alarms.map((a) => (a.id === id ? { ...a, ...patch } : a)));
}

export function removeAlarm(id: string) {
  return mutateAlarms((alarms) => alarms.filter((a) => a.id !== id));
}

// --- favorites

export const getFavorites = () => readJson<Place[]>(KEYS.favorites, []);

export function toggleFavorite(place: Place): Promise<Place[]> {
  return locked(async () => {
    const favs = await getFavorites();
    const exists = favs.some((f) => f.id === place.id);
    const next = exists ? favs.filter((f) => f.id !== place.id) : [place, ...favs];
    await AsyncStorage.setItem(KEYS.favorites, JSON.stringify(next));
    emit();
    return next;
  });
}

// --- tracking bookkeeping

export const getTrackingState = () =>
  readJson<TrackingState>(KEYS.tracking, { lastFix: null, profile: null, geofenceKey: null });

export function patchTrackingState(patch: Partial<TrackingState>) {
  return locked(async () => {
    const next = { ...(await getTrackingState()), ...patch };
    await AsyncStorage.setItem(KEYS.tracking, JSON.stringify(next));
    return next;
  });
}

// --- one-time background-location disclosure (required by Google Play)

export const hasAcceptedDisclosure = async () =>
  (await AsyncStorage.getItem(KEYS.disclosureAccepted)) === '1';
export const acceptDisclosure = () => AsyncStorage.setItem(KEYS.disclosureAccepted, '1');
