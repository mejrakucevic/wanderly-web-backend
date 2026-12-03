# Wanderly web backend

Node.js 24, Express 5, TypeScript and MongoDB (Mongoose) API for the Wanderly website. Use npm in this folder.

- Run `npm run lint`, `npm run typecheck`, and `npm test` before completing changes. Tests need a MongoDB server (default `mongodb://127.0.0.1:27017`, override with `MONGODB_TEST_URI`); they use and drop a throwaway database.
- Build with `npm run build`; production entry is `dist/server.js`.
- Auth is our own: bcrypt password hashes (12 rounds) and HS256 JWT access tokens signed with `JWT_SECRET`. Never return or log `password_hash`, tokens or secrets.
- Derive ownership from the verified token (`res.locals.userId`), never from request payloads. Filter every owned query by `user_id` and check linked trips/locations belong to the user.
- Validate all input with Zod (strict objects) before it reaches Mongoose.
- Keep .env values and tokens out of commits, responses and logs.
