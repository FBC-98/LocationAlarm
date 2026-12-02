/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestApproachMeters, distanceMeters, formatDistance } from '../src/lib/geo.ts';
import { evaluateFix, profileFor, type Fix } from '../src/lib/evaluate.ts';

// Stockholm City station (approx.)
const STOCKHOLM_CITY = { latitude: 59.3313, longitude: 18.0582 };
// Points along the line south of Stockholm (roughly due south, ~1.11 km per 0.01°)
const south = (km: number, t = 0, accuracy: number | null = 20): Fix => ({
  latitude: STOCKHOLM_CITY.latitude - km / 111.2,
  longitude: STOCKHOLM_CITY.longitude,
  accuracy,
  timestamp: t,
});
const north = (km: number, t = 0): Fix => ({ ...south(-km, t) });

test('distance: Stockholm to Uppsala is ~64 km', () => {
  const d = distanceMeters(STOCKHOLM_CITY, { latitude: 59.8586, longitude: 17.6389 });
  assert.ok(d > 62_000 && d < 67_000, `got ${d}`);
});

test('distance helper matches the synthetic track', () => {
  assert.ok(Math.abs(distanceMeters(south(5), STOCKHOLM_CITY) - 5000) < 30);
});

test('does not ring while still outside the radius', () => {
  const r = evaluateFix(STOCKHOLM_CITY, 2000, south(10, 0), south(3, 60));
  assert.equal(r.trigger, false);
  assert.ok(Math.abs(r.distance - 3000) < 30);
});

test('rings once inside the radius', () => {
  const r = evaluateFix(STOCKHOLM_CITY, 2000, south(3, 0), south(1.9, 60));
  assert.deepEqual([r.trigger, r.reason], [true, 'inside']);
});

test('rings on the very first fix if already inside', () => {
  assert.equal(evaluateFix(STOCKHOLM_CITY, 2000, null, south(0.5, 0)).trigger, true);
});

test('rings when a GPS gap skipped over the whole radius (tunnel)', () => {
  // 5 km south, then next fix 4 km north: never inside a 2 km radius, but passed through it.
  const r = evaluateFix(STOCKHOLM_CITY, 2000, south(5, 0), north(4, 300));
  assert.deepEqual([r.trigger, r.reason], [true, 'passed']);
});

test('no false "passed" when the track goes by at a distance', () => {
  // Parallel track 3 km east of the station.
  const eastOffset = 3 / (111.32 * Math.cos((59.33 * Math.PI) / 180));
  const prev = { ...south(5, 0), longitude: STOCKHOLM_CITY.longitude + eastOffset };
  const cur = { ...north(5, 300), longitude: STOCKHOLM_CITY.longitude + eastOffset };
  assert.equal(evaluateFix(STOCKHOLM_CITY, 2000, prev, cur).trigger, false);
  assert.ok(Math.abs(closestApproachMeters(prev, cur, STOCKHOLM_CITY) - 3000) < 50);
});

test('inaccurate fixes are not used for the "passed" check', () => {
  const r = evaluateFix(STOCKHOLM_CITY, 2000, south(5, 0, 3000), north(4, 300));
  assert.equal(r.trigger, false);
});

test('out-of-order fixes are not used for the "passed" check', () => {
  assert.equal(evaluateFix(STOCKHOLM_CITY, 2000, south(5, 300), north(4, 0)).trigger, false);
});

test('profiles get more precise as the alarm gets closer', () => {
  assert.equal(profileFor(120_000), 'far');
  assert.equal(profileFor(30_000), 'mid');
  assert.equal(profileFor(5_000), 'near');
});

test('formatDistance', () => {
  assert.equal(formatDistance(843), '840 m');
  assert.equal(formatDistance(2049), '2.0 km');
  assert.equal(formatDistance(34_400), '34 km');
});
