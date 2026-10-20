/**
 * Hard limits shared by the importer and the Workspace, so anything you can build in the app
 * can always be exported and imported again.
 */
export const LIMITS = {
  maxChars: 5_000_000,
  maxTasks: 20_000,
  /** warn above this depth, refuse above taskDepthError (root tasks are depth 1) */
  taskDepthWarn: 32,
  taskDepthError: 64,
  projectDepthWarn: 8,
  projectDepthError: 32,
} as const;
