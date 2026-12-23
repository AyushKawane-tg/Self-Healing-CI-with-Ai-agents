// Run IDs look like run-20261223T124756Z-1a2b3c4d. The pattern is strict because the ID becomes
// a file name, and a --run argument must never be able to point outside runs/.
const RUN_ID_PATTERN = /^run-\d{8}T\d{6}Z-[0-9a-f]{8}$/;

export function generateRunId(now: Date, randomHex: string): string {
    if (!/^[0-9a-f]{8}$/.test(randomHex)) {
        throw new RangeError("randomHex must be 8 lowercase hex characters");
    }

    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

    return `run-${stamp}-${randomHex}`;
}

export function isValidRunId(value: string): boolean {
    return RUN_ID_PATTERN.test(value);
}

export function assertRunId(value: string): string {
    if (!isValidRunId(value)) {
        throw new Error(`Invalid run ID: ${value.slice(0, 64)}`);
    }

    return value;
}