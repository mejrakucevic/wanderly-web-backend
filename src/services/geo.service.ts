import { GeocodeCache } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { getJson } from '../utils/external-fetch.js';
import type { PlaceSearch } from '../validators/place.validator.js';

/**
 * Place search for pinning plan items and diary entries on the map.
 * Uses Photon (https://photon.komoot.io): free, no API key, OpenStreetMap data, made for
 * search-as-you-type. Results are cached in MongoDB for a week; the site should still wait
 * until the user stops typing (debounce) before searching.
 *
 * Backup: when Photon is down, searches the user submits on purpose (Enter, `submit=1`) go to
 * Nominatim (https://nominatim.openstreetmap.org), the same OpenStreetMap data. Its usage policy
 * forbids search-as-you-type and allows at most one request a second, so it is never used while
 * typing, and requests from the whole server are spaced out (see nominatimTurn).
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
  photonDownUntil = 0;
}

// ---- Photon outages and the Nominatim backup ----------------------------------------------------

/** After Photon fails, it is skipped for a minute so typing doesn't wait for timeouts. */
const PHOTON_PAUSE_MS = 60_000;
let photonDownUntil = 0;
const photonIsDown = () => Date.now() < photonDownUntil;
const markPhotonDown = () => { photonDownUntil = Date.now() + PHOTON_PAUSE_MS; };

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_GAP_MS = 1100;
const NOMINATIM_MAX_WAIT_MS = 5000;
let nominatimNext = 0;

/** Waits for this server's next Nominatim slot (at most one request a second). */
async function nominatimTurn() {
  const now = Date.now();
  const wait = Math.max(0, nominatimNext - now);
  if (wait > NOMINATIM_MAX_WAIT_MS) throw new ApiError(503, 'Place search is busy right now. Please try again in a few seconds.');
  nominatimNext = Math.max(now, nominatimNext) + NOMINATIM_GAP_MS;
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
}

type NominatimPlace = {
  osm_type?: string; osm_id?: number; lat?: string; lon?: string; name?: string; display_name?: string;
  category?: string; type?: string; addresstype?: string;
  address?: Record<string, string | undefined>;
};
const OSM_TYPE: Record<string, string> = { node: 'N', way: 'W', relation: 'R' };

/** Turns one Nominatim (jsonv2) result into a place, in the same shape as Photon results. */
export function fromNominatim(place: NominatimPlace): PlaceResult | null {
  const lat = Number(place.lat);
  const lng = Number(place.lon);
  const type = OSM_TYPE[place.osm_type ?? ''];
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !type || !place.osm_id) return null;
  const a = place.address ?? {};
  const street = [a.road, a.house_number].filter(Boolean).join(' ') || null;
  const city = a.city ?? a.town ?? a.village ?? null;
  const name = place.name || street || city || place.display_name?.split(',')[0]?.trim();
  if (!name) return null;
  const parts = [street, city, a.state ?? null, a.country ?? null].filter((part): part is string => Boolean(part) && part !== name);
  const unique = [...new Set(parts)];
  const country = a.country_code?.toUpperCase() ?? null;
  return {
    name: name.slice(0, 200),
    address: unique.length ? unique.join(', ').slice(0, 300) : null,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    country_code: country && /^[A-Z]{2}$/.test(country) ? country : null,
    provider_id: `osm:${type}${place.osm_id}`,
    kind: place.type ?? place.addresstype ?? null,
  };
}

/** One Nominatim search; `extra` adds e.g. a country or a place type. */
async function nominatim(q: string, limit: number, extra: Record<string, string> = {}) {
  await nominatimTurn();
  const params = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: String(limit), 'accept-language': 'en', ...extra });
  try {
    return (await getJson<NominatimPlace[]>(`${NOMINATIM}?${params}`, 3600)) ?? [];
  } catch {
    throw new ApiError(503, 'Place search is unavailable right now. Please try again later.');
  }
}

/** Nominatim's ranking hint around a point (about ±1°), not a hard limit. */
function viewbox(lat?: number, lng?: number): Record<string, string> {
  if (lat === undefined || lng === undefined) return {};
  return { viewbox: [lng - 1, lat + 1, lng + 1, lat - 1].map((n) => n.toFixed(3)).join(',') };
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

  let results: PlaceResult[] | null = null;
  if (!photonIsDown()) {
    try {
      results = await provider(query);
    } catch {
      markPhotonDown();
    }
  }
  if (!results) {
    if (!query.submit) throw new ApiError(503, 'Live place search is unavailable right now. Press Enter to search, or save without a place.');
    const seen = new Set<string>();
    results = (await nominatim(query.q, query.limit, viewbox(query.lat, query.lng))).map(fromNominatim).filter((place): place is PlaceResult => {
      if (!place || seen.has(place.provider_id)) return false;
      seen.add(place.provider_id);
      return true;
    });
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
  photonDownUntil = 0;
}

const CITY_TYPES = new Set(['city', 'town']);

/** Nominatim results → cities and towns in `country` (the backup for city search). */
export function citiesFromNominatim(places: NominatimPlace[], country?: string): CityResult[] {
  const seen = new Set<string>();
  const cities: CityResult[] = [];
  for (const place of places) {
    const type = OSM_TYPE[place.osm_type ?? ''];
    const code = place.address?.country_code?.toUpperCase();
    const lat = Number(place.lat);
    const lng = Number(place.lon);
    if (!type || !place.osm_id || !place.name || !code || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (!CITY_TYPES.has(place.addresstype ?? place.type ?? '')) continue;
    const placeId = `${type}${place.osm_id}`;
    if ((country && code !== country) || seen.has(placeId)) continue;
    seen.add(placeId);
    cities.push({ place_id: placeId, name: place.name, country_code: code, region: place.address?.state ?? place.address?.county ?? null, latitude: lat, longitude: lng });
  }
  return cities.slice(0, 10);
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
export async function searchCities({ q, country, lat, lon, submit = false }: { q: string; country?: string; lat?: number; lon?: number; submit?: boolean }) {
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
  let results: CityResult[] | null = null;
  if (!photonIsDown()) {
    try {
      results = citiesFromPhoton((await cityProvider(params)).features ?? [], country);
    } catch {
      markPhotonDown();
    }
  }
  if (!results) {
    if (!submit) throw new ApiError(503, 'Live city search is unavailable right now. Press Enter to search.');
    const extra: Record<string, string> = { featureType: 'settlement', ...viewbox(lat, lon) };
    if (country) extra.countrycodes = country.toLowerCase();
    results = citiesFromNominatim(await nominatim(q, 20, extra), country);
  }
  await GeocodeCache.updateOne({ _id: key }, { $set: { results, expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000) } }, { upsert: true });
  return results;
}
