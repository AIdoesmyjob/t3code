import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
  projectSubdirectory,
} from "@t3tools/client-runtime/operations/projects";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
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

import { scopedProjectKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, waitForProject } from "../../state/entities";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { waitForHandoffClone } from "../../state/projectClones";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentsWithScope } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import {
  useRemoteConnectionStatus,
  useSavedRemoteConnections,
} from "../../state/use-remote-environment-registry";
import { linkedRelayRoot } from "../connection/mobileLinkedRelay";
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
  const { savedConnectionsById } = useSavedRemoteConnections();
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
  // Only the machine this app signs in to directly holds the links the copy goes through.
  const copyHostId =
    project !== null && projectRemoteUrl(project) === ""
      ? (machines.find(({ environmentId, copiesFolders }) => {
          const saved = savedConnectionsById[environmentId];
          return (
            copiesFolders &&
            canCopy.has(environmentId) &&
            saved !== undefined &&
            linkedRelayRoot(saved.httpBaseUrl) !== null &&
            offersLinkedEnvironments(configs.get(environmentId))
          );
        })?.environmentId ?? null)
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
  /** Files or links that did not make it across, for a warning. */
  readonly skipped: ReadonlyArray<string>;
}

function commandError(result: Parameters<typeof squashAtomCommandFailure>[0]): Error {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error : new Error(String(error));
}

async function readDefaultIgnoredFiles(project: EnvironmentProject, base64: boolean) {
  const listed = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.listIgnoredFiles({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot },
    }),
    { label: "List files to copy", reportFailure: false, refresh: true },
  );
  if (listed._tag === "Failure") throw commandError(listed);
  const paths = listed.value.files.filter(({ path }) =>
    DEFAULT_COPIED_FILE_NAME.test(path.split("/").at(-1) ?? path),
  );
  return Promise.all(
    paths.map(async ({ path, byteLength }) => {
      if (byteLength > COPYABLE_FILE_MAX_BYTES) return { path, contents: null };
      const read = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: path,
            ...(base64 ? { encoding: "base64" as const } : {}),
          },
        }),
        { label: "Read file to copy", reportFailure: false, refresh: true },
      );
      return {
        path,
        contents: read._tag === "Failure" || read.value.truncated ? null : read.value.contents,
      };
    }),
  );
}

async function cloneProject(
  project: EnvironmentProject,
  target: ProjectSetupTarget,
  remoteUrl: string,
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
) {
  const sourceCapabilities = configs.get(project.environmentId)?.environment.capabilities;
  const targetConfig = configs.get(target.environmentId);
  const base64 =
    sourceCapabilities?.base64FileTransfer === true &&
    targetConfig?.environment.capabilities.base64FileTransfer === true;
  // Read first, so an unreadable source fails before anything is made on the target.
  const files =
    sourceCapabilities?.ignoredFileListing === true
      ? await readDefaultIgnoredFiles(project, base64)
      : [];
  const subdirectory = projectSubdirectory(
    project.repositoryIdentity?.rootPath,
    project.workspaceRoot,
  );
  const started = await runAtomCommand(
    appAtomRegistry,
    sourceControlEnvironment.startProjectClone,
    {
      environmentId: target.environmentId,
      input: {
        projectId: ProjectId.make(uuidv4()),
        title: project.title,
        createdAt: new Date().toISOString(),
        remoteUrl,
        destinationPath: getCloneDestinationPath(
          getAddProjectInitialQuery(targetConfig?.settings.addProjectBaseDirectory),
          getCloneDirectoryPath(remoteUrl, targetConfig?.settings.ghqCloneLayout === true),
        ),
        ...(subdirectory ? { subdirectory } : {}),
      },
    },
    { label: "Set up project", reportFailure: false },
  );
  if (started._tag === "Failure") throw commandError(started);
  const { projectId, cwd } = started.value;
  const clone = await waitForHandoffClone(target.environmentId, projectId);
  if (clone?.phase !== "done") {
    throw new Error(clone?.error ?? `The clone on ${target.label} did not finish.`);
  }
  const skipped: Array<string> = [];
  for (const { path, contents } of files) {
    const written =
      contents === null
        ? null
        : await runAtomCommand(
            appAtomRegistry,
            projectEnvironment.writeFile,
            {
              environmentId: target.environmentId,
              input: {
                cwd: subdirectory ? `${cwd}/${subdirectory}` : cwd,
                relativePath: path,
                contents,
                ...(base64 ? { encoding: "base64" as const } : {}),
              },
            },
            { label: "Copy file to machine", reportFailure: false },
          );
    if (written?._tag !== "Success") skipped.push(path);
  }
  return { projectId, skipped };
}

async function copyProjectFolder(
  project: EnvironmentProject,
  target: ProjectSetupTarget,
  copyHostId: EnvironmentId,
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
) {
  const folder =
    project.workspaceRoot.split(/[/\\]/).findLast((part) => part.length > 0) ?? "project";
  const copied = await runAtomCommand(
    appAtomRegistry,
    peerLinkEnvironment.copyProject,
    {
      environmentId: copyHostId,
      input: {
        sourceEnvironmentId: project.environmentId,
        sourcePath: project.workspaceRoot,
        targetEnvironmentId: target.environmentId,
        targetPath: getCloneDestinationPath(
          getAddProjectInitialQuery(
            configs.get(target.environmentId)?.settings.addProjectBaseDirectory,
          ),
          folder,
        ),
      },
    },
    { label: "Copy project to machine", reportFailure: false },
  );
  if (copied._tag === "Failure") throw commandError(copied);
  const projectId = ProjectId.make(uuidv4());
  const created = await runAtomCommand(
    appAtomRegistry,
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
    { label: "Add copied project", reportFailure: false },
  );
  if (created._tag === "Failure") throw commandError(created);
  return { projectId, skipped: copied.value.skipped };
}

// Outlives the picker, so leaving it and tapping the machine again joins the running setup.
const running = new Map<string, Promise<ProjectSetupResult>>();

/** Puts the project on `target` and resolves once it is ready to start a task in. */
export function setUpProject(
  project: EnvironmentProject,
  target: ProjectSetupTarget,
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
): Promise<ProjectSetupResult> {
  const key = `${scopedProjectKey(project.environmentId, project.id)}>${target.environmentId}`;
  const current = running.get(key);
  if (current) return current;
  const setup = (async () => {
    const { projectId, skipped } =
      target.copyHostId === null
        ? await cloneProject(project, target, projectRemoteUrl(project), configs)
        : await copyProjectFolder(project, target, target.copyHostId, configs);
    // The draft resolves its project from the client store, so wait for the create event.
    const ready = await waitForProject({ environmentId: target.environmentId, projectId }, 15_000);
    if (ready === null) {
      throw new Error(
        `The project is on ${target.label} but has not reached this device yet. It will appear in the project list shortly.`,
      );
    }
    return { project: ready, skipped };
  })().finally(() => running.delete(key));
  running.set(key, setup);
  return setup;
}
