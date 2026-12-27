import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
  projectSubdirectory,
} from "@t3tools/client-runtime/operations/projects";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
  type AtomCommand,
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@t3tools/contracts/auth";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import * as Atom from "effect/reactivity/Atom";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, waitForProject } from "../../state/entities";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { waitForStartedClone } from "../../state/projectClones";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentsWithScope } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import {
  environmentConnectedAtom,
  useRemoteConnectionStatus,
} from "../../state/use-remote-environment-registry";
import { untilDisconnected } from "./project-setup-connection";
import {
  projectRemoteUrl,
  type ProjectSetupTarget,
  projectSetupTargets,
} from "./project-setup-targets";

/** Matches the server's read cap: a larger file would arrive truncated. */
const COPYABLE_FILE_MAX_BYTES = 1024 * 1024;
/** Env files are the ignored files people almost always want on a new machine. */
const DEFAULT_COPIED_FILE_NAME = /^(?:\.env(?:\..+)?|\.envrc|\.dev\.vars)$/;

const NO_LINKS: ReadonlyArray<PeerLinkSummary> = [];

export function useProjectSetupTargets(
  project: EnvironmentProject | null,
  hosts: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
): ReadonlyArray<ProjectSetupTarget> {
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const configs = useServerConfigs();
  const canClone = useEnvironmentsWithScope(connectedEnvironments, AuthSourceControlWriteScope);
  const canCreate = useEnvironmentsWithScope(connectedEnvironments, AuthOrchestrationOperateScope);
  const canCopy = useEnvironmentsWithScope(connectedEnvironments, AuthAccessWriteScope);
  const machines = connectedEnvironments
    .filter(
      ({ environmentId, connectionState }) =>
        connectionState === "connected" &&
        configs.has(environmentId) &&
        canCreate.has(environmentId),
    )
    .map(({ environmentId, environmentLabel, isPinned }) => ({
      environmentId,
      label: environmentLabel,
      isPinned,
      canClone: canClone.has(environmentId),
      copiesFolders:
        configs.get(environmentId)?.environment.capabilities.linkedProjectCopy === true,
    }));
  // Relayed machines never grant access management, so this is the one holding their links.
  const copyHostId =
    project !== null && projectRemoteUrl(project) === ""
      ? (machines.find(
          ({ environmentId, copiesFolders }) =>
            copiesFolders &&
            canCopy.has(environmentId) &&
            offersLinkedEnvironments(configs.get(environmentId)),
        )?.environmentId ?? null)
      : null;
  const links = useEnvironmentQuery(
    copyHostId === null ? null : peerLinkEnvironment.list({ environmentId: copyHostId, input: {} }),
  );
  if (project === null) return [];
  return projectSetupTargets({
    project,
    hosts,
    machines,
    copyHostId,
    links: links.data?.links ?? NO_LINKS,
  });
}

export interface ProjectSetupResult {
  readonly project: EnvironmentProject;
  /** What did not make it across, for a warning. */
  readonly skipped: ReadonlyArray<string>;
}

interface SetupInput {
  readonly project: EnvironmentProject;
  readonly target: ProjectSetupTarget;
  readonly configs: ReadonlyMap<EnvironmentId, ServerConfig>;
  /** Added to the folder name when the usual one is taken. */
  readonly folderSuffix: string;
}

function commandError(result: Parameters<typeof squashAtomCommandFailure>[0]): Error {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error : new Error(String(error));
}

const isConnected = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentConnectedAtom(environmentId));

/** Runs a command unless the setup was given up; one still waiting for its machine is dropped. */
async function runSetupStep<W, A, E>(
  signal: AbortSignal,
  command: AtomCommand<W, A, E>,
  input: W,
  label: string,
) {
  if (signal.aborted) throw new Error("The setup was given up.");
  return runAtomCommand(appAtomRegistry, command, input, { label, reportFailure: false, signal });
}

/** The name of the folder the project gets on another machine. */
export function projectSetupFolder(
  project: EnvironmentProject,
  target: ProjectSetupTarget,
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
): string {
  const folder =
    target.copyHostId === null
      ? getCloneDirectoryPath(
          projectRemoteUrl(project),
          configs.get(target.environmentId)?.settings.ghqCloneLayout === true,
        )
      : project.workspaceRoot.split(/[/\\]/).findLast((part) => part.length > 0);
  return folder || "project";
}

function setupPath({ project, target, configs, folderSuffix }: SetupInput): string {
  return getCloneDestinationPath(
    getAddProjectInitialQuery(configs.get(target.environmentId)?.settings.addProjectBaseDirectory),
    `${projectSetupFolder(project, target, configs)}${folderSuffix}`,
  );
}

async function listEnvFiles(project: EnvironmentProject, canSearch: boolean, signal: AbortSignal) {
  // The listing is capped; searching by name keeps other ignored files from crowding these out.
  const lists = await Promise.all(
    (canSearch ? [".env", ".dev.vars"] : [undefined]).map((query) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.listIgnoredFiles({
          environmentId: project.environmentId,
          input: { cwd: project.workspaceRoot, ...(query ? { query } : {}) },
        }),
        { label: "List files to copy", reportFailure: false, refresh: true, signal },
      ),
    ),
  );
  const files = new Map<string, number>();
  let truncated = false;
  for (const listed of lists) {
    if (listed._tag === "Failure") throw commandError(listed);
    truncated ||= listed.value.truncated;
    for (const { path, byteLength } of listed.value.files) {
      if (DEFAULT_COPIED_FILE_NAME.test(path.split("/").at(-1) ?? path)) {
        files.set(path, byteLength);
      }
    }
  }
  return { files: [...files], truncated };
}

type EnvFile = { readonly path: string; readonly contents: string };

/** Reads the source's env files. A file or list it cannot read is reported, never fatal. */
async function readEnvFiles(
  project: EnvironmentProject,
  canSearch: boolean,
  base64: boolean,
  signal: AbortSignal,
) {
  const skipped: Array<string> = [];
  const { files, truncated } = await listEnvFiles(project, canSearch, signal);
  if (truncated) skipped.push("Some env files may be missing: the project has too many to list.");
  const read = await Promise.all(
    files.map(async ([path, byteLength]): Promise<EnvFile | null> => {
      if (byteLength > COPYABLE_FILE_MAX_BYTES) {
        skipped.push(`${path}: larger than 1 MB`);
        return null;
      }
      const result = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: path,
            ...(base64 ? { encoding: "base64" as const } : {}),
          },
        }),
        { label: "Read file to copy", reportFailure: false, refresh: true, signal },
      );
      if (result._tag === "Success" && !result.value.truncated) {
        return { path, contents: result.value.contents };
      }
      skipped.push(`${path}: could not be read`);
      return null;
    }),
  );
  return { files: read.filter((file) => file !== null), skipped };
}

async function cloneProject(input: SetupInput, signal: AbortSignal) {
  const { project, target, configs } = input;
  const remoteUrl = projectRemoteUrl(project);
  const source = configs.get(project.environmentId)?.environment.capabilities;
  const base64 =
    source?.base64FileTransfer === true &&
    configs.get(target.environmentId)?.environment.capabilities.base64FileTransfer === true;
  const reachable = isConnected(project.environmentId);
  const { files, skipped } =
    source?.ignoredFileListing === true && reachable
      ? await untilDisconnected(
          (reading) => readEnvFiles(project, source.ignoredFileSearch === true, base64, reading),
          {
            isConnected: () => isConnected(project.environmentId),
            // oxlint-disable-next-line t3code/no-untranslated-copy -- Skofo fork copy, English only
            message: "it disconnected",
          },
        ).catch((cause: unknown) => ({
          files: [],
          skipped: [
            `Env files could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
          ],
        }))
      : {
          files: [],
          skipped: [
            `Env files were not copied: the source machine ${reachable ? "runs a T3 version that cannot list them" : "is unavailable"}.`,
          ],
        };
  const subdirectory = projectSubdirectory(
    project.repositoryIdentity?.rootPath,
    project.workspaceRoot,
  );
  const started = await runSetupStep(
    signal,
    sourceControlEnvironment.startProjectClone,
    {
      environmentId: target.environmentId,
      input: {
        projectId: ProjectId.make(uuidv4()),
        title: project.title,
        createdAt: new Date().toISOString(),
        remoteUrl,
        destinationPath: setupPath(input),
        ...(subdirectory ? { subdirectory } : {}),
      },
    },
    "Set up project",
  );
  if (started._tag === "Failure") throw commandError(started);
  const { projectId, cwd } = started.value;
  const clone = await waitForStartedClone(target.environmentId, started.value, signal);
  if (!clone.done) {
    throw new Error(clone.error ?? `The clone on ${target.label} did not finish.`);
  }
  for (const { path, contents } of files) {
    const write = (root: string, relativePath: string) =>
      runSetupStep(
        signal,
        projectEnvironment.writeFile,
        {
          environmentId: target.environmentId,
          input: {
            cwd: root,
            relativePath,
            contents,
            ...(base64 ? { encoding: "base64" as const } : {}),
          },
        },
        "Copy file to machine",
      );
    let written = await write(subdirectory ? `${cwd}/${subdirectory}` : cwd, path);
    // The project stays at the repository root when the clone lacks the subdirectory.
    if (written._tag === "Failure" && subdirectory) {
      written = await write(cwd, `${subdirectory}/${path}`);
    }
    if (written._tag === "Failure") skipped.push(`${path}: could not be written`);
  }
  return { projectId, skipped };
}

async function copyProjectFolder(
  input: SetupInput,
  copyHostId: EnvironmentId,
  signal: AbortSignal,
) {
  const { project, target } = input;
  const copied = await runSetupStep(
    signal,
    peerLinkEnvironment.copyProject,
    {
      environmentId: copyHostId,
      input: {
        sourceEnvironmentId: project.environmentId,
        sourcePath: project.workspaceRoot,
        targetEnvironmentId: target.environmentId,
        targetPath: setupPath(input),
      },
    },
    "Copy project to machine",
  );
  if (copied._tag === "Failure") throw commandError(copied);
  const projectId = ProjectId.make(uuidv4());
  const created = await runSetupStep(
    signal,
    projectEnvironment.create,
    {
      environmentId: target.environmentId,
      input: {
        projectId,
        title: project.title,
        workspaceRoot: copied.value.targetPath,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: null,
      },
    },
    "Add copied project",
  );
  if (created._tag === "Failure") throw commandError(created);
  return { projectId, skipped: copied.value.skipped };
}

async function runSetup(input: SetupInput, signal: AbortSignal): Promise<ProjectSetupResult> {
  const { target } = input;
  const { projectId, skipped } =
    target.copyHostId === null
      ? await cloneProject(input, signal)
      : await copyProjectFolder(input, target.copyHostId, signal);
  // The draft resolves its project from the client store, so wait for the create event.
  const project = await waitForProject({ environmentId: target.environmentId, projectId }, 15_000);
  if (project === null) {
    throw new Error(
      `The project is on ${target.label} but has not reached this device yet. It will appear in the project list shortly.`,
    );
  }
  return { project, skipped };
}

/** The machine each project is being set up on, by scoped project key. Outlives the picker. */
export const projectSetupsAtom = Atom.make<ReadonlyMap<string, ProjectSetupTarget>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:project-setups"),
);

/**
 * Puts the project on `target` and resolves once it is ready to start a task in, or with null
 * when the project is already being set up somewhere.
 */
export async function setUpProject(input: SetupInput): Promise<ProjectSetupResult | null> {
  const { project, target } = input;
  const key = scopedProjectKey(project.environmentId, project.id);
  const setups = appAtomRegistry.get(projectSetupsAtom);
  if (setups.has(key)) return null;
  appAtomRegistry.set(projectSetupsAtom, new Map(setups).set(key, target));
  const machines = [target.environmentId, ...(target.copyHostId ? [target.copyHostId] : [])];
  try {
    return await untilDisconnected((signal) => runSetup(input, signal), {
      isConnected: () => machines.every(isConnected),
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Skofo fork copy, English only
      message: `The connection was lost during setup. Check on ${target.label} whether the project and its env files arrived.`,
    });
  } finally {
    const remaining = new Map(appAtomRegistry.get(projectSetupsAtom));
    remaining.delete(key);
    appAtomRegistry.set(projectSetupsAtom, remaining);
  }
}
