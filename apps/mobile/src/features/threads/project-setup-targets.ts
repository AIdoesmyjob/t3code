import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import { withoutRemoteUrlCredentials } from "@t3tools/shared/cloneUrl";

/** The remote another machine clones the project from, or "" for a project without one. */
export function projectRemoteUrl(project: Pick<EnvironmentProject, "repositoryIdentity">): string {
  return withoutRemoteUrlCredentials(
    project.repositoryIdentity?.origin?.remoteUrl ??
      project.repositoryIdentity?.locator.remoteUrl ??
      "",
  );
}

export interface ProjectSetupTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isPinned: boolean;
  /** The environment that relays the folder copy; null when the target clones a git remote. */
  readonly copyHostId: EnvironmentId | null;
}

/**
 * Connected machines that do not have the project yet and can take it: by a clone for a project
 * with a git remote, or by a folder copy through the environment that links both machines.
 */
export function projectSetupTargets(input: {
  readonly project: Pick<EnvironmentProject, "environmentId" | "repositoryIdentity">;
  /** Machines that already have the project. */
  readonly hosts: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  /** Connected machines this device may add projects on. */
  readonly machines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly isPinned: boolean;
    readonly canClone: boolean;
    readonly copiesFolders: boolean;
  }>;
  readonly copyHostId: EnvironmentId | null;
  readonly links: ReadonlyArray<Pick<PeerLinkSummary, "environmentId" | "status" | "access">>;
}): ReadonlyArray<ProjectSetupTarget> {
  const isLocal = projectRemoteUrl(input.project) === "";
  const copyHostId = isLocal ? input.copyHostId : null;
  const exchangesFolders = (environmentId: EnvironmentId) =>
    input.machines.some(
      (machine) => machine.environmentId === environmentId && machine.copiesFolders,
    ) &&
    (environmentId === copyHostId ||
      input.links.some(
        (link) =>
          link.environmentId === environmentId &&
          link.status === "reachable" &&
          link.access === "full-access",
      ));
  if (isLocal && (copyHostId === null || !exchangesFolders(input.project.environmentId))) return [];

  const taken = new Set([
    input.project.environmentId,
    ...input.hosts.map(({ environmentId }) => environmentId),
  ]);
  const targets = input.machines
    .filter(
      (machine) =>
        !taken.has(machine.environmentId) &&
        (isLocal ? exchangesFolders(machine.environmentId) : machine.canClone),
    )
    .map(({ environmentId, label, isPinned }) => ({ environmentId, label, isPinned, copyHostId }));
  return [...targets].sort(
    (a, b) => Number(b.isPinned) - Number(a.isPinned) || a.label.localeCompare(b.label),
  );
}
