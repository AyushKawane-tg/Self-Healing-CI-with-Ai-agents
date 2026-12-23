import { createHash, timingSafeEqual } from "node:crypto";

import type {
    Request,
    RequestHandler
} from "express";

import type {
    ApiKeyGrant,
    ApiRole
} from "../../config/api.config.js";

import { ApiError } from "./error-handler.js";

export interface Principal {

    keyId: string;

    role: ApiRole;
}

// Keeps the authenticated principal off the request object, with a typed accessor.
const principals = new WeakMap<Request, Principal>();

export function getPrincipal(request: Request): Principal {

    const principal = principals.get(request);

    if (principal === undefined) {

        throw new Error("getPrincipal called before authenticate");
    }

    return principal;
}

const ROLE_RANK: Record<ApiRole, number> = {

    viewer: 1,

    operator: 2,

    approver: 3
};

// Reads "Authorization: Bearer <key>", hashes the key, and compares the digest with
// every configured grant in constant time. A missing or unknown key is a 401.
export function authenticate(grants: readonly ApiKeyGrant[]): RequestHandler {

    return (request, _response, next) => {

        const match = /^Bearer (\S+)$/.exec(request.get("authorization") ?? "");

        if (match === null) {

            next(new ApiError(401, "unauthorized", "A bearer API key is required"));

            return;
        }

        const digest = createHash("sha256").update(match[1]!).digest();

        let grant: ApiKeyGrant | null = null;

        for (const candidate of grants) {

            if (timingSafeEqual(candidate.digest, digest)) {

                grant = candidate;
            }
        }

        if (grant === null) {

            next(new ApiError(401, "unauthorized", "The API key is not valid"));

            return;
        }

        principals.set(request, { keyId: grant.keyId, role: grant.role });

        next();
    };
}

// Viewer is the lowest role and approver the highest. A higher role includes every
// lower one.
export function requireRole(minimum: ApiRole): RequestHandler {

    return (request, _response, next) => {

        const principal = principals.get(request);

        if (principal === undefined) {

            next(new ApiError(401, "unauthorized", "A bearer API key is required"));

            return;
        }

        if (ROLE_RANK[principal.role] < ROLE_RANK[minimum]) {

            next(new ApiError(403, "forbidden", `This action requires the ${minimum} role`));

            return;
        }

        next();
    };
}
