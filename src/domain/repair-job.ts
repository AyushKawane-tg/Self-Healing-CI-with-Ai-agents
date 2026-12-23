// Work item carried by the queue. It holds identifiers only. The worker loads the job
// record and the repair workflow input from the store, so the queue never holds secrets
// or large payloads.
export interface RepairJobPayload {

    jobId: string;

    repository: string;

    headSha: string;

    failingJobName: string;
}
