
import mongoose from 'mongoose';

/**
 * Cached connection promise so that hot-reloads and Vercel re-invocations
 * reuse the same connection instead of opening a new pool every time.
 */
let cached = global.__mongooseConnection;
if (!cached) {
  cached = global.__mongooseConnection = { conn: null, promise: null };
}

export const connectDB = async () => {
  // Already connected — nothing to do
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    const isServerless = process.env.NODE_ENV === 'production';

    const opts = {
      // M0 Atlas allows 500 total connections.
      // Keep pool tiny so multiple serverless instances don't exhaust the limit.
      maxPoolSize: isServerless ? 2 : 5,
      minPoolSize: 0,
      // Keep connection warm across serverless invocations
      maxIdleTimeMS: 120_000,
      // Don't wait forever for a server or socket
      serverSelectionTimeoutMS: 5_000,
      socketTimeoutMS: 45_000,
      // Buffer commands until connected (Mongoose default) but cap the wait
      bufferCommands: true,
    };

    console.log('Connecting to MongoDB...');
    cached.promise = mongoose
      .connect(process.env.MONGODB_URI, opts)
      .then((m) => {
        console.log(`MongoDB connected: ${m.connection.host} (pool: ${opts.maxPoolSize})`);
        return m;
      })
      .catch((err) => {
        // Reset so the next invocation retries
        cached.promise = null;
        console.error('MongoDB connection error:', err.message);
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
};
