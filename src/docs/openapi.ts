import { z } from 'zod';
import { createActivity, updateActivity } from '../validators/activity.validator.js';
import { aiChatRequest, aiPlanRequest } from '../validators/ai.validator.js';
import { capsuleNote, createCapsule } from '../validators/capsule.validator.js';
import { createCity, updateCity } from '../validators/city.validator.js';
import { addItems, createChecklist, updateChecklist, updateItem } from '../validators/checklist.validator.js';
import { changePassword, deleteAccount, login, register } from '../validators/auth.validator.js';
import { createLocation, updateLocation } from '../validators/location.validator.js';
import { createInvite, updateMember } from '../validators/member.validator.js';
import { createShareLink, updateShareLink } from '../validators/share-link.validator.js';
import { createCountry, updateCountry } from '../validators/country.validator.js';
import { createDiary, updateDiary } from '../validators/diary.validator.js';
import { createExpense, createSettlement, updateExpense } from '../validators/expense.validator.js';
import { updateProfile } from '../validators/profile.validator.js';
import { createTrip, updateTrip } from '../validators/trip.validator.js';

/**
 * OpenAPI description shown by Swagger UI at /api-docs.
 * Request bodies are generated from the Zod validators, so the docs follow the real rules.
 */

// Zod schema -> JSON Schema for a request body.
function schema(zodSchema: z.ZodType) {
  const json: Record<string, unknown> = z.toJSONSchema(zodSchema, { io: 'input', unrepresentable: 'any' });
  delete json.$schema; // OpenAPI documents declare the JSON Schema version themselves.
  return json;
}

const json = (body: object) => ({ content: { 'application/json': { schema: body } } });
// The example is what Try it out fills in; PATCH examples hold one field, because PATCH changes only the sent fields.
const body = (zodSchema: z.ZodType, example: object) => ({
  required: true,
  content: { 'application/json': { schema: schema(zodSchema), example } },
});
const TRIP_ID = '000000000000000000000000'; // replace with an ID from GET /api/trips
const errorResponse = (description: string) => ({ description, ...json({ $ref: '#/components/schemas/Error' }) });
const ok = (description: string) => ({ description, ...json({ type: 'object' }) });

const errors = {
  400: errorResponse('Invalid request data'),
  401: errorResponse('Missing or invalid token'),
};
const idParameter = { name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } };
const inviteTokenParameter = { name: 'token', in: 'path', required: true, description: 'Secret token from the invite link', schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } };
const pageParameters = [
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
  { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
];
const tripIdFilter = { name: 'trip_id', in: 'query', description: 'Only rows of this trip', schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } };

type Resource = {
  path: string;
  tag: string;
  name: string;
  plural: string;
  create: z.ZodType;
  update: z.ZodType;
  examples: { create: object; update: object };
  listParameters: object[];
};

// The five CRUD operations every resource has: list, create, get one, update, delete.
function crudPaths({ path, tag, name, plural, create, update, examples, listParameters }: Resource) {
  const notFound = errorResponse(`${name} not found`);
  return {
    [path]: {
      get: { tags: [tag], summary: `List my ${plural}`, parameters: listParameters, responses: { 200: ok('Array of rows'), ...errors } },
      post: { tags: [tag], summary: `Create a ${name.toLowerCase()}`, requestBody: body(create, examples.create), responses: { 201: ok('Created row'), ...errors, 404: notFound, 409: errorResponse('Already exists') } },
    },
    [`${path}/{id}`]: {
      parameters: [idParameter],
      get: { tags: [tag], summary: `Get one ${name.toLowerCase()}`, responses: { 200: ok('One row'), ...errors, 404: notFound } },
      patch: { tags: [tag], summary: `Update a ${name.toLowerCase()} (only the sent fields)`, requestBody: body(update, examples.update), responses: { 200: ok('Updated row'), ...errors, 404: notFound } },
      delete: { tags: [tag], summary: `Delete a ${name.toLowerCase()}`, responses: { 204: { description: 'Deleted' }, ...errors, 404: notFound } },
    },
  };
}

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Wanderly API',
    version: '0.1.0',
    description: 'Travel planner and journal API. Run Register or Login, copy session.access_token (a JWT signed by this API), click Authorize and paste it. In plan, spending and diary examples, replace trip_id with an ID from GET /api/trips. PATCH changes only the fields you send.',
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: ['Health', 'Auth', 'Profile', 'Trips', 'Trip plan', 'Spending', 'Diary', 'Countries', 'Locations', 'Sharing', 'Group spending', 'Places', 'Checklists', 'Storage', 'Cities', 'Explore', 'Feed and people', 'AI', 'Time capsules', 'Friends'].map((name) => ({ name })),
  security: [{ bearerAuth: [] }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: { type: 'string' },
          details: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } },
        },
        required: ['error'],
      },
    },
  },
  paths: {
    '/health': {
      get: { tags: ['Health'], summary: 'Check that the server is running', security: [], responses: { 200: ok('Server is running') } },
    },
    '/api/auth/register': {
      post: { tags: ['Auth'], summary: 'Create an account', security: [], requestBody: body(register, { email: 'test@example.com', password: 'your-test-password' }), responses: { 201: ok('User and session'), 400: errors[400], 409: errorResponse('Account already exists') } },
    },
    '/api/auth/login': {
      post: { tags: ['Auth'], summary: 'Sign in and get an access token', security: [], requestBody: body(login, { email: 'test@example.com', password: 'your-test-password' }), responses: { 200: ok('User and session.access_token'), 400: errors[400], 401: errorResponse('Wrong email or password') } },
    },
    '/api/auth/logout': {
      post: { tags: ['Auth'], summary: 'End the current session', responses: { 204: { description: 'Signed out' }, 401: errors[401] } },
    },
    '/api/auth/password': {
      patch: { tags: ['Auth'], summary: 'Change my password (signs out all other sessions)', requestBody: body(changePassword, { current_password: 'your-test-password', new_password: 'a-new-test-password' }), responses: { 200: ok('User and a new session'), ...errors, 401: errorResponse('Wrong current password or invalid token') } },
    },
    '/api/auth/account': {
      delete: { tags: ['Auth'], summary: 'Delete my account and all my data', requestBody: body(deleteAccount, { password: 'your-test-password' }), responses: { 204: { description: 'Account deleted' }, ...errors, 401: errorResponse('Wrong password or invalid token') } },
    },
    '/api/me': {
      get: { tags: ['Auth'], summary: 'Current user from the token', responses: { 200: ok('User ID and email'), 401: errors[401] } },
    },
    '/api/me/export': {
      get: { tags: ['Auth'], summary: 'Download all my data as JSON', responses: { 200: ok('Account, profile, trips, plan items, expenses, diary, countries and locations'), 401: errors[401] } },
    },
    '/api/trips/{id}/members': {
      parameters: [idParameter],
      get: { tags: ['Sharing'], summary: 'List the trip owner and members (any member)', responses: { 200: ok('Array of { user_id, email, role, joined_at }'), ...errors, 404: errorResponse('Trip not found') } },
    },
    '/api/trips/{id}/members/{userId}': {
      parameters: [idParameter, { ...idParameter, name: 'userId' }],
      patch: { tags: ['Sharing'], summary: 'Change the role of a member (owner only)', requestBody: body(updateMember, { role: 'viewer' }), responses: { 200: ok('New role'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip or member not found') } },
      delete: { tags: ['Sharing'], summary: 'Remove a member (owner), or leave the trip (your own user ID)', responses: { 204: { description: 'Removed' }, ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip or member not found') } },
    },
    '/api/trips/{id}/invites': {
      parameters: [idParameter],
      get: { tags: ['Sharing'], summary: 'List active invite links (owner only; tokens are not shown again)', responses: { 200: ok('Array of invites'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip not found') } },
      post: { tags: ['Sharing'], summary: 'Create an invite link (owner only); the token is shown only once', requestBody: body(createInvite, { role: 'editor', expires_in_days: 7 }), responses: { 201: ok('Invite with its secret token'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip not found') } },
    },
    '/api/trips/{id}/invites/{inviteId}': {
      parameters: [idParameter, { ...idParameter, name: 'inviteId' }],
      delete: { tags: ['Sharing'], summary: 'Revoke an invite link (owner only)', responses: { 204: { description: 'Revoked' }, ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip or invite not found') } },
    },
    '/api/invites/{token}': {
      parameters: [inviteTokenParameter],
      get: { tags: ['Sharing'], summary: 'Preview an invite: trip, role, already a member?', responses: { 200: ok('Invite preview'), ...errors, 404: errorResponse('Invalid or expired invite') } },
    },
    '/api/invites/{token}/accept': {
      parameters: [inviteTokenParameter],
      post: { tags: ['Sharing'], summary: 'Join the trip with this invite', responses: { 200: ok('The trip with your role'), ...errors, 404: errorResponse('Invalid or expired invite') } },
    },
    '/api/trips/{id}/share-links': {
      parameters: [idParameter],
      get: { tags: ['Sharing'], summary: 'List public share links with view counts (owner only; tokens are not shown again)', responses: { 200: ok('Array of share links'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip not found') } },
      post: { tags: ['Sharing'], summary: 'Create a public read-only link (owner only); the token is shown only once', requestBody: body(createShareLink, { label: 'Family', show_plan: true, show_diary: true }), responses: { 201: ok('Share link with its secret token'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip not found') } },
    },
    '/api/trips/{id}/share-links/{linkId}': {
      parameters: [idParameter, { ...idParameter, name: 'linkId' }],
      patch: { tags: ['Sharing'], summary: 'Change what a share link shows (owner only)', requestBody: body(updateShareLink, { show_diary: false }), responses: { 200: ok('Updated share link'), ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip or link not found') } },
      delete: { tags: ['Sharing'], summary: 'Delete (revoke) a share link (owner only)', responses: { 204: { description: 'Revoked' }, ...errors, 403: errorResponse('Not the owner'), 404: errorResponse('Trip or link not found') } },
    },
    '/api/public/trips/{token}': {
      parameters: [{ ...inviteTokenParameter, description: 'Secret token from the share link' }],
      get: { tags: ['Sharing'], summary: 'Public view of a shared trip (no sign-in): trip, plan and public diary entries', security: [], responses: { 200: ok('{ trip, plan, diary } without costs, IDs or private data'), 400: errors[400], 404: errorResponse('Invalid or expired link'), 429: errorResponse('Too many requests') } },
    },
    '/api/trips/{id}/balances': {
      parameters: [idParameter],
      get: { tags: ['Group spending'], summary: 'Who paid what, each share, balances and suggested paybacks (in the trip currency)', responses: { 200: ok('{ currency, total_spent, members[], settle_up[] }'), ...errors, 404: errorResponse('Trip not found') } },
    },
    '/api/trips/{id}/settlements': {
      parameters: [idParameter],
      post: { tags: ['Group spending'], summary: 'Record a payback between two members', requestBody: body(createSettlement, { to_user_id: TRIP_ID, amount: 20 }), responses: { 201: ok('The payment, stored as an expense with is_settlement: true'), ...errors, 403: errorResponse('Viewers can only record their own payments'), 404: errorResponse('Trip not found') } },
    },
    '/api/currencies/rate': {
      get: { tags: ['Group spending'], summary: 'Exchange rate preview (Frankfurter, cached)', parameters: [
        { name: 'from', in: 'query', required: true, schema: { type: 'string', pattern: '^[A-Z]{3}$' }, example: 'EUR' },
        { name: 'to', in: 'query', required: true, schema: { type: 'string', pattern: '^[A-Z]{3}$' }, example: 'BAM' },
        { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
      ], responses: { 200: ok('{ from, to, date, rate, rate_date, source }'), 400: errors[400], 401: errors[401], 503: errorResponse('Rate service unavailable') } },
    },
    '/api/checklist-templates': {
      get: { tags: ['Checklists'], summary: 'Ready-made lists: essentials, beach, city, winter, hiking, business, before you go', responses: { 200: ok('[{ id, title, kind, description, items[] }]'), 401: errors[401] } },
    },
    '/api/trips/{id}/checklists': {
      parameters: [idParameter],
      get: { tags: ['Checklists'], summary: 'The trip\'s shared lists and my personal ones, each with can_edit', responses: { 200: ok('Array of lists with items'), ...errors, 404: errorResponse('Trip not found') } },
      post: { tags: ['Checklists'], summary: 'Create a list, optionally from templates (shared: owner or editor; personal: anyone in the trip)', requestBody: body(createChecklist, { templates: ['essentials', 'beach'], personal: false }), responses: { 201: ok('The list with its items'), ...errors, 403: errorResponse('Viewers can only make personal lists'), 404: errorResponse('Trip not found') } },
    },
    '/api/checklists/{id}': {
      parameters: [idParameter],
      get: { tags: ['Checklists'], summary: 'Get a list', responses: { 200: ok('List'), ...errors, 404: errorResponse('List not found') } },
      patch: { tags: ['Checklists'], summary: 'Rename a list', requestBody: body(updateChecklist, { title: 'Family packing' }), responses: { 200: ok('List'), ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('List not found') } },
      delete: { tags: ['Checklists'], summary: 'Delete a list', responses: { 204: { description: 'Deleted' }, ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('List not found') } },
    },
    '/api/checklists/{id}/items': {
      parameters: [idParameter],
      post: { tags: ['Checklists'], summary: 'Add items ({ items: [...] }, up to 50) or a template\'s missing items ({ template })', requestBody: body(addItems, { items: [{ text: 'Sunscreen', category: 'Toiletries' }] }), responses: { 201: ok('List'), ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('List not found') } },
    },
    '/api/checklists/{id}/items/{itemId}': {
      parameters: [idParameter, { name: 'itemId', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{24}$' } }],
      patch: { tags: ['Checklists'], summary: 'Change or tick off an item (viewers may tick items assigned to them)', requestBody: body(updateItem, { checked: true }), responses: { 200: ok('List'), ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('Item not found') } },
      delete: { tags: ['Checklists'], summary: 'Delete an item', responses: { 200: ok('List'), ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('Item not found') } },
    },
    '/api/checklists/{id}/reset': {
      parameters: [idParameter],
      post: { tags: ['Checklists'], summary: 'Untick every item, e.g. to pack for the way home', responses: { 200: ok('List'), ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('List not found') } },
    },
    '/api/places/search': {
      get: { tags: ['Cities'], summary: 'Search cities and towns (Photon / OpenStreetMap, cached for a day), like the app', parameters: [
        { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 100 }, example: 'Mostar' },
        { name: 'country', in: 'query', schema: { type: 'string', pattern: '^[A-Z]{2}$' }, example: 'BA' },
        { name: 'lat', in: 'query', schema: { type: 'number' }, description: 'With lon: rank places near this point first (e.g. the capital)' },
        { name: 'lon', in: 'query', schema: { type: 'number' } },
        { name: 'submit', in: 'query', schema: { type: 'string', enum: ['1', 'true'] }, description: 'Send when the user pressed Enter: if Photon is down, Nominatim answers instead (never while typing)' },
      ], responses: { 200: ok('Up to 10 [{ place_id, name, country_code, region, latitude, longitude }]'), 400: errors[400], 401: errors[401], 503: errorResponse('City search unavailable; while Photon is down, only with submit=1') } },
    },
    '/api/explore/featured': {
      get: { tags: ['Explore'], summary: '20 featured destinations in 5 themes, with Wikipedia photo and text (one batched request, cached 7 days)', responses: { 200: ok('{ themes[], destinations[], sources }'), 401: errors[401], 502: errorResponse('Wikipedia not reachable') } },
    },
    '/api/explore/countries/{code}': {
      parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string', pattern: '^[A-Z]{2}$' }, example: 'BA' }],
      get: { tags: ['Explore'], summary: 'Capital, population, languages, currencies (Wikidata), about (Wikipedia), weather in the capital (Open-Meteo), next holidays (Nager.Date)', responses: { 200: ok('Country facts'), 400: errors[400], 401: errors[401], 404: errorResponse('Country not found') } },
    },
    '/api/explore/places/{title}': {
      parameters: [{ name: 'title', in: 'path', required: true, schema: { type: 'string' }, example: 'Kyoto' }],
      get: { tags: ['Explore'], summary: 'A place: Wikipedia summary and the weather there', responses: { 200: ok('Place'), 401: errors[401], 404: errorResponse('Nothing found about this place') } },
    },
    '/api/explore/cover': {
      get: { tags: ['Explore'], summary: 'A photo for a trip without its own cover: the destination city from Wikipedia, else the capital of its country (flags and maps are skipped)', parameters: [
        { name: 'destination', in: 'query', required: true, schema: { type: 'string', minLength: 1, maxLength: 200 }, example: 'Lisbon, Portugal' },
      ], responses: { 200: ok('{ image, title, url, kind: destination | capital, country_code } or { image: null }'), 400: errors[400], 401: errors[401] } },
    },
    '/api/explore/holidays': {
      get: { tags: ['Explore'], summary: 'Upcoming public holidays in up to 10 countries, soonest first', parameters: [
        { name: 'countries', in: 'query', required: true, schema: { type: 'string' }, example: 'IT,JP' },
        { name: 'days', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 365, default: 90 } },
      ], responses: { 200: ok('[{ date, name, local_name, country_code }]'), 400: errors[400], 401: errors[401] } },
    },
    '/api/cities': {
      get: { tags: ['Cities'], summary: 'My cities, A–Z (optionally ?country=BA)', parameters: [{ name: 'country', in: 'query', schema: { type: 'string', pattern: '^[A-Z]{2}$' } }], responses: { 200: ok('Array of cities'), ...errors } },
      post: { tags: ['Cities'], summary: 'Add a city from the city search', requestBody: body(createCity, { place_id: 'R1855364', name: 'Mostar', country_code: 'BA', region: 'Federation of Bosnia and Herzegovina', latitude: 43.34, longitude: 17.81, status: 'visited' }), responses: { 201: ok('City'), ...errors, 409: errorResponse('This city is already on your list.') } },
    },
    '/api/cities/{id}': {
      parameters: [idParameter],
      patch: { tags: ['Cities'], summary: 'Change status or visit date (moving to the wishlist clears visited_at)', requestBody: body(updateCity, { status: 'wishlist' }), responses: { 200: ok('City'), ...errors, 404: errorResponse('City not found') } },
      delete: { tags: ['Cities'], summary: 'Remove a city', responses: { 204: { description: 'Removed' }, ...errors, 404: errorResponse('City not found') } },
    },
    '/api/places/lookup': {
      get: { tags: ['Places'], summary: 'Search any place to pin on plan items and diary entries (Photon / OpenStreetMap, cached)', parameters: [
        { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 200 }, example: 'Hotel Alfama Lisbon' },
        { name: 'lat', in: 'query', schema: { type: 'number' }, description: 'With lng: rank results near this point first' },
        { name: 'lng', in: 'query', schema: { type: 'number' } },
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 10, default: 6 } },
        { name: 'submit', in: 'query', schema: { type: 'string', enum: ['1', 'true'] }, description: 'Send when the user pressed Enter: if Photon is down, Nominatim answers instead (never while typing)' },
      ], responses: { 200: ok('[{ name, address, lat, lng, country_code, provider_id, kind }]'), 400: errors[400], 401: errors[401], 429: errorResponse('More than 30 searches a minute'), 503: errorResponse('Place search unavailable; while Photon is down, only with submit=1') } },
    },
    '/api/storage/{bucket}': {
      parameters: [{ name: 'bucket', in: 'path', required: true, schema: { type: 'string', enum: ['avatars', 'trip-photos'] } },
        { name: 'trip_id', in: 'query', schema: { type: 'string' }, description: 'Required for trip-photos: a trip you are in' }],
      post: { tags: ['Storage'], summary: 'Upload a photo to your own folder (body: the image; JPEG, PNG or WebP, at most 5 MB)',
        requestBody: { required: true, content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
        responses: { 201: ok('{ path: "<your user id>/<file>" } for PATCH /api/profile avatar_path'), 400: errors[400], 401: errors[401], 413: errorResponse('Too large'), 415: errorResponse('Not a JPEG, PNG or WebP image') } },
    },
    '/api/storage/{bucket}/{owner}/{file}': {
      parameters: [
        { name: 'bucket', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'owner', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'file', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'expires', in: 'query', required: true, schema: { type: 'integer' } },
        { name: 'signature', in: 'query', required: true, schema: { type: 'string' } },
      ],
      get: { tags: ['Storage'], summary: 'Read a file through a signed link from the API (e.g. avatar_url); no token needed', security: [], responses: { 200: { description: 'The file' }, 403: errorResponse('Invalid or expired link'), 404: errorResponse('File not found') } },
      delete: { tags: ['Storage'], summary: 'Delete your own file (not while it is your profile photo)', responses: { 204: { description: 'Deleted' }, 401: errors[401], 404: errorResponse('File not found') } },
    },
    '/api/storage/trip-photos/{trip}/{user}/{file}': {
      parameters: [
        { name: 'trip', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'user', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'file', in: 'path', required: true, schema: { type: 'string' } },
      ],
      get: { tags: ['Storage'], summary: 'Read a trip photo through a signed link (cover_url, photo url); no token needed', security: [], responses: { 200: { description: 'The file' }, 403: errorResponse('Invalid or expired link'), 404: errorResponse('File not found') } },
      delete: { tags: ['Storage'], summary: 'The uploader deletes their own unused file', responses: { 204: { description: 'Deleted' }, 401: errors[401], 404: errorResponse('File not found'), 409: errorResponse('Still used as a cover or diary photo') } },
    },
    '/api/diary-entries/{id}/photos': {
      parameters: [idParameter],
      get: { tags: ['Diary'], summary: 'Photos of an entry, each with a signed url (anyone who can read the entry)', responses: { 200: ok('[{ id, storage_path, url, sort_order }]'), ...errors, 404: errorResponse('Entry not found') } },
      post: { tags: ['Diary'], summary: 'Add an uploaded photo to your entry (at most 10)', requestBody: body(z.strictObject({ storage_path: z.string().min(1).max(300) }), { storage_path: '<trip id>/<your id>/<file>.jpg' }), responses: { 201: ok('Photo'), ...errors, 403: errorResponse('Only the author'), 404: errorResponse('Entry not found') } },
    },
    '/api/diary-entries/{id}/photos/{photoId}': {
      parameters: [idParameter, { name: 'photoId', in: 'path', required: true, schema: { type: 'string' } }],
      delete: { tags: ['Diary'], summary: 'Remove a photo from your entry (its file is deleted too)', responses: { 204: { description: 'Removed' }, ...errors, 403: errorResponse('Only the author'), 404: errorResponse('Photo not found') } },
    },
    '/api/trips/{id}/ai/plan': {
      parameters: [idParameter],
      post: { tags: ['AI'], summary: 'Suggested plan items from Google Gemini (owner and editors). Saves nothing: add the picked ones with POST /api/activities', requestBody: body(aiPlanRequest, { wishes: 'Museums, cheap food, a day trip to the coast' }), responses: { 200: ok('{ summary, items: [{ category, title, description, activity_date, start_time, cost }] }'), ...errors, 404: errorResponse('Trip not found'), 429: errorResponse('AI free limit, or more than 10 AI requests a minute'), 502: errorResponse('AI not reachable'), 503: errorResponse('AI busy or not set up (GEMINI_API_KEY)') } },
    },
    '/api/trips/{id}/ai/chat': {
      parameters: [idParameter],
      post: { tags: ['AI'], summary: 'Ask the trip assistant (any member). The browser keeps the history; proposals only for editors and the owner', requestBody: body(aiChatRequest, { messages: [{ role: 'user', content: 'What can we do on a rainy afternoon?' }] }), responses: { 200: ok('{ reply, proposals: [plan items] }'), ...errors, 404: errorResponse('Trip not found'), 429: errorResponse('AI free limit, or more than 10 AI requests a minute'), 502: errorResponse('AI not reachable'), 503: errorResponse('AI busy or not set up (GEMINI_API_KEY)') } },
    },
    '/api/trips/{id}/capsules': {
      parameters: [idParameter],
      get: { tags: ['Time capsules'], summary: "The trip's capsules (any member). notes is null while sealed, for everyone, the author too", responses: { 200: ok('[{ id, title, opens_on, is_open, can_delete, i_added, authors: [{ user_id, name }], notes: null | [{ id, user_id, name, message, has_photo, photo_url, created_at }] }]'), ...errors, 404: errorResponse('Trip not found') } },
      post: { tags: ['Time capsules'], summary: 'Start a capsule with my message (any member, viewers too). opens_on: from tomorrow up to 10 years ahead (UTC)', requestBody: body(createCapsule, { title: 'To our future selves', opens_on: '2027-12-12', message: 'What made you laugh today?' }), responses: { 201: ok('{ id }'), ...errors, 404: errorResponse('Trip not found') } },
    },
    '/api/trips/{id}/capsules/{capsuleId}': {
      parameters: [idParameter, { name: 'capsuleId', in: 'path', required: true, schema: { type: 'string' } }],
      delete: { tags: ['Time capsules'], summary: 'Delete a capsule with all its messages and photos (whoever started it, or the trip owner)', responses: { 204: { description: 'Deleted' }, ...errors, 403: errorResponse('Not allowed'), 404: errorResponse('Time capsule not found.') } },
    },
    '/api/trips/{id}/capsules/{capsuleId}/notes': {
      parameters: [idParameter, { name: 'capsuleId', in: 'path', required: true, schema: { type: 'string' } }],
      post: { tags: ['Time capsules'], summary: 'Seal my message (one per person; a message or a photo)', requestBody: body(capsuleNote, { message: 'See you in a year!' }), responses: { 201: ok('{ id }'), ...errors, 404: errorResponse('Time capsule not found.'), 409: errorResponse('Already sealed one, or the capsule is open') } },
      delete: { tags: ['Time capsules'], summary: 'Take my message (and its photo) out, only while sealed', responses: { 204: { description: 'Removed' }, ...errors, 404: errorResponse('Message not found.'), 409: errorResponse('This capsule is already open.') } },
    },
    '/api/friends': {
      get: { tags: ['Friends'], summary: 'My friends, requests I got and requests I sent (names and photos, never emails)', responses: { 200: ok('{ friends: [person + since], incoming: [{ id, from, sent_at }], outgoing: [{ id, to, sent_at }] }'), 401: errors[401] } },
    },
    '/api/friends/requests': {
      post: { tags: ['Friends'], summary: 'Send a friend request (to someone I share a trip with or whose profile I can open); if they already asked me, we become friends', requestBody: body(z.strictObject({ user_id: z.string() }), { user_id: '665f1c2b9a1b2c3d4e5f6a7b' }), responses: { 201: ok('{ status: request_sent, request_id } or { status: friends }'), ...errors, 404: errorResponse('Person not found.'), 409: errorResponse('Already sent, or already friends'), 429: errorResponse('More than 30 requests an hour') } },
    },
    '/api/friends/requests/{id}/accept': {
      parameters: [idParameter],
      post: { tags: ['Friends'], summary: 'Accept a friend request I got', responses: { 200: ok('{ status: friends }'), ...errors, 404: errorResponse('Friend request not found.') } },
    },
    '/api/friends/requests/{id}': {
      parameters: [idParameter],
      delete: { tags: ['Friends'], summary: 'Decline a request I got, or cancel one I sent', responses: { 204: { description: 'Removed' }, ...errors, 404: errorResponse('Friend request not found.') } },
    },
    '/api/friends/{userId}': {
      parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'string' } }],
      delete: { tags: ['Friends'], summary: 'Unfriend', responses: { 204: { description: 'Removed' }, ...errors, 404: errorResponse('You are not friends.') } },
    },
    '/api/feed': {
      get: { tags: ['Feed and people'], summary: 'Diary entries their authors made public and posted (in_feed), newest first, with author name and photo; never emails or trips', parameters: [
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        { name: 'before', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Older posts: posted_at of the last post shown' },
        { name: 'author', in: 'query', schema: { type: 'string' }, description: "Only this person's posts" },
      ], responses: { 200: ok('[{ id, title, content, entry_date, place, posted_at, mine, author: { id, name, username, avatar_url }, photos: [{ id, url }] }]'), 400: errors[400], 401: errors[401] } },
    },
    '/api/people': {
      get: { tags: ['Feed and people'], summary: 'Find people who have posted, by name or @username (at most 20)', parameters: [
        { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 50 }, example: 'ana' },
      ], responses: { 200: ok('[{ id, name, username, avatar_url, posts }]'), 400: errors[400], 401: errors[401], 429: errorResponse('More than 60 searches a minute') } },
    },
    '/api/people/{id}': {
      parameters: [idParameter],
      get: { tags: ['Feed and people'], summary: "A person's profile: for people I share a trip with, friends and requests, and people who posted (else 404). Private profiles show only name and photo to non-friends (limited: true)", responses: { 200: ok('{ id, name, username, avatar_url, bio, posts }'), 400: errors[400], 401: errors[401], 404: errorResponse('This person has no public posts.') } },
    },
    '/api/profile': {
      get: { tags: ['Profile'], summary: 'Get my profile', responses: { 200: ok('Profile'), 401: errors[401] } },
      patch: { tags: ['Profile'], summary: 'Update my profile', requestBody: body(updateProfile, { bio: 'Testing the Wanderly API' }), responses: { 200: ok('Updated profile'), ...errors, 409: errorResponse('Username taken') } },
    },
    ...crudPaths({ path: '/api/trips', tag: 'Trips', name: 'Trip', plural: 'trips', create: createTrip, update: updateTrip,
      examples: { create: { title: 'Lisbon', destination: 'Lisbon, Portugal', start_date: '2027-06-01', end_date: '2027-06-07', budget: 800, currency: 'EUR' }, update: { title: 'Lisbon and Porto' } }, listParameters: pageParameters }),
    ...crudPaths({ path: '/api/activities', tag: 'Trip plan', name: 'Plan item', plural: 'plan items', create: createActivity, update: updateActivity,
      examples: { create: { trip_id: TRIP_ID, category: 'stay', icon: 'hostel', title: 'Hostel Alfama', activity_date: '2027-06-01', end_date: '2027-06-04', start_time: '15:00', cost: 120, place: { name: 'Hotel Convento do Salvador', address: 'Rua do Salvador 2b, Lisbon, Portugal', lat: 38.712809, lng: -9.129649, country_code: 'PT' } }, update: { cost: 135.5 } }, listParameters: [...pageParameters, tripIdFilter] }),
    ...crudPaths({ path: '/api/expenses', tag: 'Spending', name: 'Expense', plural: 'expenses', create: createExpense, update: updateExpense,
      examples: { create: { trip_id: TRIP_ID, title: 'Dinner', amount: 36, currency: 'EUR', category: 'food', expense_date: '2027-06-02' }, update: { amount: 21 } }, listParameters: [...pageParameters, tripIdFilter] }),
    ...crudPaths({ path: '/api/diary-entries', tag: 'Diary', name: 'Diary entry', plural: 'diary entries', create: createDiary, update: updateDiary,
      examples: { create: { trip_id: TRIP_ID, title: 'First day', content: 'Walked through Alfama.', entry_date: '2027-06-01' }, update: { content: 'Walked through Alfama and saw the sunset.' } }, listParameters: [...pageParameters, tripIdFilter] }),
    ...crudPaths({ path: '/api/countries', tag: 'Countries', name: 'Country', plural: 'countries', create: createCountry, update: updateCountry,
      examples: { create: { country_code: 'PT', status: 'wishlist' }, update: { status: 'visited' } }, listParameters: [] }),
    ...crudPaths({ path: '/api/locations', tag: 'Locations', name: 'Location', plural: 'saved places', create: createLocation, update: updateLocation,
      examples: { create: { name: 'Belém Tower', city: 'Lisbon', country: 'Portugal', country_code: 'PT', latitude: 38.6916, longitude: -9.2160, status: 'wishlist' }, update: { notes: 'Go at sunset' } },
      listParameters: [...pageParameters, { name: 'status', in: 'query', schema: { type: 'string', enum: ['visited', 'wishlist'] } }] }),
  },
};
