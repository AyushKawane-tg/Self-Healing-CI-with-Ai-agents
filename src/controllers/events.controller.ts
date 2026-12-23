import type { Response } from "express";

import type { JobState } from "../domain/job-state-machine.js";

import type { DataStore } from "../repositories/repository.interfaces.js";

import { logger } from "../utils/logger.js";

export interface EventStreamOptions {

    pollIntervalMs: number;

    heartbeatMs: number;
}

export const DEFAULT_EVENT_STREAM_OPTIONS: EventStreamOptions = {

    pollIntervalMs: 1000,

    heartbeatMs: 15000
};

// Each poll reads this many of the newest jobs. Changes to older jobs are not streamed.
export const EVENT_WINDOW = 100;

export const JOB_UPDATED_EVENT = "job.updated";

export interface JobUpdatedEvent {

    jobId: string;

    state: JobState;

    version: number;

    updatedAt: string;
}

// Streams job state changes as server-sent events. The store is polled, so events also
// arrive for changes made by another process that shares the store.
export class EventsController {

    private readonly options: EventStreamOptions;

    constructor(

        private readonly store: DataStore,

        options: Partial<EventStreamOptions> = {}
    ) {

        this.options = { ...DEFAULT_EVENT_STREAM_OPTIONS, ...options };
    }

    open(response: Response): void {

        response.writeHead(200, {

            "content-type": "text/event-stream",

            "cache-control": "no-cache",

            connection: "keep-alive",

            "x-accel-buffering": "no"
        });

        // The first poll records the current versions and emits nothing. Only changes after
        // this point are streamed. ": connected" is written once that baseline exists, so a
        // client that waits for it will not miss a change.
        const versions = new Map<string, number>();

        let baselineDone = false;

        let polling = false;

        let closed = false;

        const write = (chunk: string): void => {

            if (!closed) {

                response.write(chunk);
            }
        };

        const poll = async (): Promise<void> => {

            if (polling || closed) {

                return;
            }

            polling = true;

            try {

                const page = await this.store.jobs.list({ limit: EVENT_WINDOW, offset: 0 });

                for (const job of page.items) {

                    const previous = versions.get(job.id);

                    if (baselineDone && previous !== job.version) {

                        const event: JobUpdatedEvent = {

                            jobId: job.id,

                            state: job.state,

                            version: job.version,

                            updatedAt: job.updatedAt
                        };

                        write(`event: ${JOB_UPDATED_EVENT}\ndata: ${JSON.stringify(event)}\n\n`);
                    }

                    versions.set(job.id, job.version);
                }

                if (!baselineDone) {

                    baselineDone = true;

                    write(": connected\n\n");
                }
            } catch (error) {

                logger.error("Event poll failed", {

                    reason: error instanceof Error ? error.message : String(error)
                });

                write("event: error\ndata: {\"code\":\"poll_failed\"}\n\n");
            } finally {

                polling = false;
            }
        };

        const pollTimer = setInterval(() => void poll(), this.options.pollIntervalMs);

        const heartbeatTimer = setInterval(() => write(": ping\n\n"), this.options.heartbeatMs);

        // The response emits close when the client disconnects before response.end().
        response.on("close", () => {

            closed = true;

            clearInterval(pollTimer);

            clearInterval(heartbeatTimer);
        });

        void poll();
    }
}
