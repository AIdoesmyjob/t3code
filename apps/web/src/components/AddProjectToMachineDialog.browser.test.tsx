import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";

const clone = vi.hoisted(() => vi.fn());
const copyFolder = vi.hoisted(() => vi.fn());
const snapshots = vi.hoisted(() => vi.fn<() => ReadonlyArray<ProjectCloneSnapshot>>());

vi.mock(import("../lib/addProjectToMachine"), async (original) => ({
  ...(await original()),
  addProjectToMachine: clone,
  copyLocalProjectToMachine: copyFolder,
}));
vi.mock(import("../state/projectClones"), async (original) => ({
  ...(await original()),
  // Clones land on the target machine only.
  useEnvironmentProjectClones: (environmentId) =>
    environmentId === "environment-2" ? snapshots() : [],
}));

const project = vi.hoisted(() => {
  let value: unknown = null;
  const listeners = new Set<() => void>();
  return {
    // Each test starts from no project and no listeners left by an earlier test.
    setup: (initial: unknown) => {
      value = initial;
      listeners.clear();
    },
    get: () => value,
    set: (next: unknown) => {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock(import("../state/entities"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original()),
    readProject: (() => project.get()) as never,
    subscribeProject: ((_ref: unknown, listener: (value: unknown) => void) =>
      project.subscribe(() => listener(project.get()))) as never,
    useProject: (() => useSyncExternalStore(project.subscribe, project.get)) as never,
  };
});
vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("environment-1"),
  useEnvironments: (() => ({
    environments: [
      { environmentId: EnvironmentId.make("environment-2") },
      {
        environmentId: EnvironmentId.make("environment-3"),
        serverConfig: {
          environment: {
            platform: { machine: "linux" },
            capabilities: { ignoredFileListing: true, ignoredFileSearch: true },
          },
        },
      },
    ],
  })) as never,
}));
vi.mock(import("../state/projects"), async (original) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const actual = await original();
  const listing = Atom.make(
    AsyncResult.success({ files: [{ path: ".env", byteLength: 12 }], truncated: true }),
  );
  return {
    ...actual,
    projectEnvironment: { ...actual.projectEnvironment, listIgnoredFiles: () => listing },
  };
});
vi.mock(import("../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: (() => () => undefined) as never,
}));
vi.mock(import("../hooks/useAddProjectTargets"), async (original) => ({
  ...(await original()),
  useAddProjectTargets: () => [
    {
      environmentId: EnvironmentId.make("environment-2"),
      label: "Remote machine",
      machine: "linux",
    },
  ],
}));
vi.mock(import("../hooks/useLogicalProjectEnvironments"), async (original) => ({
  ...(await original()),
  useLogicalProjectEnvironments: (() => []) as never,
}));
vi.mock(import("../state/use-atom-command"), () => ({
  useAtomCommand: (() => async () => ({ _tag: "Success" })) as never,
}));
import {
  AddProjectToMachineDialogHost,
  openAddProjectToMachine,
} from "./AddProjectToMachineDialog";

const environmentId = EnvironmentId.make("environment-1");
const projectRef = scopeProjectRef(environmentId, ProjectId.make("project-1"));
const nextProjectRef = scopeProjectRef(environmentId, ProjectId.make("project-2"));
const PROJECT = {
  environmentId,
  id: projectRef.projectId,
  title: "Repo",
  workspaceRoot: "/repo",
  repositoryIdentity: { locator: { remoteUrl: "https://example.com/repo.git" } },
};

describe("AddProjectToMachineDialog", () => {
  it("keeps the move waiting in the clone dialog until project setup finishes", async () => {
    project.setup(PROJECT);
    const ready = Promise.withResolvers<ProjectId>();
    clone.mockImplementationOnce(() => ready.promise);
    const onReady = vi.fn();
    const targetEnvironmentId = EnvironmentId.make("environment-2");
    await using screen = await render(<AddProjectToMachineDialogHost />);

    await act(() => openAddProjectToMachine({ projectRef, targetEnvironmentId, onReady }));
    await screen.getByRole("textbox", { name: /^Folder on/ }).fill("/checkout");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    expect(onReady).not.toHaveBeenCalled();
    const projectId = ProjectId.make("cloned-project");
    await act(() => ready.resolve(projectId));
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    expect(onReady).toHaveBeenCalledWith(scopeProjectRef(targetEnvironmentId, projectId));
  });

  it("never starts setup on a fallback machine when the selected one is missing", async () => {
    project.setup(PROJECT);
    clone.mockClear();
    await using screen = await render(<AddProjectToMachineDialogHost />);
    await act(() =>
      openAddProjectToMachine({
        projectRef,
        targetEnvironmentId: EnvironmentId.make("offline-machine"),
        auto: true,
      }),
    );
    await expect.element(screen.getByText(/selected machine is unavailable/)).toBeVisible();
    expect(clone).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
  });

  it("starts setup only once on the machine chosen from Run on", async () => {
    project.setup(PROJECT);
    clone.mockClear();
    const ready = Promise.withResolvers<ProjectId>();
    clone.mockReturnValueOnce(ready.promise);
    const targetEnvironmentId = EnvironmentId.make("environment-2");
    const onReady = vi.fn();
    await using screen = await render(<AddProjectToMachineDialogHost />);
    await act(() =>
      openAddProjectToMachine({ projectRef, targetEnvironmentId, auto: true, onReady }),
    );
    await vi.waitFor(() => expect(clone).toHaveBeenCalledTimes(1));
    expect(clone.mock.calls[0]?.[0].target.environmentId).toBe(targetEnvironmentId);
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    const id = ProjectId.make("auto-project");
    await act(() => ready.resolve(id));
    await vi.waitFor(() =>
      expect(onReady).toHaveBeenCalledWith(scopeProjectRef(targetEnvironmentId, id)),
    );
    expect(clone).toHaveBeenCalledTimes(1);
  });

  it("keeps the replacement open after a dismissed local folder copy finishes", async () => {
    project.setup({ ...PROJECT, repositoryIdentity: null });
    const reply = Promise.withResolvers<ProjectId>();
    copyFolder.mockReturnValueOnce(reply.promise);
    await using screen = await render(<AddProjectToMachineDialogHost />);
    await act(() => openAddProjectToMachine({ projectRef, targetEnvironmentId: null }));
    await screen.getByRole("textbox", { name: /^Folder on/ }).fill("/copied");
    await userEvent.keyboard("{Enter}");
    expect(copyFolder).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { environmentId, cwd: "/repo" },
        target: { environmentId: "environment-2", label: "Remote machine" },
      }),
    );
    await userEvent.keyboard("{Escape}");
    await act(() => {
      project.set({ ...PROJECT, id: nextProjectRef.projectId, title: "Next repo" });
      openAddProjectToMachine({ projectRef: nextProjectRef, targetEnvironmentId: null });
    });
    await act(async () => {
      reply.resolve(ProjectId.make("copied"));
      await reply.promise;
    });
    await expect.element(screen.getByText(/Clone Next repo/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(screen.getByRole("dialog", { name: "Add to another machine" }))
      .not.toBeInTheDocument();
  });
});
