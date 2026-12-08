import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { isDatabaseConnected } from './config/database.js';
import { openApiDocument } from './docs/openapi.js';
import { corsMiddleware } from './middleware/cors.middleware.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import { apiRoutes } from './routes/index.js';
import { configureStorage } from './services/storage.service.js';
import type { AuthConfig } from './types/api.js';

type Options = { auth: AuthConfig; allowedOrigins?: string[] };

/** Builds the Express app: global middleware, then routes, then error handling. */
export function createApp({ auth, allowedOrigins = [] }: Options) {
  configureStorage(auth.jwtSecret);
  const app = express();
  app.disable('x-powered-by');
  // upgrade-insecure-requests is off so Swagger UI also loads over plain http on a LAN IP.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  app.use(corsMiddleware(allowedOrigins));
  app.use(express.json({ limit: '128kb' }));

  app.get('/health', (_req, res) => res.json({
    status: 'ok',
    service: 'wanderly-backend',
    database: isDatabaseConnected() ? 'connected' : 'disconnected',
  }));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiDocument, { customSiteTitle: 'Wanderly API' }));
  app.use('/api', apiRoutes(auth));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
