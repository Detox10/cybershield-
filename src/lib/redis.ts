import Redis from 'ioredis';

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

// Fallback to in-memory store since Docker/Redis is not installed locally
class InMemoryRedis {
  private readonly store = new Map<string, any>();

  async set(key: string, value: string, ex?: string, ttl?: number) {
    this.store.set(key, { value, expires: ttl ? Date.now() + ttl * 1000 : null });
  }

  async get(key: string) {
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expires && Date.now() > item.expires) {
      this.store.delete(key);
      return null;
    }
    return item.value;
  }

  async smembers(key: string) {
    return Array.from(this.store.keys()).filter(k => k.startsWith(key));
  }

  async keys(pattern: string = '*') {
    const regex = new RegExp('^' + pattern.replaceAll('*', '.*') + '$');
    return Array.from(this.store.keys()).filter(k => regex.test(k));
  }

  async rpush(key: string, value: string) {
    const item = this.store.get(key) || { value: '[]', expires: null };
    const arr = JSON.parse(item.value);
    arr.push(value);
    this.store.set(key, { value: JSON.stringify(arr), expires: item.expires });
  }

  async lpop(key: string) {
    const item = this.store.get(key);
    if (!item) return null;
    const arr = JSON.parse(item.value);
    if (arr.length === 0) return null;
    const val = arr.shift();
    this.store.set(key, { value: JSON.stringify(arr), expires: item.expires });
    return val;
  }
}

const createRedisClient = () => {
  if (!process.env.REDIS_URL) {
    return new InMemoryRedis() as any;
  }
  try {
    const client = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      retryStrategy: () => null, // Stop retrying if offline
      enableOfflineQueue: false,
    });
    client.on('error', (err) => {
      // Gracefully suppress unhandled ECONNREFUSED error to avoid crashing Next.js build
    });
    return client;
  } catch (err) {
    // Ignore error to gracefully fallback to InMemoryRedis
    return new InMemoryRedis() as any;
  }
};

export const redis = globalForRedis.redis ?? createRedisClient();

if (process.env.NODE_ENV !== 'production' && process.env.REDIS_URL) {
  globalForRedis.redis = redis;
}

