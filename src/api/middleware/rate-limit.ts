import type {
    Request,
    RequestHandler
} from "express";

import type { RateLimitConfig } from "../../config/api.config.js";

import { ApiError } from "./error-handler.js";

export type RateDecision =
    | { allowed: true }
    | { allowed: false; retryAfterSeconds: number };

// Token bucket per key. Each key starts full with `capacity` tokens and gains
// `refillPerSecond` tokens each second, up to the capacity. A request spends one token.
// The state is in this process only, so the limit is per instance.
export class TokenBucketLimiter {

    private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();

    constructor(

        private readonly config: RateLimitConfig,

        private readonly clock: () => number = Date.now
    ) {}

    take(key: string): RateDecision {

        const now = this.clock();

        const bucket = this.buckets.get(key) ?? { tokens: this.config.capacity, updatedAt: now };

        const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000;

        bucket.tokens = Math.min(

            this.config.capacity,

            bucket.tokens + elapsedSeconds * this.config.refillPerSecond
        );

        bucket.updatedAt = now;

        this.buckets.set(key, bucket);

        if (bucket.tokens >= 1) {

            bucket.tokens -= 1;

            return { allowed: true };
        }

        return {

            allowed: false,

            retryAfterSeconds: Math.ceil((1 - bucket.tokens) / this.config.refillPerSecond)
        };
    }
}

// Limits by the key ID from getPrincipal, so it must run after authenticate.
export function rateLimit(

    limiter: TokenBucketLimiter,

    keyOf: (request: Request) => string
): RequestHandler {

    return (request, response, next) => {

        const decision = limiter.take(keyOf(request));

        if (decision.allowed) {

            next();

            return;
        }

        response.set("Retry-After", String(decision.retryAfterSeconds));

        next(new ApiError(429, "rate_limited", "Too many requests. Wait and try again."));
    };
}
