import 'dotenv/config';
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
import enrollmentRoutes from './routes/enrollmentRoutes.js';
import announcementRoutes from './routes/announcementRoutes.js';
import founderPostRoutes from './routes/founderPostRoutes.js';
import { ensureReviewerAccount } from './utils/reviewerInit.js';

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
].map(normalizeOrigin);

// Check whether an incoming origin is allowed
const isOriginAllowed = (origin) => {
  if (!origin) return true; // non-browser clients (curl, mobile apps, server-to-server)
  const norm = normalizeOrigin(origin);

  // Exact match against allowed list
  if (allowedOrigins.includes(norm)) return true;

  // Match Vercel preview and team deployments for MedEase
  if (/^https:\/\/medease(-[a-z0-9-]+)?(\.vercel\.app|-medeasebyheal-8776s-projects\.vercel\.app)$/i.test(norm)) {
    return true;
  }

  // Allow local network IPs during development (Expo/React Native)
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(norm)) {
    return true;
  }

  return false;
};

const corsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    // Disallowed origin: omit CORS headers without throwing an unhandled 500 error
    callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Origin',
    'X-Requested-With',
    'Content-Type',
    'Accept',
    'Authorization',
    'x-device-id',
    'x-device-name',
    'x-super-admin-secret',
  ],
  optionsSuccessStatus: 204,
  maxAge: 86400, // 24 hours preflight cache
};

// 1. CORS middleware: applied first to all incoming requests
app.use(cors(corsOptions));

// 2. Immediate preflight OPTIONS handling before database or body parsers
app.options('*', cors(corsOptions));

// Explicit preflight fallback responder to guarantee 204 without touching DB
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-device-id, x-device-name, x-super-admin-secret'
      );
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    return res.sendStatus(204);
  }
  next();
});

app.set('etag', false);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ── Per-request DB connection (serverless-safe, skipped for OPTIONS) ─────
// On Vercel every cold start creates a fresh function instance. We connect
// as middleware for data requests, while fast-failing/skipping preflight OPTIONS.
app.use(async (req, _res, next) => {
  if (req.method === 'OPTIONS') return next();
  try {
    await connectDB();
    ensureReviewerAccount().catch((err) => console.error('[ReviewerAccount]', err.message));
    next();
  } catch (err) {
    next(err);
  }
});

// ── Keepalive / health-check endpoint ───────────────────────────────────
// Set up a cron job (e.g. cron-job.org) to hit /api/ping every 5 minutes.
// This warms both the Vercel function and the MongoDB connection so cold
// starts don't hit real users.
app.get('/api/ping', async (_req, res) => {
  res.json({ status: 'ok', timestamp: Date.now() });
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
app.use('/api/admin/enrollment', enrollmentRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/founders-corner', founderPostRoutes);

app.use((err, req, res, next) => {

  res.status(err.status || 500).json({ message: err.message || 'Server error' });
});

// Only listen when not on Vercel (serverless handles requests via api/index.js)
if (process.env.VERCEL !== '1') {
  app.listen(PORT, () => {

  });
}

export default app;
