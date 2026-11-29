/**
 * A small in-memory limiter, kept per server instance. It slows down a burst of bad requests from
 * one address before they reach the database. It is best effort (each instance counts separately),
 * which is plenty for a personal app whose real key is too long to guess.
 */
const buckets = new Map<string, number[]>();
const MAX_KEYS = 2000;

/** Records an event for `key` and says whether it is still within `limit` events per `windowMs`. */
export function withinLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  const allowed = recent.length < limit;
  if (allowed) recent.push(now);
  buckets.set(key, recent);

  if (buckets.size > MAX_KEYS) {
    for (const [k, times] of buckets) {
      if (times.every((t) => now - t >= windowMs)) buckets.delete(k);
    }
  }
  return allowed;
}

/** The caller's address as seen by the host (Vercel sets x-forwarded-for). */
export function clientKey(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}
