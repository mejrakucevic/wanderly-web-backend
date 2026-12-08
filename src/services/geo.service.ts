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

// ---- City search (same as the app's GET /api/places/search) ------------------------------------

export type CityResult = { place_id: string; name: string; country_code: string; region: string | null; latitude: number; longitude: number };
type CityFeature = {
  properties?: { osm_type?: string; osm_id?: number; name?: string; state?: string; county?: string; countrycode?: string };
  geometry?: { coordinates?: [number, number] };
};
export type CityProvider = (params: URLSearchParams) => Promise<{ features?: CityFeature[] }>;

const photonCities: CityProvider = async (params) => {
  const response = await fetch(`${PHOTON}?${params}`, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json', 'User-Agent': 'Wanderly/0.1 (student travel app)' },
  });
  if (!response.ok) throw new Error(`Photon answered ${response.status}`);
  return response.json() as Promise<{ features?: CityFeature[] }>;
};

let cityProvider: CityProvider = photonCities;
/** Tests replace the network call with fixed Photon answers. */
export function setCityProvider(next: CityProvider | null) {
  cityProvider = next ?? photonCities;
}

/** Photon features → at most 10 cities in `country`, each OpenStreetMap place once. */
export function citiesFromPhoton(features: CityFeature[], country?: string): CityResult[] {
  const seen = new Set<string>();
  const cities: CityResult[] = [];
  for (const { properties: p = {}, geometry } of features) {
    const [lng, lat] = geometry?.coordinates ?? [];
    if (!p.name || !p.osm_type || !p.osm_id || !p.countrycode || typeof lat !== 'number' || typeof lng !== 'number') continue;
    const code = p.countrycode.toUpperCase();
    const placeId = `${p.osm_type}${p.osm_id}`;
    if ((country && code !== country) || !/^[NWR][0-9]{1,15}$/.test(placeId) || seen.has(placeId)) continue;
    seen.add(placeId);
    cities.push({ place_id: placeId, name: p.name, country_code: code, region: p.state ?? p.county ?? null, latitude: lat, longitude: lng });
  }
  return cities.slice(0, 10);
}

/**
 * Cities and towns for the search text, limited to `country` and ranked near `lat`/`lon` (the app
 * sends the country's capital). Only the text and those coordinates leave the server; results are
 * cached for a day.
 */
export async function searchCities({ q, country, lat, lon }: { q: string; country?: string; lat?: number; lon?: number }) {
  const key = `city|${q.toLowerCase().replace(/\s+/g, ' ')}|${country ?? '-'}|${lat?.toFixed(1) ?? '-'},${lon?.toFixed(1) ?? '-'}`;
  const cached = await GeocodeCache.findById(key).lean();
  if (cached) return cached.results as CityResult[];

  const params = new URLSearchParams({ q, limit: '20', lang: 'en' });
  params.append('osm_tag', 'place:city');
  params.append('osm_tag', 'place:town');
  if (lat !== undefined && lon !== undefined) {
    params.set('lat', String(lat));
    params.set('lon', String(lon));
  }
  let features: CityFeature[];
  try {
    features = (await cityProvider(params)).features ?? [];
  } catch {
    throw new ApiError(503, 'City search is temporarily unavailable. Please try again.');
  }
  const results = citiesFromPhoton(features, country);
  await GeocodeCache.updateOne({ _id: key }, { $set: { results, expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000) } }, { upsert: true });
  return results;
}
