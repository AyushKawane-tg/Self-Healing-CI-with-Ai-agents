// Values of environment variables with these name suffixes are treated as secrets.
const SECRET_ENV_NAME = /(KEY|TOKEN|SECRET|PASSWORD)$/i;

const MIN_SECRET_ENV_LENGTH = 8;

interface RedactionRule {

    pattern: RegExp;

    replacement: string;
}

const RULES: readonly RedactionRule[] = [

    {
        pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
        replacement: "[REDACTED PRIVATE KEY]"
    },

    {
        pattern: /AIza[0-9A-Za-z_-]{20,}/g,
        replacement: "[REDACTED API KEY]"
    },

    {
        pattern: /\bAKIA[0-9A-Z]{16}\b/g,
        replacement: "[REDACTED ACCESS KEY ID]"
    },

    {
        pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
        replacement: "Bearer [REDACTED]"
    },

    // The lookahead keeps counters such as "totalTokens": 12 readable.
    {
        pattern: /(password|token|secret)(?!s\b)(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,
        replacement: "$1$2[REDACTED]"
    }
];

function secretEnvValues(env: NodeJS.ProcessEnv): string[] {

    return Object.entries(env)

        .filter((entry): entry is [string, string] =>

            SECRET_ENV_NAME.test(entry[0]) &&

            typeof entry[1] === "string" &&

            entry[1].length >= MIN_SECRET_ENV_LENGTH
        )

        .map(([, value]) => value)

        // Longest first, so a value that contains another value is masked whole.
        .sort((a, b) => b.length - a.length);
}

export function redact(

    text: string,

    env: NodeJS.ProcessEnv = process.env

): string {

    let result = text;

    for (const value of secretEnvValues(env)) {

        result = result.split(value).join("[REDACTED ENV VALUE]");
    }

    for (const rule of RULES) {

        result = result.replace(rule.pattern, rule.replacement);
    }

    return result;
}

// Keeps the first headChars and last tailChars of a log and marks the gap.
export function boundLog(

    text: string,

    headChars: number,

    tailChars: number

): string {

    if (
        !Number.isInteger(headChars) ||
        !Number.isInteger(tailChars) ||
        headChars < 0 ||
        tailChars < 0
    ) {
        throw new RangeError(
            "headChars and tailChars must be non-negative integers"
        );
    }

    if (text.length <= headChars + tailChars) {

        return text;
    }

    const omitted = text.length - headChars - tailChars;

    const tail = tailChars > 0

        ? text.slice(-tailChars)

        : "";

    return `${text.slice(0, headChars)}\n[... ${omitted} characters omitted ...]\n${tail}`;
}
