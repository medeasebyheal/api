import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: '.env.local' });
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import paymentsRoutes from './routes/payments.js';
import packageApplyRoutes from './routes/packageApply.js';
import packagesRoutes from './routes/packages.js';
import contentRoutes from './routes/content.js';
import mcqsRoutes from './routes/mcqs.js';
import ospesRoutes from './routes/ospes.js';
import adminRoutes from './routes/admin.js';
import contactRoutes from './routes/contact.js';
import promoCodeRoutes from './routes/promoCode.js';
import bookmarksRoutes from './routes/bookmarks.js';
import analyticsRoutes from './routes/analytics.js';
import notesRoutes from './routes/notes.js';
import mcqReportRoutes from './routes/mcqReportRoutes.js';
import customTestRoutes from './routes/customTestRoutes.js';
import pdfRoutes from './routes/pdfRoutes.js';
import documentRoutes from './routes/documentRoutes.js';
import enrollmentRoutes from './routes/enrollmentRoutes.js';
import announcementRoutes from './routes/announcementRoutes.js';
import founderPostRoutes from './routes/founderPostRoutes.js';
import appVersionRoutes from './routes/appVersionRoutes.js';
import { checkAppVersion } from './middleware/checkAppVersion.js';

const app = express();
const PORT = process.env.PORT || 5000;

// Trust reverse proxy (Vercel) so express-rate-limit and req.ip correctly identify clients
app.set('trust proxy', 1);

// Helper to normalize origins (trim whitespace and strip trailing slashes)
const normalizeOrigin = (url) => (url ? url.trim().replace(/\/+$/, '') : '');

// Parse environment variables for allowed origins (support comma-separated lists)
const envOrigins = [
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  process.env.CORS_ALLOWED_ORIGINS,
]
  .filter(Boolean)
  .flatMap((val) => val.split(','))
  .map(normalizeOrigin)
  .filter(Boolean);

// Canonical allowed origins list
const allowedOrigins = [
  ...envOrigins,
  'https://medeasebyheal.com',
  'https://www.medeasebyheal.com',
  'https://medease-qa.vercel.app',
  'https://medease-api-qa.vercel.app',
  'https://medease-qa-nine.vercel.app',
  'https://medease-api.vercel.app',
  'https://medease.vercel.app',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:3000',
  'http://localhost:8081',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
  'http://192.168.18.6:8081',
  'https://api.medeasebyheal.com',
  'https://medease-api.medeasebyheal.workers.dev',
  'https://medease-ui.medeasebyheal.workers.dev',
  'https://www.medease-ui.medeasebyheal.workers.dev',
  'https://www.medeasebyheal.workers.dev',
  'https://www.api.medeasebyheal.workers.dev',
  'https://core.medeasebyheal.com',
  'https://www.core.medeasebyheal.com'

].map(normalizeOrigin);


// Check whether an incoming origin is allowed
export const isOriginAllowed = (origin) => {
  if (!origin) return true; // non-browser clients (curl, mobile apps, server-to-server)
  const norm = normalizeOrigin(origin);

  // Exact match against allowed list
  if (allowedOrigins.includes(norm)) return true;

  // Match Vercel preview and team deployments for MedEase
  if (/^https:\/\/medease(-[a-z0-9-]+)?(\.vercel\.app|-medeasebyheal-8776s-projects\.vercel\.app)$/i.test(norm)) {
    return true;
  }

  // Match Cloudflare Pages deployments for MedEase
  if (/^https:\/\/medease(-[a-z0-9-]+)?\.pages\.dev$/i.test(norm)) {
    return true;
  }

  // Match Cloudflare Workers deployments for MedEase
  if (/^https:\/\/([a-z0-9-]+\.)?medease(-[a-z0-9-]+)?\.(medeasebyheal\.)?workers\.dev$/i.test(norm) ||
    /^https:\/\/medease(-[a-z0-9-]+)?\.workers\.dev$/i.test(norm)) {
    return true;
  }

  // Allow local network IPs during development (Expo/React Native)
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(norm)) {
    return true;
  }

  return false;
};

export const CORS_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'Cache-Control',
  'Pragma',
  'Expires',
  'If-None-Match',
  'If-Modified-Since',
  'Origin',
  'Accept',
  'X-Requested-With',
  'x-device-id',
  'x-device-name',
  'x-device-fingerprint',
  'x-device-meta',
  'x-super-admin-secret',
  'x-client-platform',
  'x-app-platform',
  'x-app-version',
  'x-app-build',
  'x-request-start',
  'Idempotency-Key',
  'x-idempotency-key',
];

export const CORS_ALLOWED_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];

// Centralized CORS, preflight, and anti-304 middleware registered first
app.use((req, res, next) => {
  // Strip incoming conditional cache headers to ensure Vercel edge / Express never return 304 without CORS
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];

  const origin = req.headers.origin;
  const isAllowed = isOriginAllowed(origin);

  if (origin && isAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS.join(', '));

    // Permit requested preflight headers dynamically while providing the full whitelist fallback
    const requestedHeaders = req.headers['access-control-request-headers'];
    if (requestedHeaders) {
      res.setHeader('Access-Control-Allow-Headers', requestedHeaders);
    } else {
      res.setHeader('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS.join(', '));
    }

    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Vary', 'Origin');
  }

  // Prevent intermediate proxy/CDN caching from producing 304s without CORS
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // Handle preflight OPTIONS immediately without touching DB or parsers
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  next();
});

app.set('etag', false);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ── Request logger ───────────────────────────────────────────────────────
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const { method, originalUrl } = req;
    const { statusCode } = res;
    const msg = `${method} ${originalUrl} ${statusCode} - ${duration}ms`;
    const errDetail = res.locals._errorMessage ? ` | Error: ${res.locals._errorMessage}` : '';

    if (statusCode >= 500) {
      console.error(`[REQUEST FAIL] ${msg}${errDetail}`);
    } else if (statusCode >= 400) {
      console.warn(`[REQUEST WARN] ${msg}${errDetail}`);
    } else {
      console.log(`[REQUEST OK]   ${msg}`);
    }
  });
  next();
});

// ── Keepalive / health-check endpoint (no DB needed) ─────────────────────
app.get('/api/ping', (_req, res) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// ── Per-request DB connection (serverless-safe, skipped for OPTIONS and ping) ─────
app.use(async (req, _res, next) => {
  if (req.method === 'OPTIONS') return next();
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/package-apply', packageApplyRoutes);
app.use('/api/packages', packagesRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/mcqs', mcqsRoutes);
app.use('/api/ospes', ospesRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/promo-codes', promoCodeRoutes);
app.use('/api/bookmarks', bookmarksRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/mcq-reports', mcqReportRoutes);
app.use('/api/custom-tests', customTestRoutes);
app.use('/api/pdfs', pdfRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/admin/enrollment', enrollmentRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/founders-corner', founderPostRoutes);
app.use('/api/app-version', appVersionRoutes);

// Opt-in version enforcement middleware for mobile clients
app.use(checkAppVersion);

app.use((err, req, res, _next) => {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  const status = err.status || err.statusCode || 500;
  res.locals._errorMessage = err.message || 'Server error';
  console.error('[API Error]', err.message || err);
  const userMessage = status >= 500
    ? 'We’re unable to connect to the server right now. Please try again later.'
    : (err.message || 'Server error');
  res.status(status).json({
    code: err.code || (status >= 500 ? 'SERVER_ERROR' : 'ERROR'),
    message: userMessage,
  });
});

// Only listen when not in serverless / worker mode.
// Bind to 0.0.0.0 so Render (and other container platforms) can detect the
// open port from outside the container. Node's default is 127.0.0.1, which
// is invisible to external port scanners and causes "Port scan timeout" on Render.
if (process.env.VERCEL !== '1' && process.env.CLOUDFLARE_WORKER !== '1' && process.env.SERVERLESS !== '1') {
  const HOST = '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`[medease-api] Server listening on ${HOST}:${PORT}`);
    console.log(`[medease-api] Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`[medease-api] /api/ping is available immediately (no DB required)`);
  });
}

export default app;
