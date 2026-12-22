import { redact } from "./redact.util.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogValue = string | number | boolean | null;

// Correlation IDs from promt.txt section 17. Each one is optional.
export interface CorrelationFields {

    jobId?: string;

    failureId?: string;

    workspaceId?: string;

    repairId?: string;

    validationId?: string;

    attemptId?: string;
}

export interface LogFields extends CorrelationFields {

    [key: string]: LogValue | undefined;
}

export type LogSink = (level: LogLevel, line: string) => void;

export interface Logger {

    debug(msg: string, fields?: LogFields): void;

    info(msg: string, fields?: LogFields): void;

    warn(msg: string, fields?: LogFields): void;

    error(msg: string, fields?: LogFields): void;

    // Returns a logger that adds these fields to every record.
    child(fields: LogFields): Logger;
}

export interface LoggerOptions {

    sink?: LogSink;

    clock?: () => Date;

    base?: LogFields;
}

// Writes one JSON object per line. Every string value passes through redact,
// so a secret in a message or a field never reaches the output.
export function formatLogLine(

    level: LogLevel,

    msg: string,

    fields: LogFields,

    now: Date

): string {

    const record: Record<string, LogValue> = {};

    for (const [key, value] of Object.entries(fields)) {

        if (value === undefined) {

            continue;
        }

        record[key] = typeof value === "string"
            ? redact(value)
            : value;
    }

    record.timestamp = now.toISOString();

    record.level = level;

    record.msg = redact(msg);

    return JSON.stringify(record);
}

const defaultSink: LogSink = (level, line) => {

    if (level === "warn" || level === "error") {

        process.stderr.write(`${line}\n`);

        return;
    }

    process.stdout.write(`${line}\n`);
};

export function createLogger(

    options: LoggerOptions = {}

): Logger {

    const sink = options.sink ?? defaultSink;

    const clock = options.clock ?? (() => new Date());

    const base = options.base ?? {};

    const write = (

        level: LogLevel,

        msg: string,

        fields: LogFields = {}

    ): void => {

        sink(

            level,

            formatLogLine(

                level,

                msg,

                { ...base, ...fields },

                clock()
            )
        );
    };

    return {

        debug: (msg, fields) => write("debug", msg, fields),

        info: (msg, fields) => write("info", msg, fields),

        warn: (msg, fields) => write("warn", msg, fields),

        error: (msg, fields) => write("error", msg, fields),

        child: (fields) => createLogger({

            sink,

            clock,

            base: { ...base, ...fields }
        })
    };
}

export const logger: Logger = createLogger();
