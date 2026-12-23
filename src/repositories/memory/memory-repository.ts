import {
    StoreError,
    type ListQuery,
    type Page,
    type Repository,
    type Versioned
} from "../repository.interfaces.js";

// In-process storage for local development and tests. Data is lost on restart, and
// no other process can see it. Selected only by DATA_STORE=memory.
export class MemoryRepository<T extends Versioned> implements Repository<T> {

    private readonly rows = new Map<string, T>();

    async get(id: string): Promise<T | null> {

        const row = this.rows.get(id);

        return row === undefined ? null : structuredClone(row);
    }

    async insert(entity: Omit<T, "version">): Promise<T> {

        const id = entity.id;

        if (this.rows.has(id)) {

            throw new StoreError("duplicate", `Entity ${id} already exists`);
        }

        const stored = { ...entity, version: 1 } as T;

        this.rows.set(id, stored);

        return structuredClone(stored);
    }

    async replace(entity: T, expectedVersion: number): Promise<T> {

        const current = this.rows.get(entity.id);

        if (current === undefined) {

            throw new StoreError("not_found", `Entity ${entity.id} does not exist`);
        }

        if (current.version !== expectedVersion) {

            throw new StoreError(

                "version_conflict",

                `Entity ${entity.id} is at version ${current.version}, not ${expectedVersion}`
            );
        }

        const stored = { ...entity, version: expectedVersion + 1 } as T;

        this.rows.set(entity.id, stored);

        return structuredClone(stored);
    }

    async list(query: ListQuery<T>): Promise<Page<T>> {

        const matches = [...this.rows.values()]

            .filter(row => matchesWhere(row, query.where))

            // Newest first, by insertion order.
            .reverse();

        const items = matches

            .slice(query.offset, query.offset + query.limit)

            .map(row => structuredClone(row));

        return {

            items,

            total: matches.length,

            limit: query.limit,

            offset: query.offset
        };
    }
}

function matchesWhere<T>(row: T, where: Partial<T> | undefined): boolean {

    if (where === undefined) {

        return true;
    }

    const fields = row as unknown as Record<string, unknown>;

    return Object.entries(where).every(

        ([key, value]) => fields[key] === value
    );
}
