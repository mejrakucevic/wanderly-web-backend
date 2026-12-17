import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { loadEnv } from './config/env.js';
import { configureAi, geminiProvider } from './services/ai/provider.js';

const { mongoUri, auth, port, host, allowedOrigins, gemini } = loadEnv();
// AI features (Google Gemini); without GEMINI_API_KEY they answer 503 and everything else works.
if (gemini) configureAi(geminiProvider(gemini.apiKey, gemini.model));

try {
  await connectDatabase(mongoUri);
} catch {
  console.error('Could not connect to MongoDB. Check MONGODB_URI and that the database server is running.');
  process.exit(1);
}

const app = createApp({
  auth,
  // The server's own address is allowed too, so Swagger UI at /api-docs can send requests.
  allowedOrigins: [...allowedOrigins, `http://localhost:${port}`, `http://127.0.0.1:${port}`],
});

const server = app.listen(port, host, () => console.log(`Wanderly API listening on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => disconnectDatabase().finally(() => process.exit(0))));
}
