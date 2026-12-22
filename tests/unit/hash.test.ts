import assert from "node:assert/strict";

import { createHash } from "node:crypto";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    after,
    before,
    describe,
    it
} from "node:test";

import {
    hashBytes,
    hashContent,
    hashFile,
    hashFileBytes
} from "../../src/utils/hash.util.js";

let scratch: string;

before(async () => {

    scratch = await mkdtemp(join(tmpdir(), "hash-test-"));
});

after(async () => {

    await rm(scratch, { recursive: true, force: true });
});

describe("raw-byte hashing", () => {

    it("hashes the same bytes to the same SHA-256 as node:crypto", () => {

        const expected = createHash("sha256")
            .update(Buffer.from("hello\n", "utf8"))
            .digest("hex");

        assert.equal(hashBytes(Buffer.from("hello\n", "utf8")), expected);

        assert.equal(hashContent("hello\n"), expected);
    });

    it("hashes files that differ only in invalid UTF-8 differently", async () => {

        // 0xff and 0xfe are never valid in UTF-8. Decoding both as text gives U+FFFD,
        // so a text-based hash would treat the two files as equal.
        const first = join(scratch, "first.bin");

        const second = join(scratch, "second.bin");

        await writeFile(first, Buffer.from([0x61, 0xff, 0x62]));

        await writeFile(second, Buffer.from([0x61, 0xfe, 0x62]));

        const firstText = await readFile(first, "utf8");

        const secondText = await readFile(second, "utf8");

        assert.equal(firstText, secondText, "the decoded text is identical");

        const firstHash = await hashFileBytes(first);

        const secondHash = await hashFileBytes(second);

        assert.notEqual(firstHash, secondHash);

        assert.equal(await hashFile(first), firstHash);
    });

    it("matches hashContent for a valid UTF-8 text file", async () => {

        const path = join(scratch, "valid.txt");

        await writeFile(path, "const a = 1;\n", "utf8");

        assert.equal(await hashFile(path), hashContent("const a = 1;\n"));
    });
});
