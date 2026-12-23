import type { Principal } from "../api/middleware/auth.js";

import type {
    DataStore,
    Page,
    RepositoryEntity
} from "../repositories/repository.interfaces.js";

import { recordAudit } from "../services/job-lifecycle.service.js";

export interface RepositoryPageQuery {

    limit: number;

    offset: number;
}

export interface CreateRepositoryInput {

    fullName: string;
}

export class RepositoriesController {

    constructor(

        private readonly store: DataStore,

        private readonly clock: () => number
    ) {}

    list(page: RepositoryPageQuery): Promise<Page<RepositoryEntity>> {

        return this.store.repositories.list({ limit: page.limit, offset: page.offset });
    }

    // The full name is the ID, so a second registration of the same repository is a
    // duplicate error (409).
    async create(principal: Principal, input: CreateRepositoryInput): Promise<RepositoryEntity> {

        const now = new Date(this.clock()).toISOString();

        const repository = await this.store.repositories.insert({

            id: input.fullName,

            fullName: input.fullName,

            createdAt: now
        });

        await recordAudit(this.store, {

            actor: principal.keyId,

            action: "repository.register",

            jobId: null,

            detail: `registered ${input.fullName}`,

            at: now
        });

        return repository;
    }
}
