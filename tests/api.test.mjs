import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../dist/app.js';
import { connectDatabase, disconnectDatabase } from '../dist/config/database.js';
import { Activity, Country, DiaryEntry, Expense, Location, Profile, Trip, User } from '../dist/models/index.js';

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
      assert.equal(operations.length, 40); // 39 API routes + /health
      const tripBody = openApiDocument.paths['/api/trips'].post.requestBody.content['application/json'].schema;
      assert.deepEqual(tripBody.required.sort(), ['destination', 'end_date', 'start_date', 'title']);
      assert.equal(tripBody.additionalProperties, false);
      for (const [path, item] of Object.entries(openApiDocument.paths)) {
        for (const [method, operation] of Object.entries(item)) {
          const example = operation.requestBody?.content['application/json'].example;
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
    await t.test('deleting a trip deletes its plan items, expenses and diary entries', async () => {
      await post('/api/diary-entries', { title: 'Last day', trip_id: aliceTrip });
      assert.equal((await del(`/api/trips/${aliceTrip}`)).status, 204);
      for (const model of [Activity, Expense, DiaryEntry]) assert.equal(await model.countDocuments({ trip_id: aliceTrip }), 0);
      assert.equal(await Activity.countDocuments({ trip_id: bobTrip._id }), 1);
    });
    await t.test('deleting the account needs the password and removes all of my data only', async () => {
      const aliceId = (await request('/api/me')).data.id;
      await post('/api/trips', validTrip);
      assert.equal((await request('/api/auth/account', { method: 'DELETE', body: { password: 'wrong' } })).status, 401);
      assert.equal((await request('/api/auth/account', { method: 'DELETE', body: { password: 'brand-new-password' } })).status, 204);
      assert.equal((await request('/api/me')).status, 401);
      for (const model of [Trip, Activity, Expense, DiaryEntry, Country, Location]) assert.equal(await model.countDocuments({ user_id: aliceId }), 0, model.modelName);
      assert.equal(await Profile.countDocuments({ _id: aliceId }), 0);
      assert.equal(await User.countDocuments(), 1); // Bob
      assert.equal(await Trip.countDocuments({ user_id: bob._id }), 1);
      assert.equal((await post('/api/auth/login', { email: 'alice@example.com', password: 'brand-new-password' }, { as: null })).status, 401);
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  }
});
