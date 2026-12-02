import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { config } from './config/index.js';
import { csrfProtection } from './middlewares/csrf.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { networkAllowlist } from './middlewares/networkAllowlist.js';
import { sessionMiddleware } from './middlewares/session.js';
import { adminsRouter } from './modules/admins/admins.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { toolsRouter } from './modules/get-api/get-api.routes.js';
import { sitesRouter } from './modules/sites/sites.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { testPatientsRouter } from './modules/test-patients/test-patients.routes.js';
import { vpnRouter } from './modules/vpn/vpn.routes.js';

export function createApp({ clientCidrs } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.server.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'connect-src': ["'self'"],
          'frame-ancestors': ["'none'"],
          'upgrade-insecure-requests': config.security.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: config.security.cookieSecure,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(networkAllowlist(clientCidrs));

  // ---- API ----
  const api = express.Router();
  api.use(express.json({ limit: '64kb' }));
  api.use(cookieParser());
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.get('/health', (req, res) => res.json({ status: 'ok' }));
  api.use(sessionMiddleware);
  api.use(csrfProtection);

  api.use('/auth', authRouter);
  api.use('/admins', adminsRouter);
  api.use('/sites', sitesRouter);
  api.use('/tools', toolsRouter);
  api.use('/system', vpnRouter);
  api.use('/settings', settingsRouter);
  api.use('/test-patients', testPatientsRouter);
  api.use(notFoundHandler);

  app.use('/api', api);

  // ---- Frontend build (production) ----
  const dist = config.server.frontendDist;
  if (config.server.serveFrontend && fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('/{*splat}', (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
