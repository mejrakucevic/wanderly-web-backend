import { z } from 'zod';

const envSchema = z.object({
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'Use a mongodb:// or mongodb+srv:// connection string.'),
  // HS256 signing key. Generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters.'),
  // How long an access token is valid: seconds, or a number with s, m, h or d (e.g. 15m, 7d).
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]?$/).default('7d'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  // Google Gemini for the AI trip planner and chat; without a key those two endpoints answer 503.
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().regex(/^[a-z0-9.-]+$/).default('gemini-3.5-flash-lite'),
});

/** Reads and checks .env values. The server refuses to start with a wrong configuration. */
export function loadEnv() {
  const env = envSchema.safeParse(process.env);
  if (!env.success) {
    const problems = env.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n');
    console.error(`Invalid backend configuration. Check .env against .env.example.\n${problems}`);
    process.exit(1);
  }
  return {
    mongoUri: env.data.MONGODB_URI,
    auth: { jwtSecret: env.data.JWT_SECRET, jwtExpiresIn: env.data.JWT_EXPIRES_IN },
    port: env.data.PORT,
    host: env.data.HOST,
    gemini: env.data.GEMINI_API_KEY ? { apiKey: env.data.GEMINI_API_KEY, model: env.data.GEMINI_MODEL } : null,
    allowedOrigins: env.data.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
  };
}
