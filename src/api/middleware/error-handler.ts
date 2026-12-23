import type {
    ErrorRequestHandler,
    RequestHandler
} from "express";

import { IllegalTransitionError } from "../../domain/job-state-machine.js";

import { LeaseLostError } from "../../queue/job-queue.js";

import {
    StoreError
} from "../../repositories/repository.interfaces.js";

import { JobNotFoundError } from "../../services/job-lifecycle.service.js";

import { logger } from "../../utils/logger.js";

// An error with an HTTP status and a stable machine-readable code.
export class ApiError extends Error {

    readonly status: number;

    readonly code: string;

    constructor(status: number, code: string, message: string) {

        super(message);

        this.name = "ApiError";

        this.status = status;

        this.code = code;
    }
}

interface BodyParserError {

    status: number;

    type: string;
}

function isBodyParserError(error: unknown): error is BodyParserError {

    return typeof error === "object" &&

        error !== null &&

        "type" in error &&

        "status" in error &&

        typeof error.type === "string" &&

        typeof error.status === "number";
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {

    next(new ApiError(404, "not_found", "No route matches this request"));
};

// Maps every error to a JSON body of the form {error: {code, message}}. Only the
// message is returned, never a stack trace. Unknown errors become a generic 500.
export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {

    if (res.headersSent) {

        next(error);

        return;
    }

    const send = (status: number, code: string, message: string): void => {

        res.status(status).json({ error: { code, message } });
    };

    if (error instanceof ApiError) {

        send(error.status, error.code, error.message);

        return;
    }

    if (error instanceof JobNotFoundError) {

        send(404, "job_not_found", error.message);

        return;
    }

    if (error instanceof IllegalTransitionError) {

        send(409, "illegal_transition", error.message);

        return;
    }

    if (error instanceof LeaseLostError) {

        send(409, "lease_lost", "The job is held by another worker");

        return;
    }

    if (error instanceof StoreError) {

        if (error.code === "not_found") {

            send(404, "not_found", "The requested record does not exist");

            return;
        }

        send(409, "conflict", "The record changed or already exists. Reload and try again.");

        return;
    }

    if (isBodyParserError(error)) {

        if (error.type === "entity.parse.failed") {

            send(400, "invalid_json", "The request body is not valid JSON");

            return;
        }

        if (error.type === "entity.too.large") {

            send(413, "payload_too_large", "The request body is too large");

            return;
        }

        send(error.status, "bad_request", "The request could not be read");

        return;
    }

    // The logger redacts every string field, so the message is safe to pass as is.
    logger.error("Unhandled API error", {

        reason: error instanceof Error ? error.message : String(error)
    });

    send(500, "internal_error", "An unexpected error occurred");
};
