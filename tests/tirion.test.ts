import { executeTirion } from "../src/tools/tirion.tool.js";

async function main() {

    const result = await executeTirion({
        prompt: "Reply with exactly: tirion-ok",
        timeoutMs: 60000
    });

    console.log(JSON.stringify(result, null, 2));

    if (
        !result.success ||
        !result.output.includes("tirion-ok")
    ) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});