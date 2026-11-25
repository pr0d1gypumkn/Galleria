// Fixed-window rate limiter kept in memory. Good for a single server process; with
// several instances, move these counters to Redis or the database.

type Bucket = { count: number; resetAt: number }
const buckets = new Map<string, Bucket>()

/** Records a hit and returns false once `key` has gone over `max` hits in the current window. */
export function hit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  let b = buckets.get(key)
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + windowMs }
    buckets.set(key, b)
  }
  b.count++
  return b.count <= max
}

setInterval(() => {
  const now = Date.now()
  for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k)
}, 60 * 1000).unref()

const MIN = 60 * 1000

export const limits = {
  /** Code requests from one IP (stops mass emailing). */
  otpRequestPerIp: (ip: string) => hit(`otp-req-ip:${ip}`, 10, 15 * MIN),
  /** Codes sent to one inbox (stops flooding a client's inbox). */
  otpRequestPerEmail: (email: string) => hit(`otp-req-email:${email}`, 5, 60 * MIN),
  /** Guesses from one IP across all emails (stops brute-forcing codes). */
  otpVerifyPerIp: (ip: string) => hit(`otp-verify-ip:${ip}`, 30, 15 * MIN),
  /** Guesses against one email across all IPs and codes. */
  otpVerifyPerEmail: (email: string) => hit(`otp-verify-email:${email}`, 15, 60 * MIN),
}
