import rateLimit from 'express-rate-limit';
import { getReviewerEmails } from '../utils/access.js';
import { normalizeEmail } from '../utils/emailNormalizer.js';

// Rate limiting temporarily disabled for most endpoints, but auth is enabled.
// Export no-op middleware so existing route code doesn't need changes.
const noop = (req, res, next) => next();

export const publicApiLimiter = noop;

export const authApiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 5, // Limit each IP to 5 requests per minute
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        const email = normalizeEmail(req.body?.email);
        return Boolean(email && getReviewerEmails().includes(email));
    },
    handler: (req, res, next, options) => {
        return res.status(options.statusCode || 429).json({
            code: 'TOO_MANY_ATTEMPTS',
            message: 'Too many login attempts. Please wait a while before trying again.'
        });
    }
});
export const contactLimiter = noop;
export const promoCodeLimiter = noop;
