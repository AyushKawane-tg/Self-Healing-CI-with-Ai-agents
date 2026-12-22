export type WorkspaceStatus =
    | "created"
    | "patched"
    | "invalid"
    | "deleted";

export interface Workspace {

    workspaceId: string;

    failureId: string;

    repositoryPath: string;

    workspacePath: string;

    status: WorkspaceStatus;

    createdAt: string;
}