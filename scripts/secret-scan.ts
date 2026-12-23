import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Repo-local secret scan over tracked files. Prints file and line only, never the matched text.
const PATTERNS: Array<[string, RegExp]> = [
    ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
    ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
    ["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/],
    ["Bearer-style long token", /\bsk-[A-Za-z0-9]{32,}\b/]
];
// Test files that hold synthetic fixtures for the redactor and JWT tests.
const FIXTURES = new Set(["tests/unit/github-app-auth.test.ts", "tests/unit/redact.test.ts"]);
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
let findings = 0;
for (const file of files) {
    if (file.endsWith("package-lock.json") || file === "scripts/secret-scan.ts" || FIXTURES.has(file)) {
        continue;
    }
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch {
        continue;
    }
    text.split("\n").forEach((line, index) => {
        for (const [name, pattern] of PATTERNS) {
            if (pattern.test(line)) {
                findings += 1;
                console.error(`${file}:${index + 1}: possible ${name}`);
            }
        }
    });
}
console.log(`secret-scan: ${files.length} files, ${findings} finding(s)`);
process.exit(findings === 0 ? 0 : 1);