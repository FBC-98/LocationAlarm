import * as Location from 'expo-location';
import type { LatLng } from './geo';
import type { Place } from './store';

/**
 * Address / station search.
 *
 * Primary: Photon (OpenStreetMap data, no API key, good at partial "search as you type" input).
 * The public komoot instance is fine for development and light use; before a large launch,
 * self-host Photon or point this at a paid provider and keep the same response shape.
 *
 * Fallback: the phone's built-in geocoder (Apple / Google), which returns coordinates only.
 */
const PHOTON_URL = 'https://photon.komoot.io/api/';

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    district?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
};

const uniqueJoin = (parts: (string | undefined)[]) =>
  parts.filter((p, i, all): p is string => !!p && all.indexOf(p) === i).join(', ');

function toPlace(f: PhotonFeature): Place | null {
  const p = f.properties;
  const [longitude, latitude] = f.geometry.coordinates;
  const street = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : undefined;
  const name = p.name ?? street;
  if (!name) return null;
  return {
    id: `osm:${p.osm_type ?? ''}${p.osm_id ?? `${latitude},${longitude}`}`,
    name,
    subtitle: uniqueJoin([p.name ? street : undefined, p.district, p.city, p.state, p.country]) || undefined,
    latitude,
    longitude,
  };
}

export async function searchPlaces(query: string, near?: LatLng | null, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const params = new URLSearchParams({ q, limit: '10' });
  if (near) {
    params.set('lat', near.latitude.toFixed(4));
    params.set('lon', near.longitude.toFixed(4));
  }

  try {
    const res = await fetch(`${PHOTON_URL}?${params}`, {
      signal,
      headers: { Accept: 'application/json', 'User-Agent': 'WakePoint/1.0' },
    });
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    const json = (await res.json()) as { features?: PhotonFeature[] };
    const seen = new Set<string>();
    return (json.features ?? [])
      .map(toPlace)
      .filter((p): p is Place => !!p && !seen.has(p.id) && !!seen.add(p.id));
  } catch (e) {
    if (signal?.aborted) throw e;
    // Network/provider trouble: fall back to the OS geocoder.
    const results = await Location.geocodeAsync(q).catch(() => []);
    return results.slice(0, 5).map((r, i) => ({
      id: `os:${r.latitude.toFixed(5)},${r.longitude.toFixed(5)}`,
      name: i === 0 ? q : `${q} (${i + 1})`,
      subtitle: `${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`,
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  }
}
