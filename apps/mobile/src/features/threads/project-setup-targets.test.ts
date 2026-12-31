import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { projectSetupTargets } from "./project-setup-targets";

const main = EnvironmentId.make("main");
const desk = EnvironmentId.make("desk");
const laptop = EnvironmentId.make("laptop");
const machine = (environmentId: EnvironmentId, overrides = {}) => ({
  environmentId,
  label: environmentId,
  isPinned: false,
  canClone: true,
  copiesFolders: true,
  ...overrides,
});
const gitProject = {
  environmentId: main,
  repositoryIdentity: {
    canonicalKey: "github.com/me/app",
    locator: { source: "git-remote", remoteName: "origin", remoteUrl: "https://github.com/me/app" },
  },
} as const;
const localProject = { environmentId: main, repositoryIdentity: null };
const link = (environmentId: EnvironmentId, overrides = {}) =>
  ({ environmentId, status: "reachable", access: "full-access", ...overrides }) as const;

it("offers a git project to machines that lack it and may clone, pinned first", () => {
  const targets = projectSetupTargets({
    project: gitProject,
    hosts: [{ environmentId: main }],
    machines: [machine(main), machine(desk), machine(laptop, { isPinned: true })],
    copyHostId: null,
    links: [],
  });
  expect(targets.map(({ environmentId }) => environmentId)).toEqual([laptop, desk]);
  expect(targets.every(({ copyHostId }) => copyHostId === null)).toBe(true);

  expect(
    projectSetupTargets({
      project: gitProject,
      hosts: [{ environmentId: main }, { environmentId: desk }],
      machines: [machine(main), machine(desk), machine(laptop, { canClone: false })],
      copyHostId: null,
      links: [],
    }),
  ).toEqual([]);
});

it("offers a project without a remote only where the linking machine can copy its folder", () => {
  const input = {
    project: localProject,
    hosts: [{ environmentId: main }],
    machines: [machine(main), machine(desk), machine(laptop)],
    copyHostId: main,
    links: [link(desk), link(laptop, { access: "read-only" })],
  };
  expect(projectSetupTargets(input)).toMatchObject([{ environmentId: desk, copyHostId: main }]);
  expect(projectSetupTargets({ ...input, copyHostId: null })).toEqual([]);
  // Back from a linked machine to the one that links it.
  expect(
    projectSetupTargets({ ...input, project: { ...localProject, environmentId: desk }, hosts: [] }),
  ).toMatchObject([{ environmentId: main, copyHostId: main }]);
});
