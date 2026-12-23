import { randomUUID } from "node:crypto";

import { after } from "node:test";

import { createMongoDataStore } from "../../src/repositories/mongo/mongo-data-store.js";

import { connectMongo, type MongoConnection } from "../../src/repositories/mongo/mongo-driver.js";

import { runRepositoryContract } from "../unit/support/repository-contract.js";

// Runs the shared repository contract against a real MongoDB only when MONGODB_URI is set
// and the server answers within about 1.5 s. Otherwise it prints a skip reason and exits 0.
// It never installs or starts a server. Each test uses a throwaway database that is dropped.

const PROBE_TIMEOUT_MS = 1500;

const uri = process.env.MONGODB_URI;

const open: MongoConnection[] = [];

async function reachable(): Promise<boolean> {

    if (uri === undefined || uri === "") {

        console.log("SKIP repository-contract-mongo: MONGODB_URI is not set");

        return false;
    }

    try {

        const probe = await connectMongo(uri, {

            timeoutMs: PROBE_TIMEOUT_MS,

            databaseName: `agentic_cicd_probe_${randomUUID().slice(0, 8)}`
        });

        await probe.dropDatabase();

        await probe.close();

        return true;

    } catch {

        console.log(`SKIP repository-contract-mongo: MongoDB not reachable within ${PROBE_TIMEOUT_MS} ms`);

        return false;
    }
}

if (await reachable()) {

    runRepositoryContract("mongo", {

        enforcesUniqueIndexes: true,

        createStore: async () => {

            const connection = await connectMongo(uri as string, {

                timeoutMs: PROBE_TIMEOUT_MS * 4,

                databaseName: `agentic_cicd_contract_${randomUUID().slice(0, 8)}`
            });

            open.push(connection);

            return createMongoDataStore(connection.database);
        }
    });

    after(async () => {

        for (const connection of open) {

            await connection.dropDatabase().catch(() => undefined);

            await connection.close().catch(() => undefined);
        }
    });
}
