import { MongoClient, type Collection, type Document } from "mongodb";

import { ensureIndexes } from "./indexes.js";

import type {
    MongoCollectionPort,
    MongoDatabasePort,
    MongoDocument
} from "./mongo-repository.js";

// Wraps the official driver in the port the repositories use. Verified against fakes
// only unless the Mongo integration test actually ran against a server.

export interface MongoConnection {

    database: MongoDatabasePort;

    // Drops the whole database. Tests use it to clean up a throwaway database.
    dropDatabase(): Promise<void>;

    close(): Promise<void>;
}

export interface MongoConnectOptions {

    // Server selection and connect timeout. Keep it short so startup fails fast.
    timeoutMs: number;

    databaseName?: string;
}

class DriverCollection implements MongoCollectionPort {

    constructor(private readonly collection: Collection<Document>) {}

    async findOne(filter: MongoDocument): Promise<MongoDocument | null> {

        return await this.collection.findOne(filter as Document);
    }

    async insertOne(document: MongoDocument): Promise<void> {

        // A duplicate key rejects with MongoServerError whose code is 11000.
        await this.collection.insertOne(document as Document);
    }

    async replaceOne(filter: MongoDocument, document: MongoDocument): Promise<number> {

        const result = await this.collection.replaceOne(filter as Document, document as Document);

        return result.matchedCount;
    }

    async find(

        filter: MongoDocument,

        options: { skip: number; limit: number; sort: Record<string, 1 | -1> }

    ): Promise<MongoDocument[]> {

        return await this.collection

            .find(filter as Document)

            .sort(options.sort)

            .skip(options.skip)

            .limit(options.limit)

            .toArray();
    }

    async countDocuments(filter: MongoDocument): Promise<number> {

        return await this.collection.countDocuments(filter as Document);
    }

    async createIndex(

        keys: Record<string, 1 | -1>,

        options: { name: string; unique: boolean }

    ): Promise<void> {

        await this.collection.createIndex(keys, options);
    }
}

// Connects, pings, and creates the indexes. Rejects when the server is unreachable.
// The error message never contains the URI, because it can hold credentials.
export async function connectMongo(uri: string, options: MongoConnectOptions): Promise<MongoConnection> {

    const client = new MongoClient(uri, {

        serverSelectionTimeoutMS: options.timeoutMs,

        connectTimeoutMS: options.timeoutMs
    });

    try {

        await client.connect();

        const db = client.db(options.databaseName);

        await db.command({ ping: 1 });

        const database: MongoDatabasePort = {

            collection: (name: string) => new DriverCollection(db.collection(name))
        };

        await ensureIndexes(database);

        return {

            database,

            dropDatabase: async () => {

                await db.dropDatabase();
            },

            close: () => client.close()
        };

    } catch {

        await client.close().catch(() => undefined);

        throw new Error("MongoDB is unreachable or rejected the connection");
    }
}
