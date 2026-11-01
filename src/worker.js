process.env.CLOUDFLARE_WORKER = '1';

import http from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import app, { isOriginAllowed } from './index.js';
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
    if (request.method === 'OPTIONS' && isAllowed) {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-device-id, x-device-name, x-super-admin-secret, x-client-platform, x-app-platform, x-app-version, x-app-build, x-request-start',
          'Access-Control-Max-Age': '86400',
          'Vary': 'Origin',
        },
      });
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

