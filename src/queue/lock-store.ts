import { randomUUID } from "node:crypto";

import type { Redis } from "ioredis";

// A distributed lock per repository (or branch), so two workers never repair the same
// target at once. A lock has an owner and a TTL: a crashed owner loses it when the TTL ends.

export interface LockStore {

    // True when the lock was free (or already held by this owner) and is now held.
    acquire(lockKey: string, owner: string, ttlMs: number): Promise<boolean>;

    // Releases only when this owner holds it. Returns whether it released.
    release(lockKey: string, owner: string): Promise<boolean>;
}

export class MemoryLockStore implements LockStore {

    private readonly locks = new Map<string, { owner: string; expiresAt: number }>();

    constructor(private readonly clock: () => number = Date.now) {}

    async acquire(lockKey: string, owner: string, ttlMs: number): Promise<boolean> {

        const now = this.clock();

        const current = this.locks.get(lockKey);

        if (current !== undefined && current.expiresAt > now && current.owner !== owner) {

            return false;
        }

        this.locks.set(lockKey, { owner, expiresAt: now + ttlMs });

        return true;
    }

    async release(lockKey: string, owner: string): Promise<boolean> {

        const current = this.locks.get(lockKey);

        if (current === undefined || current.owner !== owner) {

            return false;
        }

        this.locks.delete(lockKey);

        return true;
    }
}

// Compare-and-delete, so one owner can never release another owner's lock.
const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

// Extends the TTL only for the current owner, so a re-acquire acts as a renewal.
const ACQUIRE_SCRIPT = `
local current = redis.call("get", KEYS[1])
if current == false then
  redis.call("set", KEYS[1], ARGV[1], "PX", ARGV[2])
  return 1
end
if current == ARGV[1] then
  redis.call("pexpire", KEYS[1], ARGV[2])
  return 1
end
return 0
`;

// Not verified against a Redis server in this repository.
export class RedisLockStore implements LockStore {

    constructor(

        private readonly redis: Redis,

        private readonly prefix = "agentic-cicd:lock:"
    ) {}

    async acquire(lockKey: string, owner: string, ttlMs: number): Promise<boolean> {

        const result = await this.redis.eval(ACQUIRE_SCRIPT, 1, this.prefix + lockKey, owner, String(ttlMs));

        return result === 1;
    }

    async release(lockKey: string, owner: string): Promise<boolean> {

        const result = await this.redis.eval(RELEASE_SCRIPT, 1, this.prefix + lockKey, owner);

        return result === 1;
    }
}

export function newLockOwner(): string {

    return randomUUID();
}
