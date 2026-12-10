process.env.CLOUDFLARE_WORKER = '1';

import http from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import app, { CORS_ALLOWED_HEADERS, CORS_ALLOWED_METHODS, isOriginAllowed } from './index.js';
import { disconnectDB } from './config/db.js';

const server = http.createServer(app);
const nodeHandler = httpServerHandler(server);

let activeRequests = 0;

export default {
  async fetch(request, env, ctx) {
    // Populate process.env from Cloudflare worker env if available
    if (env && typeof env === 'object') {
      for (const [key, val] of Object.entries(env)) {
        if (typeof val === 'string' && !process.env[key]) {
          process.env[key] = val;
        }
      }
    }

    const origin = request.headers.get('Origin');
    const isAllowed = origin && typeof isOriginAllowed === 'function' ? isOriginAllowed(origin) : false;

    // Handle preflight OPTIONS immediately at Worker edge if needed
    if (request.method === 'OPTIONS') {
      const headers = new Headers();
      headers.set('Vary', 'Origin');
      if (isAllowed) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Allow-Credentials', 'true');
        headers.set('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS.join(', '));
        const reqHeaders = request.headers.get('Access-Control-Request-Headers');
        headers.set('Access-Control-Allow-Headers', reqHeaders || CORS_ALLOWED_HEADERS.join(', '));
        headers.set('Access-Control-Max-Age', '86400');
      }
      return new Response(null, { status: 204, headers });
    }

    activeRequests++;
    try {
      const reqHeaders = new Headers(request.headers);
      reqHeaders.delete('if-none-match');
      reqHeaders.delete('if-modified-since');
      const freshRequest = new Request(request, { headers: reqHeaders });
      const response = await nodeHandler.fetch(freshRequest, env, ctx);
      // If response already has the CORS header or no origin provided, return directly
      let finalResponse = response;
      if (isAllowed && !response.headers.has('Access-Control-Allow-Origin')) {
        const newHeaders = new Headers(response.headers);
        newHeaders.set('Access-Control-Allow-Origin', origin);
        newHeaders.set('Access-Control-Allow-Credentials', 'true');
        newHeaders.set('Vary', 'Origin');

        // Statuses 204 and 304 cannot have a body in Fetch API
        const body = (response.status === 204 || response.status === 304) ? null : response.body;
        finalResponse = new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: newHeaders,
        });
      }
      return finalResponse;
    } catch (err) {
      console.error('[Worker Fatal Error]', err);
      const headers = new Headers({
        'Content-Type': 'application/json',
      });
      if (isAllowed) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Allow-Credentials', 'true');
        headers.set('Vary', 'Origin');
      }
      return new Response(
        JSON.stringify({ message: err?.message || 'Server error' }),
        { status: 500, headers }
      );
    } finally {
      activeRequests--;
      if (activeRequests <= 0) {
        activeRequests = 0;
        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(
            (async () => {
              // Wait a brief 60ms grace window for concurrent burst requests
              await new Promise((r) => setTimeout(r, 60));
              if (activeRequests === 0) {
                await disconnectDB();
              }
            })()
          );
        }
      }
    }
  },
};

