import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../dist/app.js';
import { connectDatabase, disconnectDatabase } from '../dist/config/database.js';
import { setRateProvider } from '../dist/services/fx.service.js';
import { clearExternalCache, setExternalFetch } from '../dist/utils/external-fetch.js';
import { citiesFromPhoton, fromPhoton, setCityProvider, setGeoProvider } from '../dist/services/geo.service.js';
import { Activity, Checklist, City, Country, DiaryPhoto, DiaryEntry, Expense, Location, Profile, ShareLink, Trip, TripInvite, TripMember, User } from '../dist/models/index.js';

// A throwaway database on the local MongoDB server; it is dropped when the tests finish.
const MONGODB_URI = process.env.MONGODB_TEST_URI ?? `mongodb://127.0.0.1:27017/wanderly_test_${process.pid}`;
const auth = { jwtSecret: 'test-secret-that-is-at-least-32-characters-long', jwtExpiresIn: '1h' };
const missingId = new mongoose.Types.ObjectId().toString();

test('HTTP API: JWT auth, ownership and input validation on MongoDB', async (t) => {
  await connectDatabase(MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await connectDatabase(MONGODB_URI); // recreate indexes after the drop

  // Bob's data is inserted directly; Alice uses the API. Alice must never see or change Bob's rows.
  const bob = await User.create({ email: 'bob@example.com', password_hash: 'not-a-real-hash' });
  const bobTrip = await Trip.create({ user_id: bob._id, title: 'Vienna', destination: 'Vienna', start_date: '2027-06-01', end_date: '2027-06-07' });
  const bobLocation = await Location.create({ user_id: bob._id, name: 'Prater', latitude: 48.2, longitude: 16.4 });
  const bobEntry = await DiaryEntry.create({ user_id: bob._id, trip_id: bobTrip._id, title: 'Bob day', entry_date: '2027-06-02' });
  const bobActivity = await Activity.create({ user_id: bob._id, trip_id: bobTrip._id, category: 'stay', title: 'Bob hotel', activity_date: '2027-06-01' });
  const bobExpense = await Expense.create({ user_id: bob._id, trip_id: bobTrip._id, title: 'Bob dinner', amount: 30, category: 'food', expense_date: '2027-06-02' });
  const bobCountry = await Country.create({ user_id: bob._id, country_code: 'IT', status: 'visited' });
  await Profile.create({ _id: bob._id, full_name: 'Bob' });

  const server = createApp({ auth, allowedOrigins: ['http://localhost:5173'] }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  let token = null; // Alice's access token, set by the auth test
  async function request(path, { as = token, body, method = 'GET', headers = {} } = {}) {
    const response = await fetch(`${base}${path}`, {
      method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  const post = (path, body, options = {}) => request(path, { method: 'POST', body, ...options });
  const patch = (path, body) => request(path, { method: 'PATCH', body });
  const del = (path) => request(path, { method: 'DELETE' });

  try {
    await t.test('health works without authentication and reports the database', async () => {
      const health = await request('/health', { as: null });
      assert.equal(health.status, 200);
      assert.equal(health.data.database, 'connected');
    });
    await t.test('Swagger UI is served and documents every route', async () => {
      const page = await fetch(`${base}/api-docs/`);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /swagger-ui/);
      const { openApiDocument } = await import('../dist/docs/openapi.js');
      const operations = Object.values(openApiDocument.paths).flatMap((item) => Object.keys(item).filter((key) => key !== 'parameters'));
      assert.equal(operations.length, 100); // 99 API routes + /health
      const tripBody = openApiDocument.paths['/api/trips'].post.requestBody.content['application/json'].schema;
      assert.deepEqual(tripBody.required.sort(), ['destination', 'end_date', 'start_date', 'title']);
      assert.equal(tripBody.additionalProperties, false);
      for (const [path, item] of Object.entries(openApiDocument.paths)) {
        for (const [method, operation] of Object.entries(item)) {
          const example = operation.requestBody?.content['application/json']?.example;
          // Resource PATCH examples change one field; the password change needs both passwords.
          if (example && method === 'patch' && path !== '/api/auth/password') assert.equal(Object.keys(example).length, 1, operation.summary);
        }
      }
      const { createTrip } = await import('../dist/validators/trip.validator.js');
      const { createActivity } = await import('../dist/validators/activity.validator.js');
      const { createExpense } = await import('../dist/validators/expense.validator.js');
      const { createDiary } = await import('../dist/validators/diary.validator.js');
      const { createCountry } = await import('../dist/validators/country.validator.js');
      const { createLocation } = await import('../dist/validators/location.validator.js');
      for (const [path, validator] of [['/api/locations', createLocation], ['/api/trips', createTrip], ['/api/activities', createActivity], ['/api/expenses', createExpense], ['/api/diary-entries', createDiary], ['/api/countries', createCountry]]) {
        validator.parse(openApiDocument.paths[path].post.requestBody.content['application/json'].example);
      }
    });
    await t.test('auth: register and login hash passwords and return a JWT; logout revokes it', async () => {
      const registered = await post('/api/auth/register', { email: 'ALICE@example.com ', password: 'correct-password' }, { as: null });
      assert.equal(registered.status, 201);
      assert.equal(registered.data.user.email, 'alice@example.com');
      assert.deepEqual(Object.keys(registered.data.user).sort(), ['email', 'id']);
      assert.deepEqual(Object.keys(registered.data.session).sort(), ['access_token', 'expires_at', 'token_type']);
      const stored = await User.findOne({ email: 'alice@example.com' }).select('+password_hash').lean();
      assert.match(stored.password_hash, /^\$2[aby]\$12\$/); // bcrypt, 12 rounds; never the plain password
      assert.equal((await post('/api/auth/register', { email: 'alice@example.com', password: 'other-password' }, { as: null })).status, 409);
      assert.equal((await post('/api/auth/register', { email: 'not-an-email', password: 'long-enough' }, { as: null })).status, 400);
      assert.equal((await post('/api/auth/register', { email: 'x@example.com', password: 'short' }, { as: null })).status, 400);
      assert.equal((await post('/api/auth/login', { email: 'alice@example.com', password: 'wrong' }, { as: null })).status, 401);
      assert.equal((await post('/api/auth/login', { email: 'nobody@example.com', password: 'whatever' }, { as: null })).status, 401);

      const loggedIn = await post('/api/auth/login', { email: 'alice@example.com', password: 'correct-password' }, { as: null });
      assert.equal(loggedIn.status, 200);
      assert.equal(loggedIn.data.user.id, registered.data.user.id);
      const payload = jwt.verify(loggedIn.data.session.access_token, auth.jwtSecret);
      assert.equal(payload.sub, registered.data.user.id);
      assert.equal(loggedIn.data.session.expires_at, payload.exp);

      // Logout ends only this token; the registration token keeps working.
      const first = registered.data.session.access_token;
      assert.equal((await request('/api/me', { as: first })).status, 200);
      assert.equal((await post('/api/auth/logout', undefined, { as: null })).status, 401);
      assert.equal((await post('/api/auth/logout', undefined, { as: loggedIn.data.session.access_token })).status, 204);
      assert.equal((await request('/api/me', { as: loggedIn.data.session.access_token })).status, 401);
      assert.equal((await request('/api/me', { as: first })).data.email, 'alice@example.com');
      token = first;
    });
    await t.test('missing, forged, expired and wrong-algorithm tokens are rejected', async () => {
      const aliceId = (await request('/api/me')).data.id;
      assert.equal((await request('/api/trips', { as: null })).status, 401);
      assert.equal((await request('/api/trips', { as: 'invalid' })).status, 401);
      const forged = jwt.sign({}, 'a-different-secret-that-is-long-enough-1234', { subject: aliceId, jwtid: 'x', expiresIn: '1h' });
      assert.equal((await request('/api/trips', { as: forged })).status, 401);
      const expired = jwt.sign({}, auth.jwtSecret, { subject: aliceId, jwtid: 'y', expiresIn: -10 });
      assert.equal((await request('/api/trips', { as: expired })).status, 401);
      const unsigned = jwt.sign({}, '', { algorithm: 'none', subject: aliceId, jwtid: 'z', expiresIn: '1h' });
      assert.equal((await request('/api/trips', { as: unsigned })).status, 401);
      const deletedUser = jwt.sign({}, auth.jwtSecret, { subject: missingId, jwtid: 'w', expiresIn: '1h' });
      assert.equal((await request('/api/trips', { as: deletedUser })).status, 401);
    });
    await t.test('untrusted browser origins are rejected', async () => {
      assert.equal((await request('/health', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
      assert.equal((await request('/health', { headers: { Origin: 'http://localhost:5173' } })).status, 200);
    });

    let aliceTrip;
    const validTrip = { title: 'Summer', destination: 'Lisbon', start_date: '2027-06-01', end_date: '2027-06-07' };
    await t.test('trip creation derives ownership and rejects owner spoofing', async () => {
      const created = await post('/api/trips', validTrip);
      assert.equal(created.status, 201);
      assert.equal(created.data.user_id, (await request('/api/me')).data.id);
      assert.equal(created.data.currency, 'EUR');
      assert.equal(created.data._id, undefined);
      aliceTrip = created.data.id;
      assert.equal((await post('/api/trips', { ...validTrip, user_id: bob.id })).status, 400);
    });
    await t.test('lists contain only the authenticated owner’s records', async () => {
      assert.deepEqual((await request('/api/trips')).data.map((row) => row.id), [aliceTrip]);
    });
    await t.test('cannot read, patch, or delete another owner’s trip', async () => {
      assert.equal((await request(`/api/trips/${bobTrip.id}`)).status, 404);
      assert.equal((await patch(`/api/trips/${bobTrip.id}`, { title: 'Stolen' })).status, 404);
      assert.equal((await del(`/api/trips/${bobTrip.id}`)).status, 404);
      assert.equal((await Trip.findById(bobTrip._id)).title, 'Vienna');
    });
    await t.test('invalid dates, IDs, pagination and empty updates are rejected', async () => {
      assert.equal((await post('/api/trips', { ...validTrip, end_date: '2027-05-01' })).status, 400);
      assert.equal((await patch(`/api/trips/${aliceTrip}`, { start_date: '2027-07-01' })).status, 400);
      assert.equal((await request('/api/trips/not-an-id')).status, 400);
      assert.equal((await request('/api/trips?limit=10000')).status, 400);
      assert.equal((await patch(`/api/trips/${aliceTrip}`, {})).status, 400);
      assert.equal((await request(`/api/trips/${missingId}`)).status, 404);
    });
    await t.test('single-record reads return only the owner’s records', async () => {
      for (const [path, id] of [['diary-entries', bobEntry.id], ['activities', bobActivity.id], ['expenses', bobExpense.id], ['countries', bobCountry.id]]) {
        assert.equal((await request(`/api/${path}/${id}`)).status, 404, path);
        assert.equal((await request(`/api/${path}/not-an-id`)).status, 400, path);
      }
    });
    await t.test('diary entries can link only to owned trips and locations', async () => {
      assert.equal((await post('/api/diary-entries', { title: 'No', trip_id: bobTrip.id })).status, 404);
      assert.equal((await post('/api/diary-entries', { title: 'No', trip_id: aliceTrip, location_id: bobLocation.id })).status, 404);
      const created = await post('/api/diary-entries', { title: 'First day', trip_id: aliceTrip });
      assert.equal(created.status, 201);
      assert.equal(created.data.content, '');
      assert.match(created.data.entry_date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal((await request(`/api/diary-entries/${created.data.id}`)).data.title, 'First day');
      assert.equal((await patch(`/api/diary-entries/${created.data.id}`, { trip_id: bobTrip.id })).status, 404);
      assert.equal((await del(`/api/diary-entries/${created.data.id}`)).status, 204);
    });
    await t.test('plan items: owned trips only, dates inside the trip, no client-set AI flag', async () => {
      const stay = { trip_id: aliceTrip, category: 'stay', title: 'Hotel Alfama', activity_date: '2027-06-01', end_date: '2027-06-04', cost: 420 };
      const created = await post('/api/activities', stay);
      assert.equal(created.status, 201);
      assert.equal(created.data.ai_generated, false);
      assert.equal((await post('/api/activities', { ...stay, trip_id: bobTrip.id })).status, 404);
      assert.equal((await post('/api/activities', { ...stay, ai_generated: true })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, category: 'spa' })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, cost: -5 })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, activity_date: '2027-05-31' })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, end_date: '2027-06-08' })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, start_time: '25:00' })).status, 400);
      assert.equal((await post('/api/activities', { ...stay, icon: '<script>' })).status, 400);
      assert.equal((await patch(`/api/activities/${created.data.id}`, { icon: 'apartment' })).data.icon, 'apartment');
      const train = await post('/api/activities', { trip_id: aliceTrip, category: 'transport', title: 'Train to Porto', activity_date: '2027-06-05', start_time: '09:30' });
      assert.equal(train.status, 201);
      assert.deepEqual((await request(`/api/activities?trip_id=${aliceTrip}`)).data.map((row) => row.title), ['Hotel Alfama', 'Train to Porto']);
      assert.equal((await patch(`/api/activities/${created.data.id}`, { end_date: '2027-05-30' })).status, 400);
      assert.equal((await patch(`/api/activities/${created.data.id}`, { cost: 390.5 })).data.cost, 390.5);
      assert.equal((await patch(`/api/activities/${created.data.id}`, { trip_id: bobTrip.id })).status, 400);
      assert.equal((await patch(`/api/activities/${bobActivity.id}`, { title: 'Mine' })).status, 404);
      assert.equal((await del(`/api/activities/${train.data.id}`)).status, 204);
    });
    await t.test('expenses: owned trips only, positive amounts, known categories', async () => {
      const lunch = { trip_id: aliceTrip, title: 'Lunch', amount: 18.5, category: 'food', expense_date: '2027-06-02' };
      const created = await post('/api/expenses', lunch);
      assert.equal(created.status, 201);
      assert.equal((await post('/api/expenses', { ...lunch, trip_id: bobTrip.id })).status, 404);
      assert.equal((await post('/api/expenses', { ...lunch, amount: 0 })).status, 400);
      assert.equal((await post('/api/expenses', { ...lunch, amount: -3 })).status, 400);
      assert.equal((await post('/api/expenses', { ...lunch, category: 'casino' })).status, 400);
      assert.equal((await post('/api/expenses', { ...lunch, user_id: bob.id })).status, 400);
      assert.deepEqual((await request('/api/expenses')).data.map((row) => row.title), ['Lunch']);
      assert.equal((await patch(`/api/expenses/${created.data.id}`, { amount: 21 })).data.amount, 21);
      assert.equal((await patch(`/api/expenses/${created.data.id}`, { trip_id: bobTrip.id })).status, 400);
      assert.equal((await patch(`/api/expenses/${bobExpense.id}`, { amount: 1 })).status, 404);
      assert.equal((await del(`/api/expenses/${bobExpense.id}`)).status, 404);
      assert.equal((await Expense.findById(bobExpense._id)).amount, 30);
    });
    await t.test('countries: owner-only, one row per country, wishlist has no visit date', async () => {
      assert.deepEqual((await request('/api/countries')).data, []);
      const added = await post('/api/countries', { country_code: 'BA', status: 'visited', visited_at: '2026-05-01' });
      assert.equal(added.status, 201);
      assert.equal(added.data.visited_at, '2026-05-01');
      assert.equal((await post('/api/countries', { country_code: 'BA', status: 'wishlist' })).status, 409);
      assert.equal((await post('/api/countries', { country_code: 'IT', status: 'wishlist' })).status, 201); // Bob has IT too
      assert.equal((await post('/api/countries', { country_code: 'bosnia', status: 'visited' })).status, 400);
      assert.equal((await post('/api/countries', { country_code: 'FR', status: 'maybe' })).status, 400);
      const moved = await patch(`/api/countries/${added.data.id}`, { status: 'wishlist' });
      assert.equal(moved.data.status, 'wishlist');
      assert.equal(moved.data.visited_at, null);
      assert.equal((await patch(`/api/countries/${bobCountry.id}`, { status: 'wishlist' })).status, 404);
      assert.equal((await del(`/api/countries/${bobCountry.id}`)).status, 404);
      assert.equal((await del(`/api/countries/${added.data.id}`)).status, 204);
      assert.equal(await Country.countDocuments({ user_id: bob._id }), 1);
    });
    await t.test('profile: null until saved, own ID only, unique usernames', async () => {
      assert.equal((await request('/api/profile')).data, null);
      assert.equal((await patch('/api/profile', { id: bob.id, full_name: 'No' })).status, 400);
      assert.equal((await patch('/api/profile', { username: 'no spaces' })).status, 400);
      const updated = await patch('/api/profile', { full_name: 'Alice Updated' });
      assert.equal(updated.data.id, (await request('/api/me')).data.id);
      assert.equal(updated.data.full_name, 'Alice Updated');
      assert.equal((await patch('/api/profile', { bio: 'Hi' })).data.full_name, 'Alice Updated');
      await Profile.updateOne({ _id: bob._id }, { username: 'bob_travels' });
      assert.equal((await patch('/api/profile', { username: 'bob_travels' })).status, 409);
      assert.equal((await Profile.findById(bob._id)).full_name, 'Bob');
    });
    await t.test('profile photo: private storage, own folder only, replaced files deleted', async () => {
      // Tiny files that start like real images; the server checks the first bytes, not the name.
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 2)]);
      const upload = async (body, type = 'image/png', as = token) => {
        const response = await fetch(`${base}/api/storage/avatars`, { method: 'POST', headers: { 'Content-Type': type, ...(as ? { Authorization: `Bearer ${as}` } : {}) }, body });
        return { status: response.status, data: await response.json() };
      };
      const aliceId = (await request('/api/me')).data.id;
      const bobToken = jwt.sign({ email: bob.email, ver: 0 }, auth.jwtSecret, { subject: bob.id, jwtid: 'bob-avatar', expiresIn: '1h' });

      assert.equal((await upload(png, 'image/png', null)).status, 401);
      assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 415); // not really an image
      assert.equal((await upload(Buffer.alloc(0), 'image/png')).status, 400);
      assert.equal((await upload(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]))).status, 413);
      assert.equal((await fetch(`${base}/api/storage/nope`, { method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${token}` }, body: png })).status, 400);

      const first = await upload(png);
      assert.equal(first.status, 201);
      assert.match(first.data.path, new RegExp(`^${aliceId}/[a-f0-9]{24}\\.png$`));
      const bobs = await upload(jpeg, 'image/jpeg', bobToken);
      assert.match(bobs.data.path, /\.jpg$/);

      // Only a file in your own folder that exists.
      assert.equal((await patch('/api/profile', { avatar_path: bobs.data.path })).status, 400);
      assert.equal((await patch('/api/profile', { avatar_path: `${aliceId}/missing.png` })).status, 400);
      assert.equal((await patch('/api/profile', { avatar_path: `${aliceId}/../${bobs.data.path}` })).status, 400);
      const set = await patch('/api/profile', { avatar_path: first.data.path });
      assert.equal(set.status, 200);
      assert.match(set.data.avatar_url, /^\/api\/storage\/avatars\/.+\?expires=\d+&signature=[\w-]+$/);
      assert.equal((await request('/api/profile')).data.avatar_url, set.data.avatar_url); // same link within the hour

      // The signed link is the only way to read it.
      const image = await fetch(`${base}${set.data.avatar_url}`);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get('content-type'), 'image/png');
      assert.match(image.headers.get('cache-control'), /^private, max-age=\d+$/);
      assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
      const [path, query] = set.data.avatar_url.split('?');
      assert.equal((await fetch(`${base}${path}`)).status, 403);
      const tampered = query.replace(/signature=(.)/, (_, first) => `signature=${first === 'A' ? 'B' : 'A'}`); // always a different first character
      assert.equal((await fetch(`${base}${path}?${tampered}`)).status, 403);
      assert.equal((await fetch(`${base}${path}?expires=1700000000&signature=${query.split('signature=')[1]}`)).status, 403);
      assert.equal((await fetch(`${base}/api/storage/avatars/${bobs.data.path}?${query}`)).status, 403); // a signature fits one file

      // Replacing deletes the old file; removing deletes the current one.
      const second = await upload(jpeg, 'image/jpeg');
      assert.equal((await patch('/api/profile', { avatar_path: second.data.path })).status, 200);
      const { fileExists } = await import('../dist/services/storage.service.js');
      assert.equal(await fileExists('avatars', first.data.path), false);
      assert.equal(await fileExists('avatars', second.data.path), true);
      assert.equal((await patch('/api/profile', { avatar_path: null })).data.avatar_url, null);
      assert.equal(await fileExists('avatars', second.data.path), false);
      assert.equal(await fileExists('avatars', bobs.data.path), true);
      const third = await upload(png);
      await patch('/api/profile', { avatar_path: third.data.path }); // removed with the account below
      globalThis.aliceAvatarPath = third.data.path;
    });
    await t.test('cities: search like the app, own list only, one row per place, wishlist has no date', async () => {
      const feature = (osm_type, osm_id, name, countrycode, [lon, lat], extra = {}) => ({ properties: { osm_type, osm_id, name, countrycode, ...extra }, geometry: { coordinates: [lon, lat] } });
      const mostar = feature('R', 1855364, 'Mostar', 'ba', [17.81, 43.34], { state: 'Federation of Bosnia and Herzegovina' });
      const photon = [
        mostar, mostar, // the same place twice
        feature('N', 99, 'Mostar Street', 'US', [-80, 40]), // another country
        feature('X', 1, 'Odd', 'BA', [18, 44]), // not an OpenStreetMap ID
        feature('N', 2, 'Trebinje', 'BA', [18.34, 42.71], { county: 'Herzegovina' }),
      ];
      assert.deepEqual(citiesFromPhoton(photon, 'BA'), [
        { place_id: 'R1855364', name: 'Mostar', country_code: 'BA', region: 'Federation of Bosnia and Herzegovina', latitude: 43.34, longitude: 17.81 },
        { place_id: 'N2', name: 'Trebinje', country_code: 'BA', region: 'Herzegovina', latitude: 42.71, longitude: 18.34 },
      ]);

      const asked = [];
      setCityProvider(async (params) => { asked.push(params.toString()); return params.get('q') === 'down' ? Promise.reject(new Error('down')) : { features: photon }; });
      const found = await request('/api/places/search?q=Mostar&country=BA&lat=43.86&lon=18.41');
      assert.equal(found.status, 200);
      assert.deepEqual(found.data.map((c) => c.place_id), ['R1855364', 'N2']);
      // Only the text, the city/town filter and the ranking point are sent.
      assert.equal(asked[0], 'q=Mostar&limit=20&lang=en&osm_tag=place%3Acity&osm_tag=place%3Atown&lat=43.86&lon=18.41');
      assert.equal((await request('/api/places/search?q=Mostar&country=BA&lat=43.86&lon=18.41')).data.length, 2);
      assert.equal(asked.length, 1); // cached
      assert.equal((await request('/api/places/search?q=down')).status, 503);
      assert.equal((await request('/api/places/search?q=M')).status, 400);
      assert.equal((await request('/api/places/search?q=Mostar&country=bosnia')).status, 400);
      setCityProvider(null);

      // My cities: add, duplicate, change, list by country, remove.
      const city = { ...found.data[0], status: 'visited', visited_at: '2026-07-01' };
      const added = await post('/api/cities', city);
      assert.equal(added.status, 201);
      assert.deepEqual([added.data.place_id, added.data.status, added.data.visited_at], ['R1855364', 'visited', '2026-07-01']);
      const duplicate = await post('/api/cities', city);
      assert.deepEqual([duplicate.status, duplicate.data.error], [409, 'This city is already on your list.']);
      assert.equal((await post('/api/cities', { ...city, place_id: '1855364' })).status, 400);
      // Only a city the server's search found, in the country the search says: Mostar isn't in Hungary.
      const wrongCountry = await post('/api/cities', { ...found.data[1], country_code: 'HU' });
      assert.deepEqual([wrongCountry.status, wrongCountry.data.error], [400, `${found.data[1].name} is in Bosnia & Herzegovina, not in Hungary.`]);
      assert.equal((await post('/api/cities', { ...city, place_id: 'N424242' })).data.error, 'Choose the city from the search results.');
      const moved1 = await post('/api/cities', { ...found.data[1], latitude: 47.5, longitude: 19.04, name: 'Budapest', status: 'wishlist' });
      assert.deepEqual([moved1.data.name, moved1.data.latitude], [found.data[1].name, found.data[1].latitude]); // name and position from the search
      await del(`/api/cities/${moved1.data.id}`);
      assert.equal((await post('/api/cities', { ...city, place_id: 'N5', user_id: bob.id })).status, 400);
      const wish = await post('/api/cities', { ...found.data[1], status: 'wishlist', visited_at: '2026-07-02' });
      assert.equal(wish.data.visited_at, null); // a wishlist city has no visit date
      const moved = await patch(`/api/cities/${added.data.id}`, { status: 'wishlist' });
      assert.deepEqual([moved.data.status, moved.data.visited_at], ['wishlist', null]);
      assert.equal((await patch(`/api/cities/${added.data.id}`, {})).status, 400);

      // Bob's cities stay his.
      const bobCity = await City.create({ user_id: bob._id, place_id: 'R1855364', name: 'Mostar', country_code: 'BA', latitude: 43.34, longitude: 17.81 });
      assert.deepEqual((await request('/api/cities?country=BA')).data.map((c) => c.name), ['Mostar', 'Trebinje']);
      assert.equal((await request('/api/cities?country=PT')).data.length, 0);
      assert.equal((await patch(`/api/cities/${bobCity.id}`, { status: 'wishlist' })).status, 404);
      assert.equal((await del(`/api/cities/${bobCity.id}`)).status, 404);
      assert.equal((await del(`/api/cities/${wish.data.id}`)).status, 204);
      assert.equal((await request('/api/cities')).data.length, 1); // Mostar stays, removed with the account
    });
    await t.test('explore: real country facts, places, holidays and featured destinations (same as the app)', async () => {
      const asked = [];
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      let wikipediaCalls = 0;
      clearExternalCache();
      setExternalFetch(async (input) => {
        const url = String(input);
        asked.push(url);
        if (url.startsWith('https://query.wikidata.org/sparql')) {
          if (!decodeURIComponent(url).includes('"BA"')) return json({ results: { bindings: [] } });
          return json({ results: { bindings: [
            { countryLabel: { value: 'Bosnia and Herzegovina' }, capitalLabel: { value: 'Sarajevo' }, population: { value: '3816459' }, coord: { value: 'Point(18.41 43.86)' }, languages: { value: 'Bosnian|Croatian' }, currencies: { value: 'BAM' }, article: { value: 'https://en.wikipedia.org/wiki/Bosnia_and_Herzegovina' } },
            { countryLabel: { value: 'Bosnia and Herzegovina' }, capitalLabel: { value: 'Sarajevo' }, population: { value: '3500000' }, languages: { value: 'Serbian' }, currencies: { value: 'BAM' } },
          ] } });
        }
        if (url.includes('/rest_v1/page/summary/')) {
          if (url.endsWith('/Nowhere_place')) return json({ title: 'Not found' }, 404);
          return json({ title: decodeURIComponent(url.split('/summary/')[1]).replace(/_/g, ' '), description: 'A place', extract: 'About it.', thumbnail: { source: 'https://upload.wikimedia.org/t.jpg' }, coordinates: { lat: 35, lon: 135.7 }, content_urls: { mobile: { page: 'https://en.m.wikipedia.org/wiki/X' } } });
        }
        if (url.startsWith('https://en.wikipedia.org/w/api.php')) {
          wikipediaCalls += 1;
          // The first answer is "too many requests": the server waits a second and asks once more.
          if (wikipediaCalls === 1) return json({}, 429);
          const titles = new URL(url).searchParams.get('titles').split('|');
          return json({ query: {
            normalized: [{ from: 'Queenstown, New Zealand', to: 'Queenstown, NZ' }],
            redirects: [{ from: 'Queenstown, NZ', to: 'Queenstown' }],
            pages: titles.map((title) => ({ title: title === 'Queenstown, New Zealand' ? 'Queenstown' : title, description: 'Nice', extract: 'Lovely.', thumbnail: { source: 'https://upload.wikimedia.org/x.jpg' }, fullurl: 'https://en.wikipedia.org/wiki/X' })),
          } });
        }
        if (url.startsWith('https://date.nager.at/')) {
          const code = url.split('/').pop();
          return json([{ date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), name: `${code} Day`, localName: `${code} dan` }, { date: '2099-01-01', name: 'Far away', localName: 'Daleko' }]);
        }
        if (url.startsWith('https://api.open-meteo.com/')) return json({ current: { temperature_2m: 3.6, weather_code: 3, time: '2026-12-07T21:00' }, timezone: 'Europe/Sarajevo' });
        throw new Error(`Unexpected request ${url}`);
      });

      const country = await request('/api/explore/countries/BA');
      assert.equal(country.status, 200);
      assert.equal(country.data.capital, 'Sarajevo');
      assert.equal(country.data.population, 3816459); // the larger of two population statements
      assert.deepEqual(country.data.languages.sort(), ['Bosnian', 'Croatian', 'Serbian']);
      assert.deepEqual(country.data.currencies, ['BAM']);
      assert.deepEqual(country.data.capital_coordinates, { latitude: 43.86, longitude: 18.41 });
      assert.deepEqual([country.data.weather.temperature_c, country.data.weather.text, country.data.weather.emoji], [4, 'Overcast', '☁️']);
      assert.equal(country.data.about.title, 'Bosnia and Herzegovina');
      assert.equal(country.data.holidays[0].name, 'BA Day');
      assert.deepEqual(country.data.sources, ['Wikidata', 'Wikipedia', 'Nager.Date', 'Open-Meteo']);
      assert.equal((await request('/api/explore/countries/XX')).status, 404);
      assert.equal((await request('/api/explore/countries/bosnia')).status, 400);
      assert.equal((await request('/api/explore/countries/BA', { as: null })).status, 401);

      const place = await request('/api/explore/places/Kyoto');
      assert.equal(place.status, 200);
      assert.equal(place.data.image, 'https://upload.wikimedia.org/t.jpg');
      assert.equal(place.data.weather.emoji, '☁️');
      assert.equal((await request('/api/explore/places/Nowhere%20place')).status, 404);

      const holidays = await request('/api/explore/holidays?countries=it,JP&days=30');
      assert.deepEqual(holidays.data.map((h) => h.country_code), ['IT', 'JP']); // "Far away" is outside 30 days
      assert.equal((await request('/api/explore/holidays?countries=')).status, 400);
      assert.equal((await request('/api/explore/holidays?countries=AT,BE,CH,DE,ES,FR,GR,HR,IT,NL,PT')).status, 400); // at most 10

      const featured = await request('/api/explore/featured');
      assert.equal(featured.status, 200);
      assert.equal(featured.data.destinations.length, 20); // one batched request, with the 429 retried once
      assert.equal(asked.filter((url) => url.startsWith('https://en.wikipedia.org/w/api.php')).length, 2);
      assert.equal(featured.data.destinations.find((d) => d.country_code === 'NZ').name, 'Queenstown'); // normalized + redirected title
      assert.deepEqual(featured.data.themes.map((theme) => theme.id), ['nature', 'adventure', 'beach', 'culture', 'city']);
      assert.equal((await request('/api/explore/featured')).data.destinations.length, 20);
      assert.equal(asked.filter((url) => url.startsWith('https://en.wikipedia.org/w/api.php')).length, 2); // cached

      // Only country codes and place names go out: never tokens, emails or user IDs.
      const aliceId = (await request('/api/me')).data.id;
      assert.ok(asked.every((url) => !url.includes(aliceId) && !url.includes('example.com') && !url.includes(token)));
      setExternalFetch((...args) => fetch(...args));
      clearExternalCache();
    });
    await t.test('explore: a default cover is a photo of the destination city, else of the capital, never a flag', async () => {
      const { countryCodeOf } = await import('../dist/utils/country-names.js');
      const { isPhoto, coverSize } = await import('../dist/services/explore.service.js');
      assert.deepEqual(['Portugal', 'bosnia & herzegovina', 'Bosnia and Herzegovina', 'USA', 'Turkey', 'Türkiye', "Cote d'Ivoire", 'Lisbon'].map(countryCodeOf), ['PT', 'BA', 'BA', 'US', 'TR', 'TR', 'CI', null]);
      assert.equal(isPhoto('https://upload.wikimedia.org/wikipedia/commons/thumb/4/41/Lisbon.jpg/330px-Lisbon.jpg'), true);
      assert.equal(isPhoto('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a8/Flag_of_Portugal.svg/960px-Flag_of_Portugal.svg.png'), false);
      assert.equal(isPhoto('https://upload.wikimedia.org/wikipedia/commons/thumb/x/xx/Coat_of_arms_of_Lisbon.png/330px-Coat_of_arms_of_Lisbon.png'), false);
      assert.equal(isPhoto('https://upload.wikimedia.org/wikipedia/commons/x/xx/Portugal_location_map.png'), false);
      assert.equal(coverSize('https://upload.wikimedia.org/wikipedia/commons/thumb/4/41/Lisbon.jpg/330px-Lisbon.jpg?utm_source=x'), 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/41/Lisbon.jpg/1280px-Lisbon.jpg');

      const photo = (name) => `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${name}.jpg/330px-${name}.jpg`;
      const pages = {
        'Lisbon, Portugal': { title: 'Lisbon', thumbnail: { source: photo('Lisbon') }, coordinates: { lat: 38.7, lon: -9.1 } },
        Split: { title: 'Split', type: 'disambiguation' },
        'Split, Croatia': { title: 'Split, Croatia', thumbnail: { source: photo('Split') }, coordinates: { lat: 43.5, lon: 16.4 } },
        Smallville: { title: 'Smallville', thumbnail: { source: photo('Smallville_comic') } }, // no coordinates: not a place
        'Tokyo, Japan': { title: 'Tokyo', thumbnail: { source: photo('Shinjuku') }, coordinates: { lat: 35.7, lon: 139.7 } },
        Japan: { title: 'Japan', thumbnail: { source: 'https://upload.wikimedia.org/wikipedia/en/thumb/9/9e/Flag_of_Japan.svg/960px-Flag_of_Japan.svg.png' }, coordinates: { lat: 36, lon: 138 } },
      };
      const asked = [];
      clearExternalCache();
      setExternalFetch(async (input) => {
        const url = decodeURIComponent(String(input));
        asked.push(url);
        if (url.startsWith('https://query.wikidata.org/sparql')) {
          return Response.json({ results: { bindings: url.includes('"JP"') ? [{ countryLabel: { value: 'Japan' }, capitalLabel: { value: 'Tokyo' } }] : [] } });
        }
        const title = url.split('/summary/')[1]?.replace(/_/g, ' ');
        return pages[title] ? Response.json(pages[title]) : Response.json({ title: 'Not found' }, { status: 404 });
      });
      const cover = (destination) => request(`/api/explore/cover?destination=${encodeURIComponent(destination)}`);

      const lisbon = await cover('Lisbon, Portugal');
      assert.deepEqual([lisbon.data.kind, lisbon.data.title, lisbon.data.country_code], ['destination', 'Lisbon', 'PT']);
      assert.match(lisbon.data.image, /\/1280px-Lisbon\.jpg$/);
      assert.equal((await cover('Split, Croatia')).data.title, 'Split, Croatia');
      const japan = await cover('Japan'); // the country page leads with the flag: the capital instead
      assert.deepEqual([japan.data.kind, japan.data.title], ['capital', 'Tokyo']);
      assert.equal((await cover('Smallville, Japan')).data.kind, 'capital');
      assert.deepEqual((await cover('Smallville')).data, { image: null });
      assert.equal((await cover('')).status, 400);
      assert.equal((await request('/api/explore/cover?destination=Oslo&x=1')).status, 400);
      assert.equal((await request('/api/explore/cover?destination=Oslo', { as: null })).status, 401);
      const aliceId = (await request('/api/me')).data.id;
      assert.ok(asked.every((url) => !url.includes(aliceId) && !url.includes('example.com')));
      setExternalFetch((...args) => fetch(...args));
      clearExternalCache();
    });
    await t.test('feed and people: only entries posted on purpose, with name and photo, never emails or trips', async () => {
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `f-${user.id}`, expiresIn: '1h' });
      const [ana, ben] = await Promise.all(['feed-ana', 'feed-ben'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const asAna = tokenFor(ana), asBen = tokenFor(ben);
      const as = (who, path, method = 'GET', body) => request(path, { as: who, method, body });
      await as(asAna, '/api/profile', 'PATCH', { full_name: 'Ana Putnica', username: 'ana_trips', bio: 'Slow travel.' });
      const anaTrip = (await as(asAna, '/api/trips', 'POST', { title: 'Secret trip name', destination: 'Herceg Novi', start_date: '2027-05-01', end_date: '2027-05-05' })).data;
      const benTrip = (await as(asBen, '/api/trips', 'POST', { title: 'Ben trip', destination: 'Oslo', start_date: '2027-05-01', end_date: '2027-05-05' })).data;

      // "public" alone does not post; posting needs a public entry.
      const quiet = (await as(asAna, '/api/diary-entries', 'POST', { trip_id: anaTrip.id, title: 'Only for my share link', visibility: 'public' })).data;
      assert.equal(quiet.posted_at, null);
      assert.equal((await as(asAna, '/api/diary-entries', 'POST', { trip_id: anaTrip.id, title: 'x', in_feed: true })).status, 400);
      assert.equal((await as(asAna, '/api/diary-entries', 'POST', { trip_id: anaTrip.id, title: 'x', visibility: 'trip', in_feed: true })).status, 400);
      assert.deepEqual((await request('/api/feed')).data, []);
      assert.deepEqual((await request('/api/people?q=ana')).data, []); // not findable before posting
      assert.equal((await request(`/api/people/${ana.id}`)).status, 404);
      assert.equal((await as(asAna, `/api/people/${ana.id}`)).data.posts, 0); // my own profile

      const post = await as(asAna, '/api/diary-entries', 'POST', { trip_id: anaTrip.id, title: 'Bay of Kotor', content: 'Climbed the walls.', visibility: 'public', in_feed: true, place: { name: 'Kotor Fortress', lat: 42.42, lng: 18.77, country_code: 'ME' } });
      assert.equal(post.status, 201);
      assert.ok(post.data.posted_at);
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 2)]);
      const path = (await (await fetch(`${base}/api/storage/trip-photos?trip_id=${anaTrip.id}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${asAna}` }, body: jpeg })).json()).path;
      await as(asAna, `/api/diary-entries/${post.data.id}/photos`, 'POST', { storage_path: path });
      await new Promise((resolve) => setTimeout(resolve, 5));
      const benPost = (await as(asBen, '/api/diary-entries', 'POST', { trip_id: benTrip.id, title: 'Fjords', visibility: 'public', in_feed: true })).data;

      const feed = await request('/api/feed');
      assert.deepEqual(feed.data.map((p) => p.title), ['Fjords', 'Bay of Kotor']); // newest first
      const [fromBen, fromAna] = feed.data;
      assert.deepEqual(fromBen.author, { id: ben.id, name: 'Wanderly traveler', username: null, avatar_url: null }); // no name on the profile
      assert.equal(fromAna.author.name, 'Ana Putnica');
      assert.equal(fromAna.mine, false);
      assert.deepEqual(fromAna.place, { name: 'Kotor Fortress', address: null, lat: 42.42, lng: 18.77, country_code: 'ME' });
      assert.equal(fromAna.photos.length, 1);
      assert.equal((await fetch(`${base}${fromAna.photos[0].url}`)).status, 200); // others can see a posted entry's photos
      const text = JSON.stringify(feed.data);
      // (A photo link's path holds the trip's ID; an ID alone opens nothing, every trip route checks membership.)
      for (const secret of ['@example.com', 'Secret trip name', 'Herceg Novi', 'trip_id', 'Only for my share link']) assert.ok(!text.includes(secret), secret);
      assert.deepEqual(Object.keys(fromAna).sort(), ['author', 'content', 'entry_date', 'id', 'mine', 'photos', 'place', 'posted_at', 'title']);
      assert.equal((await as(asAna, '/api/feed')).data[1].mine, true);

      // Pages and one person's posts.
      const first = (await request('/api/feed?limit=1')).data;
      assert.deepEqual((await request(`/api/feed?limit=1&before=${encodeURIComponent(first[0].posted_at)}`)).data.map((p) => p.title), ['Bay of Kotor']);
      assert.deepEqual((await request(`/api/feed?author=${ana.id}`)).data.map((p) => p.title), ['Bay of Kotor']);
      assert.equal((await request('/api/feed?before=yesterday')).status, 400);
      assert.equal((await request('/api/feed?limit=51')).status, 400);
      assert.equal((await request('/api/feed', { as: null })).status, 401);

      // People: found by name or @username once they have posted.
      assert.deepEqual((await request('/api/people?q=putnica')).data, [{ id: ana.id, name: 'Ana Putnica', username: 'ana_trips', avatar_url: null, posts: 1 }]);
      assert.equal((await request('/api/people?q=@ana_tr')).data.length, 1);
      assert.deepEqual((await request('/api/people?q=.*')).data, []); // text, not a pattern
      assert.equal((await request('/api/people?q=a')).status, 400);
      assert.deepEqual((await request(`/api/people/${ana.id}`)).data, { id: ana.id, name: 'Ana Putnica', username: 'ana_trips', avatar_url: null, private: false, relationship: 'none', request_id: null, limited: false, bio: 'Slow travel.', posts: 1, countries: [], trips_completed: 0 });
      assert.equal((await request('/api/people/nope')).status, 400);

      // Making it less than public, or taking it off, removes it; posting again keeps the first time.
      const postedAt = post.data.posted_at;
      await as(asAna, `/api/diary-entries/${post.data.id}`, 'PATCH', { visibility: 'trip' });
      assert.deepEqual((await request('/api/feed')).data.map((p) => p.title), ['Fjords']);
      assert.equal((await request(`/api/people/${ana.id}`)).status, 404);
      assert.equal((await as(asAna, `/api/diary-entries/${post.data.id}`, 'PATCH', { in_feed: true })).status, 400);
      const again = await as(asAna, `/api/diary-entries/${post.data.id}`, 'PATCH', { visibility: 'public', in_feed: true });
      assert.notEqual(again.data.posted_at, null);
      assert.equal((await as(asAna, `/api/diary-entries/${post.data.id}`, 'PATCH', { title: 'Bay of Kotor!' })).data.posted_at, again.data.posted_at); // other edits keep it
      assert.ok(new Date(again.data.posted_at) >= new Date(postedAt));
      await as(asBen, `/api/diary-entries/${benPost.id}`, 'PATCH', { in_feed: false });
      assert.deepEqual((await request('/api/feed')).data.map((p) => p.title), ['Bay of Kotor!']);
      assert.equal((await as(asBen, `/api/diary-entries/${benPost.id}`, 'PATCH', { in_feed: true })).data.posted_at !== null, true);
      // Only the author changes it.
      assert.equal((await as(asBen, `/api/diary-entries/${post.data.id}`, 'PATCH', { in_feed: false })).status, 404);
      await Promise.all([ana, ben].map((user) => request('/api/auth/account', { as: tokenFor(user), method: 'DELETE', body: { password: 'x' } })));
    });
    await t.test('friends: requests and accepting, who can open a profile, private profiles show only name and photo', async () => {
      const { Friendship } = await import('../dist/models/index.js');
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `fr-${user.id}`, expiresIn: '1h' });
      const [bea, cid, eva] = await Promise.all(['fr-bea', 'fr-cid', 'fr-eva'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const asBea = tokenFor(bea), asCid = tokenFor(cid), asEva = tokenFor(eva);
      const aliceId = (await request('/api/me')).data.id;
      const trip = (await post('/api/trips', { title: 'Friends trip', destination: 'Rome, Italy', start_date: '2026-05-01', end_date: '2026-05-04' })).data;
      await TripMember.create([{ trip_id: trip.id, user_id: bea.id, role: 'viewer', added_by: aliceId }, { trip_id: trip.id, user_id: eva.id, role: 'viewer', added_by: aliceId }]);
      await request('/api/profile', { as: asBea, method: 'PATCH', body: { full_name: 'Bea', bio: 'Mountains.' } });
      await request('/api/countries', { as: asBea, method: 'POST', body: { country_code: 'IT', status: 'visited' } });

      // Profiles open for people who share a trip; strangers who never posted stay hidden.
      const beaProfile = (await request(`/api/people/${bea.id}`)).data;
      assert.deepEqual([beaProfile.name, beaProfile.bio, beaProfile.countries, beaProfile.trips_completed, beaProfile.relationship, beaProfile.limited], ['Bea', 'Mountains.', ['IT'], 1, 'none', false]);
      assert.equal((await request(`/api/people/${cid.id}`)).status, 404);
      assert.equal((await post('/api/friends/requests', { user_id: cid.id })).status, 404); // can't reach a stranger
      assert.equal((await post('/api/friends/requests', { user_id: aliceId })).status, 400); // not myself

      // Request → the other person accepts.
      const sent = await post('/api/friends/requests', { user_id: bea.id });
      assert.deepEqual([sent.status, sent.data.status], [201, 'request_sent']);
      assert.equal((await post('/api/friends/requests', { user_id: bea.id })).status, 409);
      const beaFriends = (await request('/api/friends', { as: asBea })).data;
      assert.deepEqual(beaFriends.incoming.map((r) => r.from.name), ['Alice Updated']); // her profile name, never her email
      assert.ok(!JSON.stringify(beaFriends).includes('@example.com'));
      assert.equal((await request(`/api/people/${aliceId}`, { as: asBea })).data.relationship, 'request_received');
      assert.equal((await request(`/api/friends/requests/${sent.data.request_id}/accept`)).status, 404); // only Bea accepts
      assert.equal((await request(`/api/friends/requests/${sent.data.request_id}/accept`, { as: asBea, method: 'POST' })).data.status, 'friends');
      assert.deepEqual((await request('/api/friends')).data.friends.map((f) => f.name), ['Bea']);
      assert.equal((await post('/api/friends/requests', { user_id: bea.id })).status, 409); // already friends

      // Asking back someone who already asked me makes us friends at once.
      const evaAsks = await request('/api/friends/requests', { as: asEva, method: 'POST', body: { user_id: bea.id } });
      assert.equal(evaAsks.data.status, 'request_sent');
      assert.equal((await request('/api/friends/requests', { as: asBea, method: 'POST', body: { user_id: eva.id } })).data.status, 'friends');
      assert.equal((await request(`/api/friends/${eva.id}`, { as: asBea, method: 'DELETE' })).status, 204); // unfriend
      assert.equal((await request(`/api/friends/${eva.id}`, { as: asBea, method: 'DELETE' })).status, 404);

      // A private profile: friends see everything, others in the trip only the name and photo.
      await request('/api/profile', { as: asBea, method: 'PATCH', body: { private: true } });
      const seenByEva = (await request(`/api/people/${bea.id}`, { as: asEva })).data;
      assert.deepEqual([seenByEva.name, seenByEva.limited, seenByEva.bio, seenByEva.countries, seenByEva.posts], ['Bea', true, null, null, null]);
      assert.equal((await request(`/api/people/${bea.id}`)).data.bio, 'Mountains.'); // Alice is a friend
      await request('/api/diary-entries', { as: asBea, method: 'POST', body: { trip_id: trip.id, title: 'Summit', visibility: 'public', in_feed: true } });
      assert.deepEqual((await request(`/api/feed?author=${bea.id}`, { as: asEva })).data, []); // not on a private page
      assert.equal((await request(`/api/feed?author=${bea.id}`)).data.length, 1);

      // Declining, cancelling; account deletion removes everything of that person.
      const evaAgain = (await request('/api/friends/requests', { as: asEva, method: 'POST', body: { user_id: bea.id } })).data;
      assert.equal((await request(`/api/friends/requests/${evaAgain.request_id}`, { as: asBea, method: 'DELETE' })).status, 204); // declined
      assert.equal((await request(`/api/friends/requests/${evaAgain.request_id}`, { as: asEva, method: 'DELETE' })).status, 404);
      assert.equal((await request('/api/auth/account', { as: asBea, method: 'DELETE', body: { password: 'x' } })).status, 401); // wrong password
      await User.deleteOne({ _id: bea.id });
      await Friendship.deleteMany({ $or: [{ requester: bea.id }, { addressee: bea.id }] });
      assert.equal(await Friendship.countDocuments({ $or: [{ requester: bea.id }, { addressee: bea.id }] }), 0);
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204);
      void asCid;
    });
    await t.test('AI planner and chat: roles, trip-only context, checked suggestions, clear errors', async () => {
      const { configureAi } = await import('../dist/services/ai/provider.js');
      const { ApiError } = await import('../dist/utils/api-error.js');
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `ai-${user.id}`, expiresIn: '1h' });
      const [bobAi, carolAi, daveAi] = await Promise.all(['ai-bob', 'ai-carol', 'ai-dave'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const aliceId = (await request('/api/me')).data.id;
      const trip = (await post('/api/trips', { title: 'AI trip', destination: 'Rome', start_date: '2027-06-01', end_date: '2027-06-03', currency: 'EUR' })).data;
      await TripMember.create([{ trip_id: trip.id, user_id: bobAi.id, role: 'editor', added_by: aliceId }, { trip_id: trip.id, user_id: carolAi.id, role: 'viewer', added_by: aliceId }]);
      await post('/api/activities', { trip_id: trip.id, category: 'stay', title: 'Hotel Roma', activity_date: '2027-06-01' });
      const plan = (wishes, as = token) => request(`/api/trips/${trip.id}/ai/plan`, { as, method: 'POST', body: wishes ? { wishes } : {} });
      const ask = (messages, as = token) => request(`/api/trips/${trip.id}/ai/chat`, { as, method: 'POST', body: { messages } });

      configureAi(null);
      assert.equal((await plan()).status, 503); // no GEMINI_API_KEY: AI is off, everything else works

      const calls = [];
      let answer = {};
      configureAi(async (req) => { calls.push(req); return typeof answer === 'function' ? answer() : answer; });
      answer = {
        summary: 'Three days of Rome.',
        items: [
          { category: 'activity', title: 'Colosseum', description: 'Book ahead.', activity_date: '2027-06-02', start_time: '09:00', estimated_cost: 18 },
          { category: 'food', title: 'Trastevere dinner', description: '', activity_date: '2027-06-01', start_time: '', estimated_cost: 0 },
          { category: 'activity', title: 'Too late', description: '', activity_date: '2027-06-09', start_time: '10:00', estimated_cost: 5 },
          { category: 'party', title: 'Bad category', description: '', activity_date: '2027-06-02', start_time: '', estimated_cost: 0 },
          { category: 'activity', title: '  ', description: '', activity_date: '2027-06-02', start_time: '', estimated_cost: 0 },
          { category: 'activity', title: 'Bad time', description: '', activity_date: '2027-06-03', start_time: '25:99', estimated_cost: -3 },
          'nonsense',
        ],
      };
      const suggested = await plan('museums and pasta');
      assert.equal(suggested.status, 200);
      assert.equal(suggested.data.summary, 'Three days of Rome.');
      assert.deepEqual(suggested.data.items.map((item) => item.title), ['Trastevere dinner', 'Colosseum', 'Bad time']);
      assert.deepEqual(suggested.data.items[1], { category: 'activity', title: 'Colosseum', description: 'Book ahead.', activity_date: '2027-06-02', start_time: '09:00', cost: 18 });
      assert.equal(suggested.data.items[2].start_time, null);
      assert.equal(suggested.data.items[2].cost, null);
      // The model sees the trip and its plan, never emails or user IDs.
      const sent = JSON.stringify(calls.at(-1));
      assert.match(sent, /Rome/);
      assert.match(sent, /Hotel Roma/);
      assert.match(sent, /museums and pasta/);
      for (const secret of [aliceId, bobAi.id, carolAi.id, 'alice@example.com', 'ai-bob', trip.id]) assert.equal(sent.includes(secret), false, secret);
      // Suggestions fit the normal plan endpoint as they are.
      assert.equal((await post('/api/activities', { trip_id: trip.id, ...suggested.data.items[1] })).status, 201);

      assert.equal((await plan(undefined, tokenFor(bobAi))).status, 200);
      assert.equal((await plan(undefined, tokenFor(carolAi))).status, 403); // viewers can't plan
      assert.equal((await plan(undefined, tokenFor(daveAi))).status, 404); // outsiders don't see the trip
      assert.equal((await plan('x'.repeat(1001))).status, 400);

      answer = { reply: 'Try the Pantheon at 9.', proposals: [{ category: 'activity', title: 'Pantheon', description: '', activity_date: '2027-06-03', start_time: '09:00', estimated_cost: 5 }] };
      const chat = await ask([{ role: 'user', content: 'What else?' }, { role: 'assistant', content: 'Ask me.' }, { role: 'user', content: 'Morning ideas?' }]);
      assert.equal(chat.status, 200);
      assert.equal(chat.data.reply, 'Try the Pantheon at 9.');
      assert.equal(chat.data.proposals.length, 1);
      assert.deepEqual(calls.at(-1).turns.map((turn) => turn.role), ['user', 'model', 'user']);
      const viewer = await ask([{ role: 'user', content: 'Ideas?' }], tokenFor(carolAi));
      assert.equal(viewer.status, 200);
      assert.deepEqual(viewer.data.proposals, []); // viewers get answers, not plan items
      assert.equal((await ask([{ role: 'user', content: 'Hi' }], tokenFor(daveAi))).status, 404);
      assert.equal((await ask([{ role: 'assistant', content: 'Hi' }])).status, 400);
      assert.equal((await ask([])).status, 400);

      answer = { reply: '', proposals: 'nope' };
      const empty = await ask([{ role: 'user', content: 'Hi' }], tokenFor(bobAi));
      assert.equal(empty.status, 200);
      assert.ok(empty.data.reply.length > 0);
      assert.deepEqual(empty.data.proposals, []);

      answer = () => { throw new ApiError(429, 'The AI has reached its free limit for now. Please try again in a minute.'); };
      const limited = await ask([{ role: 'user', content: 'Hi' }], tokenFor(bobAi));
      assert.equal(limited.status, 429);
      assert.match(limited.data.error, /free limit/);

      // Ten AI requests a minute per person (Alice has used 6).
      answer = { reply: 'ok', proposals: [] };
      const statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await ask([{ role: 'user', content: 'Hi' }])).status);
      assert.deepEqual(statuses, [200, 200, 200, 200, 429]);
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204); // keep Alice's other tests unchanged
      configureAi(null);
    });
    await t.test('time capsules: sealed for everyone, the author too, on every path until the day', async () => {
      const { fileExists } = await import('../dist/services/storage.service.js');
      const { TripCapsule } = await import('../dist/models/index.js');
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `cap-${user.id}`, expiresIn: '1h' });
      const [bobCap, carolCap, daveCap] = await Promise.all(['cap-bob', 'cap-carol', 'cap-dave'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const asBob = tokenFor(bobCap), asCarol = tokenFor(carolCap), asDave = tokenFor(daveCap);
      const aliceId = (await request('/api/me')).data.id;
      const trip = (await post('/api/trips', { title: 'Capsule trip', destination: 'Mostar', start_date: '2026-06-01', end_date: '2026-06-05' })).data;
      await TripMember.create([{ trip_id: trip.id, user_id: bobCap.id, role: 'viewer', added_by: aliceId }, { trip_id: trip.id, user_id: carolCap.id, role: 'viewer', added_by: aliceId }]);
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 7)]);
      const upload = async (as) => (await (await fetch(`${base}/api/storage/trip-photos?trip_id=${trip.id}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${as}` }, body: jpeg })).json()).path;
      const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
      const inYears = (years, extraDays = 0) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + years); d.setUTCDate(d.getUTCDate() + extraDays); return d.toISOString().slice(0, 10); };
      const capsules = `/api/trips/${trip.id}/capsules`;
      const list = async (as = token) => (await request(capsules, { as })).data;

      // Dates: from tomorrow up to 10 years ahead; a message or a photo is needed.
      assert.equal((await post(capsules, { title: 'Now', opens_on: day(0), message: 'Hi' })).status, 400);
      assert.equal((await post(capsules, { title: 'Too far', opens_on: inYears(10, 1), message: 'Hi' })).status, 400);
      assert.equal((await post(capsules, { title: 'Empty', opens_on: day(1) })).status, 400);
      assert.equal((await post(capsules, { title: '', opens_on: day(1), message: 'Hi' })).status, 400);
      assert.equal((await request(capsules, { as: asDave, method: 'POST', body: { title: 'Outsider', opens_on: day(1), message: 'Hi' } })).status, 404);
      assert.equal((await request(capsules, { as: asDave })).status, 404);

      // Bob (a viewer) starts one with a message and a photo; Alice adds hers.
      const bobPhoto = await upload(asBob);
      const created = await request(capsules, { as: asBob, method: 'POST', body: { title: 'To our future selves', opens_on: inYears(10), message: 'Bob was here', photo_path: bobPhoto } });
      assert.equal(created.status, 201);
      const notes = `${capsules}/${created.data.id}/notes`;
      assert.equal((await post(notes, { message: 'Alice too' })).status, 201);
      assert.equal((await post(notes, { message: 'Again' })).status, 409); // one each
      assert.equal((await request(notes, { as: asCarol, method: 'POST', body: { photo_path: bobPhoto } })).status, 400); // not her file

      // Sealed: nobody sees a message or a photo, Bob included.
      for (const as of [token, asBob, asCarol]) {
        const [capsule] = await list(as);
        assert.equal(capsule.is_open, false);
        assert.equal(capsule.notes, null);
        assert.deepEqual(capsule.authors.map((a) => a.user_id), [bobCap.id, aliceId]);
        const text = JSON.stringify(capsule);
        for (const secret of ['Bob was here', 'Alice too', bobPhoto, 'photo']) assert.ok(!text.includes(secret), secret);
      }
      assert.deepEqual((await list(asBob))[0].i_added, true);
      assert.deepEqual((await list(asCarol))[0].i_added, false);
      // ...nor through a cover, a diary photo, the storage route or the data export.
      const bobEntry = (await request('/api/diary-entries', { as: asBob, method: 'POST', body: { trip_id: trip.id, title: 'Day one', visibility: 'public', in_feed: true } })).data;
      assert.equal((await request(`/api/diary-entries/${bobEntry.id}/photos`, { as: asBob, method: 'POST', body: { storage_path: bobPhoto } })).status, 400);
      assert.equal((await fetch(`${base}/api/storage/trip-photos/${bobPhoto}`, { method: 'DELETE', headers: { Authorization: `Bearer ${asBob}` } })).status, 409);
      const alicePhoto = await upload(token);
      await request(`${capsules}/${created.data.id}/notes`, { method: 'DELETE' });
      assert.equal((await post(notes, { message: 'Alice too', photo_path: alicePhoto })).status, 201);
      assert.equal((await patch(`/api/trips/${trip.id}`, { cover_image_path: alicePhoto })).status, 400);
      const exported = JSON.stringify((await request('/api/me/export')).data);
      assert.ok(!exported.includes('Alice too') && !exported.includes(alicePhoto));
      assert.match(exported, /"sealed":true/);
      const feed = JSON.stringify((await request('/api/feed')).data);
      assert.ok(!feed.includes(bobPhoto) && !feed.includes('Bob was here'));

      // Taking my message out while sealed deletes its photo; only the starter or the owner deletes a capsule.
      const carolPhoto = await upload(asCarol);
      assert.equal((await request(notes, { as: asCarol, method: 'POST', body: { photo_path: carolPhoto } })).status, 201);
      assert.equal((await request(notes, { as: asCarol, method: 'DELETE' })).status, 204);
      assert.equal(await fileExists('trip-photos', carolPhoto), false);
      assert.equal((await request(notes, { as: asCarol, method: 'DELETE' })).status, 404);
      assert.equal((await request(`${capsules}/${created.data.id}`, { as: asCarol, method: 'DELETE' })).status, 403);
      assert.equal((await list(asCarol))[0].can_delete, false);
      assert.equal((await list(asBob))[0].can_delete, true);
      assert.equal((await list())[0].can_delete, true); // the owner

      // On its day (UTC) it opens for everyone in the trip; then it can't be changed.
      await TripCapsule.updateOne({ _id: created.data.id }, { $set: { opens_on: day(0) } });
      const [open] = await list(asCarol);
      assert.equal(open.is_open, true);
      assert.deepEqual(open.notes.map((n) => [n.message, n.has_photo]), [['Bob was here', true], ['Alice too', true]]);
      assert.equal((await fetch(`${base}${open.notes[0].photo_url}`)).status, 200);
      assert.equal((await request(notes, { as: asCarol, method: 'POST', body: { message: 'Late' } })).status, 409);
      assert.equal((await request(notes, { as: asBob, method: 'DELETE' })).status, 409);
      assert.match(JSON.stringify((await request('/api/me/export')).data), /Alice too/);

      // Leaving the trip takes my messages and photos out; deleting the capsule takes everything.
      assert.equal((await request(`/api/trips/${trip.id}/members/${bobCap.id}`, { as: asBob, method: 'DELETE' })).status, 204);
      assert.deepEqual((await list())[0].notes.map((n) => n.message), ['Alice too']);
      assert.equal(await fileExists('trip-photos', bobPhoto), false);
      assert.equal((await del(`${capsules}/${created.data.id}`)).status, 204);
      assert.equal(await fileExists('trip-photos', alicePhoto), false);
      assert.deepEqual(await list(), []);
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204);
    });
    await t.test('trip photos: cover and diary photos stay in the uploader’s folder of the trip, read through signed links', async () => {
      const { fileExists } = await import('../dist/services/storage.service.js');
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 3)]);
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `p-${user.id}`, expiresIn: '1h' });
      const [carol, dave] = await Promise.all(['photo-carol', 'photo-dave'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const asCarol = tokenFor(carol), asDave = tokenFor(dave);
      const aliceId = (await request('/api/me')).data.id;
      const upload = async (tripId, as = token, body = jpeg) => {
        const response = await fetch(`${base}/api/storage/trip-photos?trip_id=${tripId}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${as}` }, body });
        return { status: response.status, data: await response.json() };
      };
      const removeFile = async (path, as = token) => (await fetch(`${base}/api/storage/trip-photos/${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${as}` } })).status;

      // No cover at creation: the folder needs the trip's ID.
      assert.equal((await post('/api/trips', { title: 'P', destination: 'Oslo', start_date: '2027-09-01', end_date: '2027-09-03', cover_image_path: 'x/y/z.jpg' })).status, 400);
      const trip = (await post('/api/trips', { title: 'Photos', destination: 'Oslo', start_date: '2027-09-01', end_date: '2027-09-03' })).data;
      assert.equal(trip.cover_url, null);
      await TripMember.create([{ trip_id: trip.id, user_id: carol.id, role: 'viewer', added_by: aliceId }]);

      // Uploads go only into your own folder of a trip you are in, 10 MB at most.
      assert.equal((await upload(trip.id, asDave)).status, 404);
      assert.equal((await upload('not-an-id')).status, 400);
      assert.equal((await upload(trip.id, token, Buffer.concat([jpeg, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
      const cover = await upload(trip.id);
      assert.equal(cover.status, 201);
      assert.match(cover.data.path, new RegExp(`^${trip.id}/${aliceId}/[a-f0-9]{24}\\.jpg$`));
      const carolsFile = (await upload(trip.id, asCarol)).data.path; // viewers can upload for their diary

      // Cover: the owner's own file of this trip only.
      assert.equal((await patch(`/api/trips/${trip.id}`, { cover_image_path: carolsFile })).status, 400);
      assert.equal((await patch(`/api/trips/${trip.id}`, { cover_image_path: `${aliceTrip}/${aliceId}/x.jpg` })).status, 400);
      assert.equal((await patch(`/api/trips/${trip.id}`, { cover_image_path: `${trip.id}/${aliceId}/missing.jpg` })).status, 400);
      const covered = await patch(`/api/trips/${trip.id}`, { cover_image_path: cover.data.path });
      assert.equal(covered.data.cover_image_path, cover.data.path);
      assert.match(covered.data.cover_url, /^\/api\/storage\/trip-photos\/.+\?expires=\d+&signature=/);
      const seen = await request(`/api/trips/${trip.id}`, { as: asCarol }); // members see the cover
      assert.equal((await fetch(`${base}${seen.data.cover_url}`)).status, 200);
      assert.equal(await removeFile(cover.data.path), 409); // still the cover

      // Diary photos: the author adds (max 10) and removes; readers of the entry see them.
      const entry = (await post('/api/diary-entries', { trip_id: trip.id, title: 'Fjords', visibility: 'trip' })).data;
      const photos = `/api/diary-entries/${entry.id}/photos`;
      assert.equal((await post(photos, { storage_path: `${trip.id}/${aliceId}/../x.jpg` })).status, 400);
      assert.equal((await post(photos, { storage_path: carolsFile })).status, 400); // not my file
      assert.equal((await post(photos, { storage_path: `${trip.id}/${aliceId}/a.gif` })).status, 400);
      const file = (await upload(trip.id)).data.path;
      const added = await post(photos, { storage_path: file });
      assert.equal(added.status, 201);
      assert.equal(added.data.user_id, aliceId);
      const listed = await request(photos, { as: asCarol });
      assert.equal(listed.data.length, 1);
      assert.equal((await fetch(`${base}${listed.data[0].url}`)).status, 200);
      assert.equal((await request(photos, { as: asDave })).status, 404); // outside the trip
      assert.equal((await request(photos, { as: asCarol, method: 'POST', body: { storage_path: carolsFile } })).status, 403); // not the author
      assert.equal((await request(`${photos}/${added.data.id}`, { as: asCarol, method: 'DELETE' })).status, 403);
      const many = await Promise.all(Array.from({ length: 9 }, () => upload(trip.id)));
      for (const extra of many) assert.equal((await post(photos, { storage_path: extra.data.path })).status, 201);
      const eleventh = (await upload(trip.id)).data.path;
      assert.equal((await post(photos, { storage_path: eleventh })).status, 400); // at most 10
      assert.equal(await removeFile(eleventh, asCarol), 404); // not hers
      assert.equal(await removeFile(eleventh), 204); // the uploader removes an unused file
      assert.equal(await removeFile(file), 409); // still a diary photo
      assert.equal((await del(`${photos}/${added.data.id}`)).status, 204);
      assert.equal(await fileExists('trip-photos', file), false); // its file went too
      assert.equal((await request(photos)).data.length, 9);

      // A private entry's photos stay with its author.
      const secret = (await post('/api/diary-entries', { trip_id: trip.id, title: 'Mine' })).data;
      const secretFile = (await upload(trip.id)).data.path;
      await post(`/api/diary-entries/${secret.id}/photos`, { storage_path: secretFile });
      assert.equal((await request(`/api/diary-entries/${secret.id}/photos`, { as: asCarol })).status, 404);
      // Deleting the entry deletes its photos and files.
      assert.equal((await del(`/api/diary-entries/${secret.id}`)).status, 204);
      assert.equal(await fileExists('trip-photos', secretFile), false);

      // Replacing the cover deletes the old file; deleting the trip deletes every photo.
      const newCover = (await upload(trip.id)).data.path;
      await patch(`/api/trips/${trip.id}`, { cover_image_path: newCover });
      assert.equal(await fileExists('trip-photos', cover.data.path), false);
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204);
      assert.equal(await DiaryPhoto.countDocuments({ entry_id: entry.id }), 0);
      for (const path of [newCover, carolsFile, many[0].data.path]) assert.equal(await fileExists('trip-photos', path), false);
    });
    await t.test('locations: owner-only CRUD, coordinates validated, delete unlinks diary entries', async () => {
      const place = { name: 'Belém Tower', city: 'Lisbon', country_code: 'PT', latitude: 38.69, longitude: -9.21 };
      const created = await post('/api/locations', { ...place, status: 'visited', visited_at: '2027-06-03' });
      assert.equal(created.status, 201);
      assert.equal(created.data.visited_at, '2027-06-03');
      assert.equal((await post('/api/locations', { ...place, latitude: 91 })).status, 400);
      assert.equal((await post('/api/locations', { ...place, user_id: bob.id })).status, 400);
      const wish = await post('/api/locations', { ...place, name: 'Sintra', visited_at: '2027-01-01' });
      assert.equal(wish.data.status, 'wishlist');
      assert.equal(wish.data.visited_at, null);
      assert.deepEqual((await request('/api/locations?status=visited')).data.map((row) => row.name), ['Belém Tower']);
      assert.equal((await request('/api/locations')).data.length, 2);
      assert.equal((await request(`/api/locations/${bobLocation.id}`)).status, 404);
      assert.equal((await patch(`/api/locations/${bobLocation.id}`, { notes: 'x' })).status, 404);
      assert.equal((await patch(`/api/locations/${created.data.id}`, { notes: 'Go at sunset' })).data.notes, 'Go at sunset');
      const entry = await post('/api/diary-entries', { title: 'Tower day', trip_id: aliceTrip, location_id: created.data.id });
      assert.equal(entry.status, 201);
      assert.equal((await del(`/api/locations/${bobLocation.id}`)).status, 404);
      assert.equal((await del(`/api/locations/${created.data.id}`)).status, 204);
      assert.equal((await request(`/api/diary-entries/${entry.data.id}`)).data.location_id, null);
      assert.ok(await Location.exists({ _id: bobLocation._id }));
    });
    await t.test('trip sharing: invite links, roles, diary visibility, leaving and removing', async () => {
      // Extra users get tokens directly, so the auth rate limit is not used up.
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `t-${user.id}`, expiresIn: '1h' });
      const [carol, dave, erin] = await Promise.all(['carol', 'dave', 'erin'].map((name) => User.create({ email: `${name}@example.com`, password_hash: 'x' })));
      const asCarol = tokenFor(carol), asDave = tokenFor(dave), asErin = tokenFor(erin);
      const bobToken = tokenFor(bob);
      const call = (as, path, method = 'GET', body) => request(path, { as, method, body });

      // Only the owner manages invites; non-members cannot see that the trip exists.
      assert.equal((await call(bobToken, `/api/trips/${aliceTrip}/members`)).status, 404);
      assert.equal((await call(bobToken, `/api/trips/${aliceTrip}/invites`, 'POST', { role: 'editor' })).status, 404);
      assert.equal((await post(`/api/trips/${aliceTrip}/invites`, { role: 'owner' })).status, 400);
      const editorInvite = await post(`/api/trips/${aliceTrip}/invites`, { role: 'editor' });
      assert.equal(editorInvite.status, 201);
      assert.match(editorInvite.data.token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(editorInvite.data.token_hash, undefined);
      const stored = await TripInvite.findById(editorInvite.data.id).lean();
      assert.notEqual(stored.token_hash, editorInvite.data.token); // only the hash is stored
      const listed = (await request(`/api/trips/${aliceTrip}/invites`)).data;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].token, undefined);
      assert.equal(listed[0].token_hash, undefined);

      // Carol opens the link, sees the trip, joins as editor.
      assert.equal((await call(asCarol, `/api/invites/${'x'.repeat(43)}`)).status, 404);
      assert.equal((await call(asCarol, '/api/invites/short')).status, 400);
      assert.equal((await request(`/api/invites/${editorInvite.data.token}`, { as: null })).status, 401);
      const preview = await call(asCarol, `/api/invites/${editorInvite.data.token}`);
      assert.deepEqual([preview.data.trip.id, preview.data.role, preview.data.already_member], [aliceTrip, 'editor', false]);
      const joined = await call(asCarol, `/api/invites/${editorInvite.data.token}/accept`, 'POST');
      assert.equal(joined.status, 200);
      assert.equal(joined.data.role, 'editor');
      assert.equal((await call(asCarol, `/api/invites/${editorInvite.data.token}/accept`, 'POST')).data.role, 'editor'); // no-op
      assert.equal((await call(asCarol, `/api/invites/${editorInvite.data.token}`)).data.already_member, true);
      assert.deepEqual((await call(asCarol, '/api/trips')).data.map((trip) => [trip.id, trip.role]), [[aliceTrip, 'editor']]);
      assert.equal((await request(`/api/trips/${aliceTrip}`)).data.role, 'owner');

      // Editors work on the plan and expenses, but not on the trip itself, members or invites.
      const dinner = await call(asCarol, '/api/activities', 'POST', { trip_id: aliceTrip, category: 'food', title: 'Carol dinner', activity_date: '2027-06-03' });
      assert.equal(dinner.status, 201);
      assert.equal(dinner.data.user_id, carol.id);
      assert.ok((await request(`/api/activities?trip_id=${aliceTrip}`)).data.some((row) => row.id === dinner.data.id));
      assert.equal((await call(asCarol, `/api/activities/${dinner.data.id}`, 'PATCH', { cost: 40 })).data.cost, 40);
      const taxi = await call(asCarol, '/api/expenses', 'POST', { trip_id: aliceTrip, title: 'Taxi', amount: 12, category: 'transport', expense_date: '2027-06-03' });
      assert.equal(taxi.status, 201);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}`, 'PATCH', { title: 'Mine now' })).status, 403);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}`, 'DELETE')).status, 403);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/invites`, 'POST', { role: 'viewer' })).status, 403);

      // A single-use viewer link: Dave can read but not change; Erin is too late.
      const viewerInvite = await post(`/api/trips/${aliceTrip}/invites`, { role: 'viewer', max_uses: 1, expires_in_days: 1 });
      assert.equal((await call(asDave, `/api/invites/${viewerInvite.data.token}/accept`, 'POST')).data.role, 'viewer');
      assert.equal((await call(asErin, `/api/invites/${viewerInvite.data.token}/accept`, 'POST')).status, 404);
      assert.equal((await call(asDave, `/api/activities/${dinner.data.id}`)).data.title, 'Carol dinner');
      assert.equal((await call(asDave, `/api/expenses?trip_id=${aliceTrip}`)).data.some((row) => row.title === 'Taxi'), true);
      assert.equal((await call(asDave, '/api/activities', 'POST', { trip_id: aliceTrip, category: 'food', title: 'No', activity_date: '2027-06-03' })).status, 403);
      assert.equal((await call(asDave, `/api/activities/${dinner.data.id}`, 'DELETE')).status, 403);
      assert.equal((await call(asDave, `/api/expenses/${taxi.data.id}`, 'PATCH', { amount: 1 })).status, 403);
      assert.equal((await call(asErin, `/api/activities/${dinner.data.id}`)).status, 404);
      assert.equal((await call(asErin, `/api/activities?trip_id=${aliceTrip}`)).status, 404);
      assert.deepEqual((await call(asErin, '/api/activities')).data, []);

      // Diary entries are private unless shared with the trip; only the author changes them.
      const secret = await call(asDave, '/api/diary-entries', 'POST', { trip_id: aliceTrip, title: 'Dave private' });
      const shared = await call(asDave, '/api/diary-entries', 'POST', { trip_id: aliceTrip, title: 'Dave shared', visibility: 'trip' });
      assert.equal(secret.data.visibility, 'private');
      const aliceSees = (await request(`/api/diary-entries?trip_id=${aliceTrip}`)).data.map((row) => row.title);
      assert.ok(aliceSees.includes('Dave shared') && !aliceSees.includes('Dave private'));
      assert.equal((await request(`/api/diary-entries/${secret.data.id}`)).status, 404);
      assert.equal((await request(`/api/diary-entries/${shared.data.id}`)).data.title, 'Dave shared');
      assert.equal((await patch(`/api/diary-entries/${shared.data.id}`, { title: 'Edited by Alice' })).status, 404);
      assert.equal((await call(asErin, `/api/diary-entries/${shared.data.id}`)).status, 404);

      // Members list; the owner changes roles and removes people; members can leave.
      const members = (await call(asDave, `/api/trips/${aliceTrip}/members`)).data;
      assert.deepEqual(members.map((member) => [member.email, member.role]), [['alice@example.com', 'owner'], ['carol@example.com', 'editor'], ['dave@example.com', 'viewer']]);
      const aliceId = members[0].user_id;
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/members/${dave.id}`, 'PATCH', { role: 'editor' })).status, 403);
      assert.equal((await patch(`/api/trips/${aliceTrip}/members/${aliceId}`, { role: 'viewer' })).status, 400);
      assert.equal((await patch(`/api/trips/${aliceTrip}/members/${carol.id}`, { role: 'viewer' })).data.role, 'viewer');
      assert.equal((await call(asCarol, `/api/activities/${dinner.data.id}`, 'PATCH', { cost: 1 })).status, 403);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/members/${dave.id}`, 'DELETE')).status, 403);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/members/${aliceId}`, 'DELETE')).status, 400);
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/members/${carol.id}`, 'DELETE')).status, 204); // leaves
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}`)).status, 404);
      assert.equal((await del(`/api/trips/${aliceTrip}/members/${dave.id}`)).status, 204);
      assert.equal((await call(asDave, `/api/diary-entries/${shared.data.id}`)).data.title, 'Dave shared'); // still their own entry
      assert.equal((await call(asDave, `/api/activities/${dinner.data.id}`)).status, 404);

      // A revoked link stops working.
      assert.equal((await call(asCarol, `/api/trips/${aliceTrip}/invites/${editorInvite.data.id}`, 'DELETE')).status, 404);
      assert.equal((await del(`/api/trips/${aliceTrip}/invites/${editorInvite.data.id}`)).status, 204);
      assert.equal((await call(asErin, `/api/invites/${editorInvite.data.token}/accept`, 'POST')).status, 404);

      // Carol's items stay in Alice's trip after she left; the cascade test below removes them with the trip.
      assert.equal(await Activity.countDocuments({ _id: dinner.data.id }), 1);
      assert.equal(await TripMember.countDocuments({ trip_id: aliceTrip }), 0);
      await post(`/api/trips/${aliceTrip}/invites`, { role: 'viewer' }); // removed with the trip below
    });
    await t.test('group expenses: splits, currencies, balances, settle-up and payments', async () => {
      // Fixed exchange rates instead of the network; count calls to check the cache.
      const rates = { BAMEUR: 0.5113, USDEUR: 0.9, EURBAM: 1.95583, USDBAM: 1.76 };
      let calls = 0;
      setRateProvider(async (from, to, date) => {
        calls += 1;
        if (!rates[from + to]) throw new Error('rate service down');
        return { rate: rates[from + to], date: date ?? '2026-12-03' };
      });
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: user.token_version ?? 0 }, auth.jwtSecret, { subject: user.id, jwtid: `g-${user.id}`, expiresIn: '1h' });
      const [carol, dave] = await Promise.all([User.findOne({ email: 'carol@example.com' }), User.findOne({ email: 'dave@example.com' })]);
      const asCarol = tokenFor(carol), asDave = tokenFor(dave);
      const aliceId = (await request('/api/me')).data.id;
      const trip = (await post('/api/trips', { ...validTrip, title: 'Group trip', currency: 'EUR' })).data;
      const editorLink = (await post(`/api/trips/${trip.id}/invites`, { role: 'editor' })).data.token;
      const viewerLink = (await post(`/api/trips/${trip.id}/invites`, { role: 'viewer' })).data.token;
      await request(`/api/invites/${editorLink}/accept`, { as: asCarol, method: 'POST' });
      await request(`/api/invites/${viewerLink}/accept`, { as: asDave, method: 'POST' });
      const expense = (body, as = token) => request('/api/expenses', { as, method: 'POST', body: { trip_id: trip.id, category: 'food', expense_date: '2027-06-02', ...body } });

      // Alice pays 90 EUR for three; Carol pays 100 BAM for two (converted to EUR with the day's rate).
      const dinner = await expense({ title: 'Dinner', amount: 90, split: { type: 'equal', user_ids: [aliceId, carol.id, dave.id] } });
      assert.equal(dinner.status, 201);
      assert.deepEqual(dinner.data.shares.map((share) => share.amount), [30, 30, 30]);
      assert.deepEqual([dinner.data.currency, dinner.data.paid_by, dinner.data.amount_in_base, dinner.data.fx.source], ['EUR', aliceId, 90, 'same']);
      const taxi = await expense({ title: 'Taxi', amount: 100, currency: 'BAM', category: 'transport', split: { type: 'equal', user_ids: [aliceId, carol.id] } }, asCarol);
      assert.equal(taxi.status, 201);
      assert.deepEqual([taxi.data.paid_by, taxi.data.amount_in_base, taxi.data.fx.rate, taxi.data.fx.source], [carol.id, 51.13, 0.5113, 'frankfurter']);
      assert.deepEqual(taxi.data.shares.map((share) => [share.amount, share.amount_in_base]), [[50, 25.57], [50, 25.56]]); // cents add up exactly

      // Cents are never lost: 10 EUR for three people.
      const coffee = await expense({ title: 'Coffee', amount: 10, split: { type: 'equal', user_ids: [aliceId, carol.id, dave.id] } });
      assert.deepEqual(coffee.data.shares.map((share) => share.amount), [3.34, 3.33, 3.33]);
      const percent = await expense({ title: 'Tour', amount: 50, split: { type: 'percent', shares: [{ user_id: aliceId, percent: 60 }, { user_id: carol.id, percent: 40 }] } });
      assert.deepEqual(percent.data.shares.map((share) => share.amount), [30, 20]);
      assert.equal((await patch(`/api/expenses/${percent.data.id}`, { amount: 100 })).data.shares[1].amount, 40); // same percentages
      const exact = await expense({ title: 'Tickets', amount: 25, split: { type: 'exact', shares: [{ user_id: aliceId, amount: 15 }, { user_id: dave.id, amount: 10 }] } });
      assert.equal(exact.status, 201);
      assert.equal((await patch(`/api/expenses/${exact.data.id}`, { amount: 30 })).status, 400); // exact amounts must be sent again
      for (const id of [coffee.data.id, percent.data.id, exact.data.id]) assert.equal((await del(`/api/expenses/${id}`)).status, 204);

      // Invalid splits are rejected.
      const bad = async (body) => (await expense({ title: 'Bad', amount: 20, ...body })).status;
      assert.equal(await bad({ split: { type: 'exact', shares: [{ user_id: aliceId, amount: 5 }] } }), 400);
      assert.equal(await bad({ split: { type: 'percent', shares: [{ user_id: aliceId, percent: 50 }] } }), 400);
      assert.equal(await bad({ split: { type: 'equal', user_ids: [aliceId, bob.id] } }), 400); // Bob is not in the trip
      assert.equal(await bad({ split: { type: 'equal', user_ids: [aliceId, aliceId] } }), 400);
      assert.equal(await bad({ paid_by: bob.id }), 400);
      assert.equal(await bad({ amount: 1.234 }), 400);
      assert.equal(await bad({ currency: 'JPY', amount: 1.5 }), 400); // yen has no cents
      assert.equal(await bad({ currency: 'euro' }), 400);
      assert.equal((await expense({ title: 'No', amount: 5 }, asDave)).status, 403); // viewers do not add spending

      // Balances in the trip currency, and the payments that settle them.
      const balances = async () => (await request(`/api/trips/${trip.id}/balances`)).data;
      const byUser = (data) => Object.fromEntries(data.members.map((m) => [m.email.split('@')[0], [m.paid, m.share, m.balance]]));
      let result = await balances();
      assert.equal(result.currency, 'EUR');
      assert.equal(result.total_spent, 141.13);
      assert.deepEqual(byUser(result), { alice: [90, 55.57, 34.43], carol: [51.13, 55.56, -4.43], dave: [0, 30, -30] });
      assert.deepEqual(result.settle_up.map((p) => [p.from_email, p.to_email, p.amount]), [['dave@example.com', 'alice@example.com', 30], ['carol@example.com', 'alice@example.com', 4.43]]);
      assert.equal((await request(`/api/trips/${trip.id}/balances`, { as: tokenFor(bob) })).status, 404);

      // Dave (viewer) records paying Alice back; he cannot record other people's payments.
      const settle = (body, as = asDave) => request(`/api/trips/${trip.id}/settlements`, { as, method: 'POST', body });
      const paid = await settle({ to_user_id: aliceId, amount: 30 });
      assert.equal(paid.status, 201);
      assert.deepEqual([paid.data.is_settlement, paid.data.paid_by, paid.data.title], [true, dave.id, 'Settlement']);
      assert.equal((await settle({ from_user_id: carol.id, to_user_id: aliceId, amount: 4.43 })).status, 403);
      assert.equal((await settle({ to_user_id: dave.id, amount: 1 })).status, 400);
      result = await balances();
      assert.equal(result.total_spent, 141.13); // a payback is not spending
      assert.deepEqual(byUser(result).dave, [0, 30, 0]);
      assert.deepEqual(result.settle_up.map((p) => [p.from_email, p.amount]), [['carol@example.com', 4.43]]);

      // A rate typed in by hand; the rate endpoint and its cache.
      const souvenir = await expense({ title: 'Souvenir', amount: 10, currency: 'USD', exchange_rate: 0.92 });
      assert.deepEqual([souvenir.data.amount_in_base, souvenir.data.fx.source], [9.2, 'manual']);
      const before = calls;
      const rate = await request('/api/currencies/rate?from=BAM&to=EUR&date=2027-06-02');
      assert.deepEqual([rate.data.rate, calls], [0.5113, before]); // cached by the taxi expense
      assert.equal((await request('/api/currencies/rate?from=BAM&to=EUR&date=2026-01-15')).data.rate, 0.5113);
      assert.equal(calls, before + 1);
      assert.equal((await request('/api/currencies/rate?from=GBP&to=EUR&date=2026-01-15')).status, 503); // rate service down for this pair

      // Changing the trip currency converts every expense again.
      assert.equal((await patch(`/api/trips/${trip.id}`, { currency: 'BAM' })).status, 200);
      result = await balances();
      assert.equal(result.currency, 'BAM');
      assert.equal((await request(`/api/expenses/${dinner.data.id}`)).data.amount_in_base, 176.02); // 90 EUR * 1.95583
      assert.equal((await request(`/api/expenses/${taxi.data.id}`)).data.amount_in_base, 100);
      assert.equal(result.members.reduce((sum, m) => sum + Math.round(m.balance * 100), 0), 0); // balances still add up to zero

      setRateProvider(null);
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204);
    });
    await t.test('checklists: templates, shared and personal lists, roles, assignments, limits and clean-up', async () => {
      const tokenFor = (user) => jwt.sign({ email: user.email, ver: 0 }, auth.jwtSecret, { subject: user.id, jwtid: `c-${user.id}`, expiresIn: '1h' });
      const [carol, dave, erin] = await Promise.all(['carol', 'dave', 'erin'].map((name) => User.findOne({ email: `${name}@example.com` })));
      const asCarol = tokenFor(carol), asDave = tokenFor(dave), asErin = tokenFor(erin);
      const call = (as, path, method = 'GET', body) => request(path, { as, method, body });
      const { CHECKLIST_TEMPLATES } = await import('../dist/data/checklist-templates.js');

      const templates = await request('/api/checklist-templates');
      assert.deepEqual(templates.data.map((tpl) => tpl.id), ['essentials', 'beach', 'city', 'winter', 'hiking', 'business', 'before-you-go']);
      assert.ok(templates.data.every((tpl) => tpl.items.length > 0));

      // A trip with Carol as editor and Dave as viewer; Erin is not in it.
      const trip = (await post('/api/trips', { title: 'Packing test', destination: 'Split', start_date: '2027-07-01', end_date: '2027-07-08' })).data;
      const aliceId = (await request('/api/me')).data.id;
      await TripMember.create([{ trip_id: trip.id, user_id: carol.id, role: 'editor', added_by: aliceId }, { trip_id: trip.id, user_id: dave.id, role: 'viewer', added_by: aliceId }]);

      // Shared lists need the owner or an editor; templates are combined without duplicates.
      assert.equal((await call(asDave, `/api/trips/${trip.id}/checklists`, 'POST', { templates: ['beach'] })).status, 403);
      assert.equal((await call(asErin, `/api/trips/${trip.id}/checklists`, 'POST', { personal: true })).status, 404);
      assert.equal((await post(`/api/trips/${trip.id}/checklists`, { templates: ['nope'] })).status, 400);
      const shared = await post(`/api/trips/${trip.id}/checklists`, { templates: ['essentials', 'beach', 'beach'] });
      assert.equal(shared.status, 201);
      const expected = new Set([...CHECKLIST_TEMPLATES[0].items, ...CHECKLIST_TEMPLATES[1].items].map((item) => item.text.toLowerCase())).size;
      assert.deepEqual([shared.data.title, shared.data.kind, shared.data.personal, shared.data.items.length, shared.data.can_edit], ['Essentials', 'packing', false, expected, true]);
      assert.match(shared.data.items[0].id, /^[a-f0-9]{24}$/);
      assert.equal(shared.data.items[0]._id, undefined);
      const listUrl = `/api/checklists/${shared.data.id}`;
      const todo = await call(asCarol, `/api/trips/${trip.id}/checklists`, 'POST', { templates: ['before-you-go'], title: 'Before Split' });
      assert.deepEqual([todo.data.kind, todo.data.title, todo.data.can_edit], ['todo', 'Before Split', true]);

      // Anyone in the trip can keep a personal list; nobody else sees it.
      const mine = await call(asDave, `/api/trips/${trip.id}/checklists`, 'POST', { personal: true, title: 'My bag' });
      assert.deepEqual([mine.status, mine.data.can_edit, mine.data.items.length], [201, true, 0]);
      assert.equal((await call(asDave, `/api/checklists/${mine.data.id}/items`, 'POST', { items: [{ text: 'Book', quantity: 2 }, { text: 'Camera', category: 'Electronics' }] })).data.items.length, 2);
      assert.equal((await call(asDave, `/api/checklists/${mine.data.id}/items`, 'POST', { items: [{ text: 'x', assigned_to: aliceId }] })).status, 400);
      assert.equal((await request(`/api/checklists/${mine.data.id}`)).status, 404); // not even the trip owner
      assert.deepEqual((await request(`/api/trips/${trip.id}/checklists`)).data.map((list) => list.title), ['Essentials', 'Before Split']);
      assert.deepEqual((await call(asDave, `/api/trips/${trip.id}/checklists`)).data.map((list) => [list.title, list.can_edit]), [['Essentials', false], ['Before Split', false], ['My bag', true]]);
      assert.equal((await call(asErin, `/api/trips/${trip.id}/checklists`)).status, 404);
      assert.equal((await call(asErin, listUrl)).status, 404);

      // Editors add and assign items; only people in the trip can be assigned.
      const added = await call(asCarol, `${listUrl}/items`, 'POST', { items: [{ text: 'Dry bag', category: 'Gear', assigned_to: dave.id }, { text: 'Speaker' }] });
      assert.equal(added.status, 201);
      const dryBag = added.data.items.find((item) => item.text === 'Dry bag');
      const speaker = added.data.items.find((item) => item.text === 'Speaker');
      assert.deepEqual([dryBag.assigned_to, dryBag.quantity, dryBag.checked], [dave.id, 1, false]);
      assert.equal((await call(asCarol, `${listUrl}/items`, 'POST', { items: [{ text: 'x', assigned_to: erin.id }] })).status, 400);
      assert.equal((await call(asCarol, `${listUrl}/items`, 'POST', { items: [{ text: '' }] })).status, 400);
      assert.equal((await call(asCarol, `${listUrl}/items`, 'POST', { items: [{ text: 'x', quantity: 0 }] })).status, 400);
      assert.equal((await call(asDave, `${listUrl}/items`, 'POST', { items: [{ text: 'x' }] })).status, 403);
      const sizeBefore = added.data.items.length;
      assert.equal((await post(`${listUrl}/items`, { template: 'beach' })).data.items.length, sizeBefore); // all already there

      // A viewer may tick off what is assigned to them, and nothing else.
      const ticked = await call(asDave, `${listUrl}/items/${dryBag.id}`, 'PATCH', { checked: true });
      const tickedItem = ticked.data.items.find((item) => item.id === dryBag.id);
      assert.deepEqual([ticked.status, tickedItem.checked, tickedItem.checked_by], [200, true, dave.id]);
      assert.ok(tickedItem.checked_at);
      assert.equal((await call(asDave, `${listUrl}/items/${dryBag.id}`, 'PATCH', { text: 'Wet bag' })).status, 403);
      assert.equal((await call(asDave, `${listUrl}/items/${speaker.id}`, 'PATCH', { checked: true })).status, 403);
      assert.equal((await call(asDave, listUrl, 'DELETE')).status, 403);
      const edited = await call(asCarol, `${listUrl}/items/${speaker.id}`, 'PATCH', { text: 'Bluetooth speaker', quantity: 2, checked: true });
      assert.deepEqual(['text', 'quantity', 'checked'].map((key) => edited.data.items.find((item) => item.id === speaker.id)[key]), ['Bluetooth speaker', 2, true]);
      assert.equal((await call(asCarol, `${listUrl}/items/${missingId}`, 'PATCH', { checked: true })).status, 404);
      assert.equal((await call(asCarol, `${listUrl}/items/${speaker.id}`, 'PATCH', {})).status, 400);

      // Untick everything (packing for the way home), rename, delete an item.
      const reset = await call(asCarol, `${listUrl}/reset`, 'POST');
      assert.ok(reset.data.items.every((item) => !item.checked && item.checked_by === null));
      assert.equal((await call(asCarol, listUrl, 'PATCH', { title: 'Family packing' })).data.title, 'Family packing');
      assert.equal((await call(asCarol, `${listUrl}/items/${speaker.id}`, 'DELETE')).data.items.length, sizeBefore - 1);
      assert.equal((await call(asCarol, `${listUrl}/items/${speaker.id}`, 'DELETE')).status, 404);

      // At most 300 items per list.
      const big = (await post(`/api/trips/${trip.id}/checklists`, { title: 'Big' })).data;
      const fifty = Array.from({ length: 50 }, (_, i) => ({ text: `Thing ${i}` }));
      for (let round = 0; round < 6; round += 1) assert.equal((await post(`/api/checklists/${big.id}/items`, { items: fifty })).status, 201);
      assert.equal((await post(`/api/checklists/${big.id}/items`, { items: [{ text: 'One too many' }] })).status, 400);
      assert.equal((await del(`/api/checklists/${big.id}`)).status, 204);

      // Leaving the trip removes your personal lists there and unassigns your items.
      assert.equal((await call(asDave, `/api/trips/${trip.id}/members/${dave.id}`, 'DELETE')).status, 204);
      assert.equal(await Checklist.countDocuments({ _id: mine.data.id }), 0);
      assert.equal((await request(listUrl)).data.items.find((item) => item.id === dryBag.id).assigned_to, null);
      assert.equal((await call(asDave, listUrl)).status, 404);

      // Deleting the trip deletes its lists.
      assert.equal((await del(`/api/trips/${trip.id}`)).status, 204);
      assert.equal(await Checklist.countDocuments({ trip_id: trip.id }), 0);
    });
    await t.test('places: search is cached and validated, pins are stored on plan items and diary entries', async () => {
      // Photon's GeoJSON becomes a short name, a readable address and rounded coordinates.
      assert.deepEqual(fromPhoton({
        geometry: { coordinates: [-9.1296491234, 38.7128092] },
        properties: { osm_type: 'W', osm_id: 244882245, osm_value: 'hotel', name: 'Hotel Convento do Salvador', street: 'Rua do Salvador', housenumber: '2b', city: 'Lisbon', country: 'Portugal', countrycode: 'PT' },
      }), { name: 'Hotel Convento do Salvador', address: 'Rua do Salvador 2b, Lisbon, Portugal', lat: 38.712809, lng: -9.129649, country_code: 'PT', provider_id: 'osm:W244882245', kind: 'hotel' });
      assert.equal(fromPhoton({ geometry: { coordinates: [1, 2] }, properties: {} }), null);

      let calls = 0;
      setGeoProvider(async ({ q, lat }) => {
        calls += 1;
        if (q === 'broken') throw new Error('down');
        return [{ name: q, address: null, lat: lat ?? 38.7, lng: -9.1, country_code: 'PT', provider_id: `osm:N${calls}`, kind: 'city' }];
      });
      const search = (query) => request(`/api/places/lookup?${query}`);
      const first = await search('q=Alfama');
      assert.equal(first.status, 200);
      assert.equal(first.data[0].name, 'Alfama');
      assert.equal((await search('q=%20alfama%20')).data[0].provider_id, 'osm:N1'); // same search, from the cache
      assert.equal(calls, 1);
      assert.equal((await search('q=Alfama&lat=41.15&lng=-8.61')).data[0].lat, 41.15); // a different bias is a different search
      assert.equal(calls, 2);
      assert.equal((await search('q=a')).status, 400);
      assert.equal((await search('q=Alfama&lat=38.7')).status, 400);
      assert.equal((await search('q=Alfama&lat=95&lng=0')).status, 400);
      assert.equal((await search('q=broken')).status, 503);

      // Photon is down: while typing, searches fail at once (Photon is skipped for a minute);
      // a search sent with Enter (submit=1) goes to Nominatim instead. Same for city search.
      const before = calls;
      const typing = await search('q=Belem');
      assert.equal(typing.status, 503);
      assert.match(typing.data.error, /Press Enter/);
      assert.equal(calls, before);
      const asked = [];
      setExternalFetch(async (input) => {
        asked.push(String(input));
        if (String(input).includes('featureType=settlement')) {
          return Response.json([
            { osm_type: 'relation', osm_id: 8480923, lat: '43.34', lon: '17.81', name: 'Mostar', addresstype: 'city', type: 'administrative', address: { state: 'Federation of Bosnia and Herzegovina', country_code: 'ba' } },
            { osm_type: 'node', osm_id: 5, lat: '43.3', lon: '17.8', name: 'Mostarski Gradac', addresstype: 'village', address: { country_code: 'ba' } },
          ]);
        }
        return Response.json([
          { osm_type: 'node', osm_id: 7, lat: '38.6916', lon: '-9.216', name: 'Belém Tower', type: 'attraction', address: { road: 'Avenida de Brasília', city: 'Lisbon', country: 'Portugal', country_code: 'pt' } },
          { osm_type: 'node', osm_id: 7, lat: '38.6916', lon: '-9.216', name: 'Belém Tower (again)' },
        ]);
      });
      const backup = await search('q=Belem&lat=38.7&lng=-9.1&submit=1');
      assert.equal(backup.status, 200);
      assert.deepEqual(backup.data, [{ name: 'Belém Tower', address: 'Avenida de Brasília, Lisbon, Portugal', lat: 38.6916, lng: -9.216, country_code: 'PT', provider_id: 'osm:N7', kind: 'attraction' }]);
      assert.match(asked[0], /^https:\/\/nominatim\.openstreetmap\.org\/search\?q=Belem&format=jsonv2&.*viewbox=/);
      assert.equal((await search('q=Belem&lat=38.7&lng=-9.1')).status, 200); // now cached for typing too
      assert.equal((await request('/api/places/search?q=Mostar&country=BA')).status, 503);
      const cities = await request('/api/places/search?q=Mostar&country=BA&submit=1');
      assert.deepEqual(cities.data, [{ place_id: 'R8480923', name: 'Mostar', country_code: 'BA', region: 'Federation of Bosnia and Herzegovina', latitude: 43.34, longitude: 17.81 }]);
      assert.match(asked[1], /featureType=settlement&countrycodes=ba/);
      assert.equal(calls, before); // Photon was never asked meanwhile
      assert.equal((await search('q=Belem&submit=yes')).status, 400);
      setExternalFetch((...args) => fetch(...args));
      clearExternalCache();
      assert.equal((await request('/api/places/lookup?q=Alfama', { as: null })).status, 401);
      setGeoProvider(null);

      // Pins: stored on the record, validated, removable.
      const pin = { name: 'Hotel Convento do Salvador', address: 'Rua do Salvador 2b, Lisbon', lat: 38.712809, lng: -9.129649, country_code: 'PT', provider_id: 'osm:W244882245' };
      const hotel = (await request(`/api/activities?trip_id=${aliceTrip}`)).data.find((row) => row.title === 'Hotel Alfama');
      const pinned = await patch(`/api/activities/${hotel.id}`, { place: pin });
      assert.equal(pinned.status, 200);
      assert.deepEqual(pinned.data.place, pin);
      assert.equal((await patch(`/api/activities/${hotel.id}`, { place: { ...pin, lat: 91 } })).status, 400);
      assert.equal((await patch(`/api/activities/${hotel.id}`, { place: { name: 'No coordinates' } })).status, 400);
      assert.equal((await patch(`/api/activities/${hotel.id}`, { place: { ...pin, extra: true } })).status, 400);
      const museum = await post('/api/activities', { trip_id: aliceTrip, category: 'activity', title: 'Tile museum', activity_date: '2027-06-02', place: { name: 'Museu do Azulejo', lat: 38.7247, lng: -9.1136 } });
      assert.equal(museum.status, 201);
      assert.deepEqual([museum.data.place.address, museum.data.place.country_code], [null, null]);
      assert.equal((await patch(`/api/activities/${museum.data.id}`, { place: null })).data.place, null);
      assert.equal((await del(`/api/activities/${museum.data.id}`)).status, 204);
      const entry = await post('/api/diary-entries', { trip_id: aliceTrip, title: 'Viewpoint', place: { name: 'Miradouro da Graça', lat: 38.7163, lng: -9.1317 } });
      assert.equal(entry.data.place.name, 'Miradouro da Graça');
      assert.equal((await del(`/api/diary-entries/${entry.data.id}`)).status, 204);
    });
    await t.test('public share links: owner-only, read-only, nothing private leaks, revocable', async () => {
      const bobToken = jwt.sign({ email: bob.email, ver: 0 }, auth.jwtSecret, { subject: bob.id, jwtid: 'bob-share', expiresIn: '1h' });
      assert.equal((await request(`/api/trips/${aliceTrip}/share-links`, { as: bobToken, method: 'POST', body: {} })).status, 404);
      const link = await post(`/api/trips/${aliceTrip}/share-links`, { label: 'Family' });
      assert.equal(link.status, 201);
      assert.match(link.data.token, /^[A-Za-z0-9_-]{43}$/);
      assert.deepEqual([link.data.show_plan, link.data.show_diary, link.data.expires_at, link.data.token_hash], [true, false, null, undefined]);
      const listed = (await request(`/api/trips/${aliceTrip}/share-links`)).data;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].token, undefined);
      assert.equal(listed[0].token_hash, undefined);

      await post('/api/diary-entries', { trip_id: aliceTrip, title: 'Public postcard', content: 'Sunny!', visibility: 'public' });
      await post('/api/diary-entries', { trip_id: aliceTrip, title: 'Private thoughts' });

      // A visitor needs no account.
      const view = async (token) => {
        const response = await fetch(`${base}/api/public/trips/${token}`);
        return { status: response.status, headers: response.headers, data: await response.json() };
      };
      const first = await view(link.data.token);
      assert.equal(first.status, 200);
      assert.equal(first.headers.get('cache-control'), 'no-store');
      assert.match(first.headers.get('x-robots-tag'), /noindex/);
      assert.equal(first.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(first.data.trip.title, 'Summer');
      assert.ok(first.data.plan.some((item) => item.title === 'Hotel Alfama'));
      // Map pins are shown, but not where they came from.
      assert.deepEqual(first.data.plan.find((item) => item.title === 'Hotel Alfama').place, { name: 'Hotel Convento do Salvador', address: 'Rua do Salvador 2b, Lisbon', lat: 38.712809, lng: -9.129649 });
      assert.equal(first.data.diary, null);
      const text = JSON.stringify(first.data);
      for (const hidden of ['"id"', 'provider_id', 'osm:', 'user_id', 'trip_id', 'location_id', 'cost', 'budget', 'amount', 'Taxi', '@example.com', 'Private thoughts']) {
        assert.ok(!text.includes(hidden), `public view must not contain ${hidden}`);
      }

      // The owner turns on the diary: only entries marked public appear.
      assert.equal((await patch(`/api/trips/${aliceTrip}/share-links/${link.data.id}`, { show_diary: true, show_plan: false })).data.show_diary, true);
      const second = await view(link.data.token);
      assert.deepEqual(second.data.diary.map((entry) => entry.title), ['Public postcard']);
      assert.equal(second.data.plan, null);
      assert.equal((await request(`/api/trips/${aliceTrip}/share-links`)).data[0].view_count, 2);
      assert.equal((await request(`/api/trips/${aliceTrip}/share-links/${link.data.id}`, { as: bobToken, method: 'PATCH', body: { show_plan: true } })).status, 404);

      // Unknown, malformed, expired and deleted links stop working.
      assert.equal((await view('x'.repeat(43))).status, 404);
      assert.equal((await view('short')).status, 400);
      const shortLived = await post(`/api/trips/${aliceTrip}/share-links`, { expires_in_days: 1 });
      assert.ok(new Date(shortLived.data.expires_at) > new Date());
      await ShareLink.updateOne({ _id: shortLived.data.id }, { expires_at: new Date(Date.now() - 1000) });
      assert.equal((await view(shortLived.data.token)).status, 404);
      assert.equal((await post(`/api/trips/${aliceTrip}/share-links`, { expires_in_days: 0 })).status, 400);
      assert.equal((await del(`/api/trips/${aliceTrip}/share-links/${link.data.id}`)).status, 204);
      assert.equal((await view(link.data.token)).status, 404);
      await post(`/api/trips/${aliceTrip}/share-links`, {}); // removed with the trip below
    });
    await t.test('export returns all of my data and nothing of others', async () => {
      const response = await fetch(`${base}/api/me/export`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-disposition'), /^attachment; filename="?wanderly-export-\d{4}-\d{2}-\d{2}\.json"?$/);
      const data = await response.json();
      assert.equal(data.account.email, 'alice@example.com');
      assert.equal(data.account.password_hash, undefined);
      assert.deepEqual(data.trips.map((row) => row.id), [aliceTrip]);
      const everything = [...data.trips, ...data.activities, ...data.expenses, ...data.diary_entries, ...data.countries, ...data.locations];
      assert.ok(everything.length > 3);
      assert.ok(everything.every((row) => row.user_id === data.account.id));
    });
    await t.test('changing the password signs out old sessions and keeps the new one', async () => {
      const other = (await post('/api/auth/login', { email: 'alice@example.com', password: 'correct-password' }, { as: null })).data.session.access_token;
      assert.equal((await request('/api/auth/password', { method: 'PATCH', body: { current_password: 'wrong', new_password: 'brand-new-password' } })).status, 401);
      assert.equal((await request('/api/auth/password', { method: 'PATCH', body: { current_password: 'correct-password', new_password: 'short' } })).status, 400);
      assert.equal((await request('/api/auth/password', { method: 'PATCH', body: { current_password: 'correct-password', new_password: 'correct-password' } })).status, 400);
      const changed = await request('/api/auth/password', { method: 'PATCH', body: { current_password: 'correct-password', new_password: 'brand-new-password' } });
      assert.equal(changed.status, 200);
      assert.equal((await request('/api/me', { as: other })).status, 401);
      assert.equal((await request('/api/me', { as: token })).status, 401);
      token = changed.data.session.access_token;
      assert.equal((await request('/api/me')).status, 200);
      assert.equal((await post('/api/auth/login', { email: 'alice@example.com', password: 'correct-password' }, { as: null })).status, 401);
      assert.equal((await post('/api/auth/login', { email: 'alice@example.com', password: 'brand-new-password' }, { as: null })).status, 200);
    });
    await t.test('deleting a trip deletes everything in it, from all members, plus its invites', async () => {
      await post('/api/diary-entries', { title: 'Last day', trip_id: aliceTrip });
      const carol = await User.findOne({ email: 'carol@example.com' });
      assert.ok(await Activity.exists({ trip_id: aliceTrip, user_id: carol._id })); // another member's item
      assert.ok(await TripInvite.countDocuments({ trip_id: aliceTrip }) >= 1);
      assert.equal((await del(`/api/trips/${aliceTrip}`)).status, 204);
      for (const model of [Activity, Expense, DiaryEntry, TripMember, TripInvite, ShareLink, Checklist]) assert.equal(await model.countDocuments({ trip_id: aliceTrip }), 0, model.modelName);
      assert.equal(await Activity.countDocuments({ trip_id: bobTrip._id }), 1);
    });
    await t.test('deleting the account needs the password and removes all of my data only', async () => {
      const aliceId = (await request('/api/me')).data.id;
      const lastTrip = (await post('/api/trips', validTrip)).data;
      // A photo in my own trip is both a trip file and in my folder: both clean-ups find it.
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
      const uploaded = await fetch(`${base}/api/storage/trip-photos?trip_id=${lastTrip.id}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` }, body: jpeg });
      const tripPhoto = (await uploaded.json()).path;
      await patch(`/api/trips/${lastTrip.id}`, { cover_image_path: tripPhoto });
      assert.equal((await request('/api/auth/account', { method: 'DELETE', body: { password: 'wrong' } })).status, 401);
      assert.equal((await request('/api/auth/account', { method: 'DELETE', body: { password: 'brand-new-password' } })).status, 204);
      assert.equal((await request('/api/me')).status, 401);
      for (const model of [Trip, Activity, Expense, DiaryEntry, Country, City, Location]) assert.equal(await model.countDocuments({ user_id: aliceId }), 0, model.modelName);
      assert.equal(await Profile.countDocuments({ _id: aliceId }), 0);
      const { fileExists } = await import('../dist/services/storage.service.js');
      assert.equal(await fileExists('avatars', globalThis.aliceAvatarPath), false); // photos go with the account
      assert.equal(await fileExists('trip-photos', tripPhoto), false);
      assert.equal(await User.countDocuments({ email: 'alice@example.com' }), 0);
      assert.ok(await User.exists({ _id: bob._id }));
      assert.equal(await Trip.countDocuments({ user_id: bob._id }), 1);
      assert.equal((await post('/api/auth/login', { email: 'alice@example.com', password: 'brand-new-password' }, { as: null })).status, 401);
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  }
});
