import { GeocodeCache } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { PlaceSearch } from '../validators/place.validator.js';

/**
 * Place search for pinning plan items and diary entries on the map.
 * Uses Photon (https://photon.komoot.io): free, no API key, OpenStreetMap data, made for
 * search-as-you-type. Results are cached in MongoDB for a week; the site should still wait
 * until the user stops typing (debounce) before searching.
 */
export type PlaceResult = {
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  country_code: string | null;
  provider_id: string;
  /** What kind of place, e.g. "hotel", "museum", "city". */
  kind: string | null;
};
export type GeoProvider = (query: PlaceSearch) => Promise<PlaceResult[]>;

const PHOTON = 'https://photon.komoot.io/api/';
const CACHE_DAYS = 7;

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | number | undefined>;
};

/** Turns one Photon (GeoJSON) result into a place: a short name plus a readable address. */
export function fromPhoton(feature: PhotonFeature): PlaceResult | null {
  const p = feature.properties ?? {};
  const [lng, lat] = feature.geometry?.coordinates ?? [];
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  const text = (key: string) => (typeof p[key] === 'string' && p[key] ? String(p[key]) : null);
  const street = [text('street'), text('housenumber')].filter(Boolean).join(' ') || null;
  const city = text('city') ?? text('town') ?? text('village');
  const name = text('name') ?? street ?? city ?? text('state') ?? text('country');
  if (!name) return null;
  // Address parts that don't repeat the name: "Rua do Salvador 2b, Lisbon, Portugal".
  const parts = [street, city, text('state'), text('country')]
    .filter((part): part is string => Boolean(part) && part !== name);
  const unique = [...new Set(parts)];
  const country = text('countrycode')?.toUpperCase() ?? null;
  return {
    name: name.slice(0, 200),
    address: unique.length ? unique.join(', ').slice(0, 300) : null,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    country_code: country && /^[A-Z]{2}$/.test(country) ? country : null,
    provider_id: `osm:${p.osm_type ?? ''}${p.osm_id ?? `${lat},${lng}`}`.slice(0, 100),
    kind: text('osm_value') ?? text('type'),
  };
}

const photon: GeoProvider = async ({ q, lat, lng, limit }) => {
  const url = new URL(PHOTON);
  url.searchParams.set('q', q);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('lang', 'en'); // Photon supports en, de, fr and local names ("default") only
  if (lat !== undefined && lng !== undefined) {
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json', 'User-Agent': 'wanderly-web-backend' },
  });
  if (!response.ok) throw new Error(`Photon answered ${response.status}`);
  const body = (await response.json()) as { features?: PhotonFeature[] };
  const seen = new Set<string>();
  return (body.features ?? []).map(fromPhoton).filter((place): place is PlaceResult => {
    if (!place || seen.has(place.provider_id)) return false;
    seen.add(place.provider_id);
    return true;
  });
};

let provider: GeoProvider = photon;
/** Tests replace the network call with fixed results. */
export function setGeoProvider(next: GeoProvider | null) {
  provider = next ?? photon;
}

/** Cache key: the query in lower case with single spaces, plus the bias point rounded to ~10 km. */
function cacheKey({ q, lat, lng, limit }: PlaceSearch) {
  const bias = lat !== undefined && lng !== undefined ? `${lat.toFixed(1)},${lng.toFixed(1)}` : '-';
  return `${q.toLowerCase().replace(/\s+/g, ' ')}|${bias}|${limit}`;
}

export async function searchPlaces(query: PlaceSearch): Promise<PlaceResult[]> {
  const key = cacheKey(query);
  const cached = await GeocodeCache.findById(key).lean();
  if (cached) return cached.results as PlaceResult[];

  let results: PlaceResult[];
  try {
    results = await provider(query);
  } catch {
    throw new ApiError(503, 'Place search is temporarily unavailable. You can still save the item without a place.');
  }
  await GeocodeCache.updateOne(
    { _id: key },
    { $set: { results, expires_at: new Date(Date.now() + CACHE_DAYS * 24 * 60 * 60 * 1000) } },
    { upsert: true },
  );
  return results;
}
