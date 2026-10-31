import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();
dotenv.config({ path: '.env.local' });

/**
 * Cached connection promise so that hot-reloads and serverless invocations
 * reuse the active connection while an isolate is running.
 */
let cached = global.__mongooseConnection;
if (!cached) {
  cached = global.__mongooseConnection = { conn: null, promise: null };
}

// Global safety plugin: prevent queries from hanging indefinitely on stalled connections
mongoose.plugin((schema) => {
  schema.pre(['find', 'findOne', 'findOneAndUpdate', 'countDocuments'], function () {
    if (typeof this.maxTimeMS === 'function' && !this.options?.maxTimeMS) {
      this.maxTimeMS(8000);
    }
  });

  schema.pre('aggregate', function () {
    if (typeof this.option === 'function' && !this.options?.maxTimeMS) {
      this.option({ maxTimeMS: 8000 });
    }
  });
});


export const connectDB = async () => {
  // If connection is already open and ready, reuse it
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // If in the middle of connecting, await the active promise
  if (mongoose.connection.readyState === 2 && cached.promise) {
    return cached.promise;
  }

  // If in a closing/disconnecting state, wait for it to clean up first
  if (mongoose.connection.readyState === 3) {
    await mongoose.disconnect().catch(() => {});
  }

  cached.conn = null;

  const isServerless = process.env.NODE_ENV === 'production' || process.env.CLOUDFLARE_WORKER === '1';

  const opts = {
    maxPoolSize: isServerless ? 2 : 10,
    minPoolSize: 0,
    serverMonitoringMode: isServerless ? 'poll' : 'auto',
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 8_000,
    socketTimeoutMS: 10_000,
    bufferCommands: false,
  };

  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease';
  console.log('Connecting to MongoDB...');
  cached.promise = mongoose
    .connect(mongoUri, opts)
    .then((m) => {
      console.log(`MongoDB connected: ${m.connection.host}`);
      import('../utils/packageMigration.js').then((mod) => mod.ensurePackageUniversityIntegrity()).catch(() => {});

      m.connection.on('disconnected', () => {
        console.warn('MongoDB disconnected. Clearing cached connection.');
        cached.conn = null;
        cached.promise = null;
      });

      m.connection.on('close', () => {
        cached.conn = null;
        cached.promise = null;
      });

      m.connection.on('error', (err) => {
        console.error('MongoDB connection error event:', err.message);
        cached.conn = null;
        cached.promise = null;
      });

      return m;
    })
    .catch((err) => {
      cached.conn = null;
      cached.promise = null;
      console.error('MongoDB connection error:', err.message);
      throw err;
    });

  cached.conn = await cached.promise;
  return cached.conn;
};

export const disconnectDB = async () => {
  try {
    cached.conn = null;
    cached.promise = null;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      console.log('MongoDB cleanly disconnected for idle isolate.');
    }
  } catch (err) {
    console.warn('[DB Disconnect Warning]', err.message);
  } finally {
    cached.conn = null;
    cached.promise = null;
  }
};

