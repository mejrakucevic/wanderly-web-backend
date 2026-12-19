# Wanderly web backend

Node.js 24 + Express 5 + TypeScript API for the Wanderly website, backed by **MongoDB (Mongoose)** with its own **JWT + bcrypt** authentication. It started as a copy of the mobile app's Supabase backend and keeps the same endpoints and JSON shapes, but it is a separate project with its own database and users.

## Project structure

```text
src/
  server.ts       Connects to MongoDB, then starts the HTTP server
  app.ts          Global middleware, routes, and error handling
  config/         Environment variables and the MongoDB connection
  models/         Mongoose schemas (users, trips, plan items, expenses, diary, countries, profiles, locations)
  routes/         URLs and HTTP methods
  middleware/     JWT authentication, CORS, not-found, and error handling
  controllers/    Read the request, call a service, send the response
  services/       Business logic and Mongoose queries
  validators/     Zod schemas for request data
  utils/          Shared API error class
  docs/           OpenAPI description for Swagger UI
  types/          TypeScript types
```

Request flow: `route -> auth middleware -> controller -> validator -> service -> MongoDB -> JSON response`. Any thrown error goes to the error middleware.

## Run locally

You need Node.js 24 and a MongoDB server (local, Docker, or MongoDB Atlas).

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Set MONGODB_URI and a random JWT_SECRET in .env (see the command in .env.example)
npm.cmd run dev
```

`.env` is ignored by Git. Port defaults to 3001 (the mobile app's backend uses 3000, so both can run at the same time). Add the website's dev origin (for example `http://localhost:5173`) to `CORS_ORIGINS`. Use HTTPS when deploying.

For a production build:

```powershell
npm.cmd run build
npm.cmd start
```

`GET http://localhost:3001/health` returns `{ status, service, database }`, where `database` is `connected` or `disconnected`.

## Authentication

- **Register** (`POST /api/auth/register`) stores the email (lowercased, unique) and a **bcrypt** hash of the password (12 rounds). The plain password is never stored or logged.
- **Login** (`POST /api/auth/login`) checks the password with bcrypt and returns an **HS256 JWT** signed with `JWT_SECRET`. The token carries the user ID (`sub`), email, a unique token ID (`jti`) and an expiry (`JWT_EXPIRES_IN`, default 7 days).
- Register and login both return `{ user: { id, email }, session: { access_token, token_type: "bearer", expires_at } }`. `expires_at` is a Unix timestamp in seconds. There is no refresh token: when the token expires, sign in again.
- Send the token as `Authorization: Bearer <access_token>`. The middleware checks the signature, algorithm and expiry, that the user still exists, and that the token was not logged out.
- **Logout** (`POST /api/auth/logout`) revokes only the current token: its `jti` goes into `revoked_tokens`, which MongoDB clears automatically (TTL index) once the token would have expired anyway.
- Register and login are limited to 20 attempts per IP per 15 minutes.
- Changing `JWT_SECRET` signs everyone out.

## Endpoints

Except for `/api/auth/register` and `/api/auth/login`, all `/api` endpoints require a bearer token. IDs are MongoDB ObjectIds (24 hex characters). Every record is returned with `id` (not `_id`), and with `created_at` and `updated_at`. JSON success responses are direct objects/arrays. Errors have `{ "error": "..." }`, with field details on validation errors.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/health` | Public liveness check |
| POST | `/api/auth/register` | Create an account: `{ email, password }` (password 8–72 characters); returns `user` and `session` |
| POST | `/api/auth/login` | Sign in: `{ email, password }`; returns `user` and `session.access_token` |
| POST | `/api/auth/logout` | Revoke the current token |
| PATCH | `/api/auth/password` | Change password: `{ current_password, new_password }`; signs out all other sessions and returns a new `session` |
| DELETE | `/api/auth/account` | Delete the account and all its data: `{ password }` |
| GET | `/api/me` | Current verified user ID and email |
| GET | `/api/me/export` | Download all my data as a JSON file (account, profile, trips, plan, expenses, diary, countries, locations) |
| GET | `/api/trips?limit=20&offset=0` | List my trips and trips shared with me, newest first; each has `role` (`owner`, `editor`, `viewer`) |
| GET | `/api/trips/:id` | Get a trip I can access, with my `role` |
| POST | `/api/trips` | Create a trip; server supplies owner |
| PATCH | `/api/trips/:id` | Update trip fields (owner only) |
| DELETE | `/api/trips/:id` | Delete the trip (owner only), with all members' plan items, expenses, diary entries, members and invites |
| GET | `/api/diary-entries?trip_id=ID&limit=20&offset=0` | List owned diary entries; trip filter optional |
| GET | `/api/diary-entries/:id` | Get owned diary entry |
| POST | `/api/diary-entries` | Create entry referencing an owned trip |
| PATCH | `/api/diary-entries/:id` | Update owned entry |
| DELETE | `/api/diary-entries/:id` | Delete owned entry |
| GET | `/api/diary-entries/:id/photos` | Photos of an entry, each with a signed `url` (anyone who can read the entry) |
| POST | `/api/diary-entries/:id/photos` | The author adds an uploaded photo `{ storage_path }` (at most 10 per entry) |
| DELETE | `/api/diary-entries/:id/photos/:photoId` | The author removes a photo; its file is deleted too |
| GET | `/api/profile` | Own profile, or null if never saved |
| PATCH | `/api/profile` | Create/update own profile (`username` must be unique: 409 if taken) |
| GET | `/api/activities?trip_id=ID&limit=20&offset=0` | List own trip plan items; trip filter optional |
| GET | `/api/activities/:id` | Get owned plan item |
| POST | `/api/activities` | Add a plan item (`category`: stay, transport, activity, food, other; optional `cost`, `end_date`, `start_time` HH:MM, `icon`) to an owned trip; dates must be inside the trip |
| PATCH | `/api/activities/:id` | Update an owned plan item |
| DELETE | `/api/activities/:id` | Delete an owned plan item |
| GET | `/api/expenses?trip_id=ID&limit=20&offset=0` | List own expenses, newest first; trip filter optional |
| GET | `/api/expenses/:id` | Get owned expense |
| POST | `/api/expenses` | Add an expense (`title`, `amount` > 0, `category`: accommodation, transport, food, activities, other, `expense_date`; optional `currency`, `paid_by`, `split`, `exchange_rate`) to a trip (editor or owner) |
| PATCH | `/api/expenses/:id` | Update an expense (the trip cannot change); a new amount is split again the same way |
| GET | `/api/trips/:id/balances` | Total spent, and per member: paid, share, balance; plus `settle_up` payments (any member) |
| POST | `/api/trips/:id/settlements` | Record a payback: `{ to_user_id, amount, from_user_id?, currency?, date? }` |
| GET | `/api/currencies/rate?from=EUR&to=BAM&date=` | Exchange rate preview for the expense form |
| DELETE | `/api/expenses/:id` | Delete an owned expense |
| GET | `/api/countries` | List own countries (`visited` or `wishlist`) |
| GET | `/api/countries/:id` | Get owned country |
| POST | `/api/countries` | Add a country: `{ country_code: "BA", status: "visited" \| "wishlist", visited_at? }`; 409 if already listed |
| PATCH | `/api/countries/:id` | Change status or visit date; moving to `wishlist` clears `visited_at` |
| DELETE | `/api/countries/:id` | Remove own country |
| GET | `/api/locations?status=visited&limit=20&offset=0` | List saved places; status filter optional |
| GET | `/api/locations/:id` | Get owned place |
| POST | `/api/locations` | Save a place: `{ name, latitude, longitude, city?, country?, country_code?, status?, visited_at?, notes? }` |
| PATCH | `/api/locations/:id` | Update an owned place; moving to `wishlist` clears `visited_at` |
| DELETE | `/api/locations/:id` | Delete an owned place; linked plan items and diary entries keep existing without the link |
| GET | `/api/trips/:id/members` | Owner and members with email and role (any member) |
| PATCH | `/api/trips/:id/members/:userId` | Change a member's role: `{ role: "editor" | "viewer" }` (owner only) |
| DELETE | `/api/trips/:id/members/:userId` | Remove a member (owner), or leave the trip with your own user ID |
| POST | `/api/trips/:id/invites` | Create an invite link: `{ role, expires_in_days? (1–30, default 7), max_uses? }` (owner only); returns the secret `token` once |
| GET | `/api/trips/:id/invites` | Active invite links, without tokens (owner only) |
| DELETE | `/api/trips/:id/invites/:inviteId` | Revoke an invite link (owner only) |
| GET | `/api/invites/:token` | Preview an invite: trip, role, `already_member` |
| POST | `/api/invites/:token/accept` | Join the trip; someone already in it keeps their role |
| POST | `/api/trips/:id/share-links` | Create a public read-only link: `{ label?, show_plan? (default true), show_diary? (default false), expires_in_days? (1–365; leave out for no expiry) }` (owner only); returns the secret `token` once |
| GET | `/api/trips/:id/share-links` | Active share links with `view_count` and `last_viewed_at`, without tokens (owner only) |
| PATCH | `/api/trips/:id/share-links/:linkId` | Change `label`, `show_plan`, `show_diary` (owner only) |
| DELETE | `/api/trips/:id/share-links/:linkId` | Revoke a share link (owner only) |
| GET | `/api/public/trips/:token` | **No sign-in.** Public view of a shared trip: `{ trip, plan, diary }` |
| GET | `/api/places/lookup?q=Hotel%20Alfama&lat=&lng=&limit=6` | Search any place to pin on plan items and diary entries (30 searches a minute per user) |
| GET | `/api/places/search?q=Mostar&country=BA&lat=&lon=` | Search cities and towns, like the app: up to 10 `{ place_id, name, country_code, region, latitude, longitude }` |
| GET | `/api/cities?country=BA` | My cities, A–Z |
| GET | `/api/explore/featured` | 20 featured destinations in 5 themes, with Wikipedia photo and text |
| GET | `/api/explore/countries/:code` | A country: capital, population, languages, currencies, about, weather, next holidays |
| GET | `/api/explore/places/:title` | A place: Wikipedia summary and weather |
| GET | `/api/explore/cover?destination=Lisbon,%20Portugal` | A photo for a trip without its own cover: the destination city, else its country's capital (Wikipedia); `{ image: null }` when none |
| GET | `/api/explore/holidays?countries=IT,JP&days=90` | Upcoming public holidays in up to 10 countries, soonest first |
| POST | `/api/cities` | Add a city from the search: `{ place_id, name, country_code, region?, latitude, longitude, status?, visited_at? }`; 409 if already listed |
| PATCH | `/api/cities/:id` | Change `status` or `visited_at` (moving to the wishlist clears the date) |
| DELETE | `/api/cities/:id` | Remove a city |
| POST | `/api/trips/:id/ai/plan` | AI plan suggestions `{ wishes? }` → `{ summary, items }` (owner and editors; saves nothing) |
| POST | `/api/trips/:id/ai/chat` | Ask the trip assistant `{ messages }` → `{ reply, proposals }` (any member; proposals for editors and the owner) |
| GET / POST | `/api/trips/:id/capsules` | Time capsules of a trip / start one with my message `{ title, opens_on, message?, photo_path? }` |
| DELETE | `/api/trips/:id/capsules/:capsuleId` | Delete a capsule with everything in it (whoever started it, or the owner) |
| POST / DELETE | `/api/trips/:id/capsules/:capsuleId/notes` | Seal my message `{ message?, photo_path? }` / take it out (while sealed) |
| GET | `/api/friends` | My friends, requests I got and requests I sent |
| POST | `/api/friends/requests` | Send a friend request `{ user_id }` (accepts theirs if they already asked) |
| POST / DELETE | `/api/friends/requests/:id(/accept)` | Accept a request I got / decline or cancel one |
| DELETE | `/api/friends/:userId` | Unfriend |
| GET | `/api/feed?limit=20&before=&author=` | The Wanderly feed: entries their authors posted (`in_feed`), newest first |
| GET | `/api/people?q=ana` | Find people who have posted, by name or @username |
| GET | `/api/people/:id` | A person's public profile: name, photo, bio, number of posts |
| GET | `/api/checklist-templates` | Ready-made lists to start from |
| POST | `/api/storage/avatars` | Upload a profile photo: the body is the image (JPEG, PNG or WebP, at most 5 MB); returns `{ path }` |
| POST | `/api/storage/trip-photos?trip_id=ID` | Upload a trip photo (cover or diary) into your folder of a trip you are in (at most 10 MB); returns `{ path }` |
| GET | `/api/storage/:bucket/...path?expires=&signature=` | **No token.** Read a file through a signed link from the API, e.g. `avatar_url`, `cover_url` |
| DELETE | `/api/storage/:bucket/...path` | Delete your own file (409 while it is still a cover or diary photo) |
| GET | `/api/trips/:id/checklists` | The trip's shared lists and my personal ones; each has `can_edit` |
| POST | `/api/trips/:id/checklists` | Create a list: `{ title?, kind? (packing, todo), personal? (default false), templates? }` |
| GET / PATCH / DELETE | `/api/checklists/:id` | Get, rename (`{ title }`) or delete a list |
| POST | `/api/checklists/:id/items` | Add items `{ items: [{ text, quantity?, category?, assigned_to? }] }` (up to 50) or `{ template }` |
| PATCH / DELETE | `/api/checklists/:id/items/:itemId` | Change or tick off an item (`text`, `quantity`, `category`, `assigned_to`, `checked`), or delete it |
| POST | `/api/checklists/:id/reset` | Untick every item |

Trip creation requires title, destination, start_date, and end_date (`YYYY-MM-DD`). Optional fields: description, budget (default 0), currency (default EUR). Diary creation requires title and trip_id; optional fields: location_id, place, content, entry_date (default today). Profile fields: username, full_name, avatar_path, bio. Payloads cannot supply ownership, IDs, or timestamps. Pagination accepts 1–100 rows and a nonnegative offset. Unknown fields, invalid IDs/dates, negative budgets, and reversed date ranges are rejected.

## Sharing trips

A trip has one **owner** (`trips.user_id`) and any number of members in `trip_members`:

| Role | Can do |
| --- | --- |
| owner | Everything: edit and delete the trip, manage members and invite links |
| editor | Read the trip; create, change and delete plan items and expenses |
| viewer | Read the trip, its plan and expenses |

- **Invite links.** The owner creates an invite and gets a secret `token` once. The site builds a link from it, e.g. `https://your-site/invite/<token>`, which can be shared anywhere. The person signs in, previews the trip (`GET /api/invites/:token`) and joins (`POST /api/invites/:token/accept`). Only a SHA-256 hash of the token is stored. Links expire after `expires_in_days` (MongoDB TTL index), can be limited with `max_uses` (counted atomically), and can be revoked.
- **No access means 404.** Someone who is not in the trip gets 404, never 403, so they cannot even find out that the trip exists. A member whose role is too low gets 403.
- **Diary entries stay personal.** Any member, viewers included, can write diary entries for the trip. `visibility` is `private` by default (only the author), `trip` (every member) or `public` (every member, and visitors of share links that show the diary). Only the author can change or delete an entry.
- `user_id` on plan items and expenses records who added them.
- **Leaving.** When a member leaves or is removed, what they added to the plan stays in the trip, and their own diary entries stay theirs.

### Group spending and currencies

Each expense has a payer (`paid_by`, default: you) and a split. If there is no split, the expense belongs only to the payer.

| `split` | Example | Rule |
| --- | --- | --- |
| equal | `{ "type": "equal", "user_ids": [a, b, c] }` | everyone pays the same |
| exact | `{ "type": "exact", "shares": [{ "user_id": a, "amount": 15 }, ...] }` | amounts must add up to the total |
| percent | `{ "type": "percent", "shares": [{ "user_id": a, "percent": 60 }, ...] }` | percentages must add up to 100 |

- **Rounding:** amounts are split in whole cents, so the shares always add up exactly. For example, 10 EUR for three people is 3.34 + 3.33 + 3.33. Amounts cannot have more decimals than the currency has.
- **Other currencies:** an expense can be in any currency (`currency`, default the trip currency). It is converted into the trip currency with the rate of the expense date. Rates come from [Frankfurter](https://frankfurter.dev) (free, no key, includes BAM and RSD) and are cached in `exchange_rates`.
  - The rate is frozen on the expense (`fx`), so it does not change later.
  - Planned future expenses use today's rate.
  - You can send your own rate (`exchange_rate`), e.g. the one from your card statement.
  - If the rate service is down, EUR↔BAM uses the fixed peg (1.95583); other pairs return 503 and ask for a manual rate.
- **Balances:** `GET /api/trips/:id/balances` shows each member's `paid`, `share` and `balance` in the trip currency (positive: others owe them). It also suggests the paybacks in `settle_up`, using the greedy "largest debt pays largest credit" method.
- **Paybacks:** recorded with `POST /api/trips/:id/settlements` and stored as expenses with `is_settlement: true`. They change balances but not `total_spent`. Viewers can record payments they made or received.
- **Changing the trip currency** converts every expense into the new currency.
- **Older expenses** saved before splitting existed count fully for whoever entered them.

### Public share links ("follow my trip")

The owner can create read-only links for people without an account, e.g. family. The site builds a page from the token, e.g. `https://your-site/t/<token>`, which calls `GET /api/public/trips/:token`.

- **What the page shows:** the trip (title, destination, dates, description, cover image), the plan when `show_plan` is on, and the diary when `show_diary` is on. The diary only includes entries their author marked `public`.
- **What it never shows:** the response is built field by field, never from a whole document. It has no IDs, emails, members, costs, expenses, budget, saved places or non-public diary entries.
- **Revoking and expiry:** links have an optional expiry and are revoked by deleting them. As with invites, only a SHA-256 hash of the token is stored.
- **Protection:** the public route is limited to 60 requests per minute per IP. Responses send `Cache-Control: no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`.
- **Views:** the owner sees how often each link was opened (`view_count`, `last_viewed_at`).

### Cities

The same as the app's cities (backend commit `961cf38` there):

- **Collection:** `user_cities` stores `place_id` (the OpenStreetMap ID, `^[NWR][0-9]{1,15}$`, e.g. `R2567380`), `name`, `country_code`, `region`, `latitude`, `longitude`, `status` (`visited` / `wishlist`) and `visited_at`.
  - A unique index on user + `place_id` lists each city once; a duplicate gets 409 "This city is already on your list."
  - Everyone sees only their own cities, and a wishlist city has no visit date.
- **Search:** `GET /api/places/search` asks Photon for cities and towns only (`osm_tag=place:city` and `place:town`).
  - It keeps only results in `country`, ranked near `lat`/`lon` (the site sends the country's capital), and returns at most 10.
  - Results are cached for a day, and each request times out after 8 s.
  - Only the search text and that point leave the server, with User-Agent `Wanderly/0.1 (student travel app)`.
- **Two place searches:** `/api/places/search` keeps the app's path for cities. The website's older search for any place (hotels, museums, for plan items) is now `/api/places/lookup`. Both use the same Photon client and cache.
- **Only real cities of that country:** `POST /api/cities` accepts only a city that the server's own city search returned (cached for a day), and takes its name, country and position from that search, not from the request. A city in another country is refused, e.g. "Belgrade is in Serbia, not in Hungary." (400), and anything else gets "Choose the city from the search results."
- **Countries:** adding a visited city also marks its country as visited; the site does that, like the app.

### Explore

Ported from the app (backend commit `1c18fdd` there). Explore uses free sources that need no API key; REST Countries now needs one, so it is not used.

| Source | Used for | Cached |
| --- | --- | --- |
| Wikidata (one SPARQL query, 15 s timeout) | capital and its position, the largest population value, official languages, current currencies (only those without an end date) | 7 days |
| Wikipedia | country and place summaries (text, photo, link); the 20 featured destinations in **one** batched request (following `normalized` and `redirects`) | 7 days |
| Open-Meteo | current weather (WMO code as text and emoji, local time) | 30 minutes |
| Nager.Date | the next public holidays (`NextPublicHolidays`), up to 8 per country | 12 hours |

- **Privacy:** only country codes and place names are sent, with User-Agent `Wanderly/0.1 (student travel app)`.
- **Errors:** on 429 the server waits 1 s and retries once. An optional source that is down just leaves its section out.
- **Default trip covers** (`/api/explore/cover`, website only for now): for a trip without its own cover, the photo of the destination's city on Wikipedia ("Split, Croatia" is tried before "Split", and the article must have coordinates, so it is a place). If there is none, the capital of the destination's country (country names are matched with Node's `Intl.DisplayNames` plus common short names like USA or Bosnia). Flags, coats of arms and maps are skipped, which matters because country articles lead with the flag. Nothing is stored: the site shows the photo until the owner uploads a cover. The link is a Wikimedia thumbnail at 1280 px.
- **Code:** all outside requests go through `utils/external-fetch.ts`, which handles the cache, timeouts and the retry. Tests replace it with a fake fetch, so they never reach the internet.

### Places and the map

Plan items and diary entries can have a `place`: `{ name, lat, lng, address?, country_code?, provider_id? }`. Send `place: null` to remove it.

- **Stored on the record:** the place is saved on the plan item or diary entry itself, so everyone in the trip sees the same pin. Saved `locations` are different: they belong to one user.
- **Search:** `GET /api/places/lookup` looks places up with [Photon](https://photon.komoot.io). Photon is free, needs no API key and uses OpenStreetMap data.
  - Each result has `name`, `address`, `lat`, `lng`, `country_code`, `provider_id` and `kind` (e.g. hotel, museum).
  - With `lat` and `lng`, results near that point come first. The site sends the middle of the trip's other pins.
- **Fair use:** results are cached in `geocode_cache` for 7 days, and each user can search 30 times a minute. The site waits until the user stops typing before it searches.
- **When Photon is down:** the server skips Photon for a minute, so typing gets a quick 503 ("Press Enter to search") instead of waiting for timeouts. A search the user sends with Enter (`submit=1`, on both `/api/places/lookup` and `/api/places/search`) then goes to [Nominatim](https://nominatim.org), the same OpenStreetMap data. Nominatim's [usage policy](https://operations.osmfoundation.org/policies/nominatim/) forbids search-as-you-type and allows one request a second, so it is only used on Enter, requests from the whole server are spaced 1.1 s apart, and results are cached like Photon's. Items can always be saved without a place.
- **Share links** show each pin's name, address and coordinates, but not `provider_id`.

### Profile photos and file storage

Files are stored privately in **MongoDB GridFS**, one GridFS bucket per kind of file (`avatars`, `trip-photos`). Paths look like Supabase Storage paths in the mobile app: `<user id>/<file>` for avatars and `<trip id>/<user id>/<file>` for trip photos.

- **Upload:** `POST /api/storage/avatars` with the image as the body. The real type is read from the first bytes (a renamed file is refused with 415). The file goes into the caller's own folder, and the response is `{ path }`.
- **Set the photo:** `PATCH /api/profile { avatar_path }` accepts only an existing file in the caller's own folder. Replacing or removing (`null`) the photo deletes the old file.
- **Read:** nothing is public. Profile responses include `avatar_url`, a signed link valid for about an hour (HMAC with a key derived from `JWT_SECRET`). The expiry is rounded to the hour, so the link stays the same and browsers can cache it.
- **Limits:** 60 uploads an hour per user. Deleting the account deletes the user's files.

### Trip cover and diary photos

- **Upload:** `POST /api/storage/trip-photos?trip_id=ID` (JPEG, PNG or WebP, at most 10 MB). Any member of the trip can upload, always into their own folder of that trip; outsiders get 404.
- **Cover:** only the owner sets it, with `PATCH /api/trips/:id { cover_image_path }`, and only to their own file of that trip. A new trip cannot have a cover yet (its folder needs the trip's ID). Trip responses include `cover_url` (a signed link, or `null`). Replacing the cover deletes the old file.
- **Diary photos:** `/api/diary-entries/:id/photos`. Only the author adds or removes them, at most 10 per entry, using their own files of the entry's trip. Anyone who can read the entry sees its photos (a private entry's photos stay with its author).
- **Who sees a file:** the uploader always; others only the trip's cover and photos of entries shared with the trip. Every file is read through a short-lived signed link.
- **Clean-up:** removing a photo, deleting an entry, deleting the trip or deleting the account deletes the files as well.

### AI trip planner and chat

Ported from the app (backend `3a89fa4`, `ac7c3f3`). Uses Google Gemini through `@google/genai` on the free tier.

- **Setup:** put a key from https://aistudio.google.com/apikey in `.env` as `GEMINI_API_KEY` (never commit it). `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. Without a key both endpoints answer 503 and everything else works.
- **Model call** (`services/ai/provider.ts`, the only place that talks to Gemini; tests swap in a fake with `configureAi`): structured JSON output (`responseJsonSchema`), `thinkingLevel: LOW`, a 40-second timeout and one retry on 500/503.
- **Plan** (`POST /api/trips/:id/ai/plan`, owner and editors): `{ wishes? }` (at most 1000 characters) → `{ summary, items }`, 2 or 3 a day, at most 21.
- **Chat** (`POST /api/trips/:id/ai/chat`, any member): `{ messages: [{ role: user | assistant, content }] }`, 1–20 messages of at most 2000 characters, the last one the user's → `{ reply, proposals }`. Viewers get answers but no proposals. The browser keeps the history; the server stores nothing.
- **Checked answers:** every suggestion has an allowed category, a date inside the trip, a valid HH:MM time or null, and a cost between 0 and 10,000,000 rounded to cents or null; sorted by date and time. The AI only suggests: picked items are added through `POST /api/activities`, so its rules still apply.
- **Privacy:** the model gets only the trip's title, destination, dates, currency, budget, notes, plan and spending totals. Never emails, user IDs or names.
- **Errors in plain English:** 429 "The AI has reached its free limit for now…", 503 "The AI is very busy right now…", 503 "not set up correctly" for a bad key, 502 when it can't be reached. At most 10 AI requests a minute per user.
### Time capsules

Ported from the app (backend `24b1f99`). Messages, each with an optional photo, that a trip's travellers seal until a date.

- **Who:** everyone in the trip (viewers too) can start a capsule or add **one** message to it (a message of up to 2000 characters, a photo, or both). The photo is a normal trip photo from your own folder of the trip that is not used anywhere else.
- **Sealed for everyone:** until the opening day nobody can read the messages or see the photos, **the author included**. People in the trip see the title, the opening date and who has added something. This holds on every path:
  - `GET …/capsules` returns `notes: null` while sealed;
  - no link is ever signed for a sealed photo, and such a photo can't be used as a cover or diary photo (which would get it a link) or be deleted through the storage route;
  - the data export lists sealed messages only as `sealed: true`, without text or photo;
  - the feed and share links never include capsules.
- **Dates:** `opens_on` from tomorrow up to 10 years ahead. A capsule opens at the start of that day, counted in UTC. Once open, messages can no longer be added or taken out.
- **Deleting:** whoever started a capsule, or the trip owner, can delete it with all its messages and photos. Taking your message out (while sealed) deletes its photo. Leaving the trip, or deleting the account, removes that person's messages and photos; deleting the trip removes its capsules.

### Friends and private profiles

- **Requests:** `POST /api/friends/requests { user_id }` asks someone to be friends; they accept (`…/:id/accept`) or decline (`DELETE …/:id`), and the sender can cancel. If they had already asked me, asking back makes us friends at once. Only people I share a trip with, or whose profile I can open, can be asked (else 404); at most 30 requests an hour.
- **Who can open a profile** (`GET /api/people/:id`): me, people I share a trip with, friends and people with a pending request, and people who posted to the feed. Everyone else gets 404.
- **Private profiles:** `PATCH /api/profile { private: true }` (public by default). Non-friends then see only the name and photo (`limited: true`; bio, posts, visited countries and completed trips are null), and the person's posts aren't listed on their page (`/api/feed?author=` is empty); posts they put in the main feed stay there.
- **Profile response:** `{ id, name, username, avatar_url, private, relationship (self, friends, request_sent, request_received, none), request_id, limited, bio, posts, countries, trips_completed }`. Emails are never shown.
- Deleting the account deletes the person's requests and friendships.

### Feed and people (website only for now)

- **Posting is on purpose:** a diary entry is in the feed only when its author posts it: `in_feed: true` on create or update, which needs `visibility: "public"` (400 otherwise) and is stored as `posted_at`. Entries that were already "public" (for share links) are **not** posted by this. `in_feed: false`, or making the entry less than public, takes it off. Posting again keeps the first time.
- **What others see:** the entry's title, text, date, place and photos, and the author's name (full name, else @username, else "Wanderly traveler"), profile photo and bio. Never their email, the trip, or their other entries. (A photo's signed link contains the trip's ID in its path; an ID alone opens nothing.)
- **People:** only people with at least one post can be found (by name or @username) or opened (`/api/people/:id`; 404 otherwise, except for yourself). Searches are limited to 60 a minute.
- Everything needs sign-in; there is no following yet.

### Packing and to-do lists

A trip can have packing lists and to-do lists (`kind`: `packing` or `todo`). Each item has `text`, `quantity` (1–99), an optional `category` (e.g. Clothes), `checked` (with who ticked it and when) and an optional `assigned_to`, a person in the trip.

| List | Who sees it | Who changes it |
| --- | --- | --- |
| Shared (`personal: false`) | everyone in the trip | the owner and editors; a viewer may tick off items assigned to them |
| Personal (`personal: true`) | only the person who made it | only that person; viewers can have one too |

- **Templates:** `GET /api/checklist-templates` lists Essentials, Beach, City break, Winter and ski, Hiking and camping, Business trip and "Before you go" (a to-do list). Templates can be combined when creating a list, or added later. Items with the same text are added only once.
- **Limits:** at most 300 items per list (checked in the same database update that adds them) and 50 lists per trip.
- **Clean-up:**
  - When someone leaves a trip or is removed, their personal lists in it are deleted and their assigned items become unassigned.
  - Deleting a trip deletes its lists.
  - Deleting an account deletes the person's personal lists and unassigns their items everywhere.

## MongoDB collections

| Collection | Model | Notes |
| --- | --- | --- |
| `users` | `User` | Unique `email`; `password_hash` is never selected by default; `token_version` (in every JWT as `ver`) rises on password change, which invalidates older tokens |
| `revoked_tokens` | `RevokedToken` | Logged-out token IDs; TTL index removes them after expiry |
| `profiles` | `Profile` | `_id` equals the user's `_id`; unique `username` when set |
| `trips` | `Trip` | |
| `trip_activities` | `Activity` | Trip plan items |
| `expenses` | `Expense` | |
| `diary_entries` | `DiaryEntry` | |
| `user_countries` | `Country` | Unique per `user_id` + `country_code` |
| `trip_members` | `TripMember` | Members of shared trips (`editor`/`viewer`); unique per `trip_id` + `user_id` |
| `trip_invites` | `TripInvite` | Invite links: SHA-256 `token_hash`, `role`, `max_uses`/`uses`; TTL index on `expires_at` |
| `trip_share_links` | `ShareLink` | Public read-only links: SHA-256 `token_hash`, `show_plan`/`show_diary`, view counter; optional TTL on `expires_at` |
| `exchange_rates` | `ExchangeRate` | Cached rates per pair and day (unique `base`+`quote`+`date`); today's rates expire after 6 h |
| `user_cities` | `City` | My visited and wishlist cities; unique per user + `place_id` |
| `checklists` | `Checklist` | Packing and to-do lists of a trip, with their items inside (`items[]`); `personal` lists are only for their creator |
| `geocode_cache` | `GeocodeCache` | Place search results per normalised query; TTL removes them after 7 days |
| `locations` | `Location` | Saved places (`/api/locations`); plan items and diary entries may link to an owned location |

Dates such as `start_date` are stored as `YYYY-MM-DD` strings, so they compare and sort correctly and are returned exactly as sent. Indexes are created at startup.

## Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
```

The tests start the compiled app over real HTTP against a **real MongoDB server**: by default a throwaway `wanderly_test_<pid>` database on `mongodb://127.0.0.1:27017`, which they drop at the end. Set `MONGODB_TEST_URI` to use another server. They cover bcrypt hashing, JWT issue/verify/revoke, forged, expired and `alg: none` tokens, ownership filtering, strict input validation, unique rules, and trip cascade deletes.

## Swagger

Start the API and open `http://localhost:3001/api-docs`. Run **Auth → Register** or **Login**, copy `session.access_token`, click **Authorize**, paste the token, then use **Try it out** on any route. Request bodies are generated from the Zod validators.

## Postman

Import `postman/wanderly-api.postman_collection.json`. Set the `email` and `password` collection variables (do not commit real values), start the API, and run the folders in order. Login saves the token, and folder 10 deletes the test data.
