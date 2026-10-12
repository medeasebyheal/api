export function ipKeyGenerator(ip) {
  return ip || '0.0.0.0';
}

export default function rateLimit(options = {}) {
  const windowMs = options.windowMs || 60 * 1000;
  const max = options.max || 20;
  const keyGen = options.keyGenerator || ((req) => req.ip || req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || '0.0.0.0');
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    const key = keyGen(req);
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || now - entry.start > windowMs) {
      hits.set(key, { count: 1, start: now });
      return next();
    }

    if (entry.count >= max) {
      if (typeof options.handler === 'function') {
        return options.handler(req, res, next, {
          statusCode: 429,
          message: options.message || { message: 'Too many requests' },
        });
      }
      return res.status(429).json(options.message || { message: 'Too many requests' });
    }

    entry.count += 1;
    return next();
  };
}
