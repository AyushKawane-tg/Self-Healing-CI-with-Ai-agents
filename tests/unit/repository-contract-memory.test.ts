import { createMemoryDataStore } from "../../src/repositories/memory/memory-data-store.js";

import { runRepositoryContract } from "./support/repository-contract.js";

runRepositoryContract("memory", {

    createStore: async () => createMemoryDataStore(),

    enforcesUniqueIndexes: false
});
