import {
    StoreError,
    type ListQuery,
    type Page,
    type Repository,
    type Versioned
} from "../repository.interfaces.js";

// BLOCKED: nothing in this folder has run against a MongoDB server. The adapter codes
// against this port, so it compiles without the driver. The driver is not a dependency
// yet (D9 does not list it). A composition root wraps a real driver collection in this
// shape once a database exists.

export type MongoDocument = Record<string, unknown>;

export interface MongoCollectionPort {

    findOne(filter: MongoDocument): Promise<MongoDocument | null>;

    // Rejects with an error whose code is 11000 on a duplicate key.
    insertOne(document: MongoDocument): Promise<void>;

    // Returns the number of documents the filter matched.
    replaceOne(filter: MongoDocument, document: MongoDocument): Promise<number>;

    find(

        filter: MongoDocument,

        options: { skip: number; limit: number; sort: Record<string, 1 | -1> }
    ): Promise<MongoDocument[]>;

    countDocuments(filter: MongoDocument): Promise<number>;

    createIndex(

        keys: Record<string, 1 | -1>,

        options: { name: string; unique: boolean }
    ): Promise<void>;
}

export interface MongoDatabasePort {

    collection(name: string): MongoCollectionPort;
}

const DUPLICATE_KEY_CODE = 11000;

// Maps the entity ID to _id, so the store never holds two copies of the key.
function toDocument<T extends Versioned>(entity: T): MongoDocument {

    const { id, ...rest } = entity;

    return { ...rest, _id: id };
}

function fromDocument<T extends Versioned>(document: MongoDocument): T {

    const { _id, ...rest } = document;

    return { ...rest, id: String(_id) } as unknown as T;
}

function toFilter<T>(where: Partial<T> | undefined): MongoDocument {

    if (where === undefined) {

        return {};
    }

    const filter: MongoDocument = {};

    for (const [key, value] of Object.entries(where)) {

        filter[key === "id" ? "_id" : key] = value;
    }

    return filter;
}

function isDuplicateKey(error: unknown): boolean {

    return typeof error === "object" &&

        error !== null &&

        "code" in error &&

        error.code === DUPLICATE_KEY_CODE;
}

export class MongoRepository<T extends Versioned> implements Repository<T> {

    constructor(

        private readonly collection: MongoCollectionPort,

        // Field used for newest-first ordering in list().
        private readonly sortField: string
    ) {}

    async get(id: string): Promise<T | null> {

        const document = await this.collection.findOne({ _id: id });

        return document === null ? null : fromDocument<T>(document);
    }

    async insert(entity: Omit<T, "version">): Promise<T> {

        const stored = { ...entity, version: 1 } as T;

        try {

            await this.collection.insertOne(toDocument(stored));

        } catch (error) {

            if (isDuplicateKey(error)) {

                throw new StoreError("duplicate", `Entity ${entity.id} already exists`);
            }

            throw error;
        }

        return stored;
    }

    async replace(entity: T, expectedVersion: number): Promise<T> {

        const stored = { ...entity, version: expectedVersion + 1 } as T;

        const matched = await this.collection.replaceOne(

            { _id: entity.id, version: expectedVersion },

            toDocument(stored)
        );

        if (matched === 1) {

            return stored;
        }

        const exists = await this.collection.findOne({ _id: entity.id });

        if (exists === null) {

            throw new StoreError("not_found", `Entity ${entity.id} does not exist`);
        }

        throw new StoreError("version_conflict", `Entity ${entity.id} changed since version ${expectedVersion}`);
    }

    async list(query: ListQuery<T>): Promise<Page<T>> {

        const filter = toFilter(query.where);

        const [documents, total] = await Promise.all([

            this.collection.find(filter, {

                skip: query.offset,

                limit: query.limit,

                sort: { [this.sortField]: -1 }
            }),

            this.collection.countDocuments(filter)
        ]);

        return {

            items: documents.map(document => fromDocument<T>(document)),

            total,

            limit: query.limit,

            offset: query.offset
        };
    }
}
