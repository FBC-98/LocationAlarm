import { closestApproachMeters, distanceMeters, type LatLng } from './geo.ts';

export type Fix = LatLng & { accuracy?: number | null; timestamp: number };

export type TriggerResult = {
  trigger: boolean;
  distance: number;
  reason?: 'inside' | 'passed';
};

/** Fixes worse than this are not trusted for the "passed it during a GPS gap" check. */
const MAX_ACCURACY_FOR_PASS_CHECK_M = 1000;
/** Ignore gaps longer than this; the projection gets inaccurate and the data is suspect. */
const MAX_SEGMENT_FOR_PASS_CHECK_M = 100_000;

/**
 * Decide whether an alarm should ring for the newest location fix.
 *
 * Rings when inside the radius, or when the straight line between the previous and the
 * current fix passed through the radius (e.g. GPS was lost in a tunnel and the next fix
 * is already past the station).
 */
export function evaluateFix(
  target: LatLng,
  radiusMeters: number,
  prev: Fix | null,
  cur: Fix,
): TriggerResult {
  const distance = distanceMeters(cur, target);
  if (distance <= radiusMeters) return { trigger: true, distance, reason: 'inside' };

  if (prev && prev.timestamp < cur.timestamp) {
    const goodAccuracy = (f: Fix) => f.accuracy == null || f.accuracy <= MAX_ACCURACY_FOR_PASS_CHECK_M;
    const prevDistance = distanceMeters(prev, target);
    if (
      goodAccuracy(prev) &&
      goodAccuracy(cur) &&
      prevDistance > radiusMeters &&
      distanceMeters(prev, cur) <= MAX_SEGMENT_FOR_PASS_CHECK_M &&
      closestApproachMeters(prev, cur, target) <= radiusMeters
    ) {
      return { trigger: true, distance, reason: 'passed' };
    }
  }
  return { trigger: false, distance };
}

export type TrackingProfile = 'far' | 'mid' | 'near';

/**
 * How hard to work the GPS, based on how far the closest alarm is from ringing.
 * Far away we save battery; close by we want frequent, precise fixes.
 * At 200 km/h a train covers 10 km in 3 minutes, so 'near' starts well before that.
 */
export function profileFor(metersUntilRing: number): TrackingProfile {
  if (metersUntilRing > 50_000) return 'far';
  if (metersUntilRing > 12_000) return 'mid';
  return 'near';
}

export const PROFILE_SETTINGS: Record<
  TrackingProfile,
  { accuracy: 'balanced' | 'high' | 'navigation'; distanceInterval: number; timeInterval: number }
> = {
  far: { accuracy: 'balanced', distanceInterval: 1000, timeInterval: 60_000 },
  mid: { accuracy: 'high', distanceInterval: 250, timeInterval: 20_000 },
  near: { accuracy: 'navigation', distanceInterval: 50, timeInterval: 5_000 },
};
