import { useAtomValue } from "@effect/atom-react";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { whenLaunchQuietOnScreen } from "../lib/launchSettled";
import { appAtomRegistry } from "./atom-registry";
import { projectCloneOutcome } from "./projectCloneOutcome";
import { serverEnvironment } from "./server";
import { sourceControlEnvironment } from "./sourceControl";
import { vcsEnvironment } from "./vcs";

/** pending means the clone stream has not loaded; treating it as absent would briefly enable Start. */
export type ProjectCloneState = ProjectCloneSnapshot | "pending" | null;

const EMPTY_CLONES: ReadonlyArray<ProjectCloneSnapshot> = [];
const EMPTY_CLONE_ATOM = Atom.make<ProjectCloneState>(null).pipe(
  Atom.withLabel("mobile-project-clone:empty"),
);

const environmentProjectClonesAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyArray<ProjectCloneSnapshot> | "pending" => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (!config) return EMPTY_CLONES;
    const result = get(sourceControlEnvironment.projectClones({ environmentId, input: {} }));
    // On subscription failure, let server dispatch guards decide rather than blocking Start until reconnect.
    if (result._tag === "Failure") return EMPTY_CLONES;
    return AsyncResult.getOrElse(result, () => "pending" as const);
  }).pipe(Atom.withLabel(`mobile-project-clones:${environmentId}`)),
);

const launchQuietAtom = Atom.make(Effect.promise(whenLaunchQuietOnScreen)).pipe(Atom.keepAlive);

/** For project icons, which Home shows. A launch does not ask every machine for its clones first. */
export const environmentProjectCloneListAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyArray<ProjectCloneSnapshot> => {
    if (!AsyncResult.isSuccess(get(launchQuietAtom))) return EMPTY_CLONES;
    const clones = get(environmentProjectClonesAtom(environmentId));
    return clones === "pending" ? EMPTY_CLONES : clones;
  }).pipe(Atom.withLabel(`mobile-project-clone-list:${environmentId}`)),
);

const projectCloneAtom = Atom.family((key: string) => {
  const ref = parseScopedProjectKey(key);
  return Atom.make((get): ProjectCloneState => {
    if (ref === null) return null;
    const clones = get(environmentProjectClonesAtom(ref.environmentId));
    if (clones === "pending") return "pending";
    return clones.find((clone) => clone.projectId === ref.projectId) ?? null;
  }).pipe(Atom.withLabel(`mobile-project-clone:${key}`));
});

export function useProjectClone(ref: ScopedProjectRef | null): ProjectCloneState {
  return useAtomValue(ref === null ? EMPTY_CLONE_ATOM : projectCloneAtom(scopedProjectKey(ref)));
}

/** Resolves once a clone this device started has ended, with git's error when it failed. Rejects on abort. */
export async function waitForStartedClone(
  environmentId: EnvironmentId,
  { projectId, cwd }: { readonly projectId: ProjectId; readonly cwd: string },
  signal?: AbortSignal,
): Promise<{ readonly done: boolean; readonly error: string | null }> {
  const atom = sourceControlEnvironment.projectClones({ environmentId, input: {} });
  const clone = await new Promise<Exclude<ReturnType<typeof projectCloneOutcome>, undefined>>(
    (resolve, reject) => {
      let unsubscribe: (() => void) | undefined;
      let settled = false;
      // The start reply follows server registration, but the cached stream value can predate it.
      const cached = appAtomRegistry.get(atom);
      appAtomRegistry.refresh(atom);
      const check = (result: typeof cached) => {
        if (settled) return;
        const ended = projectCloneOutcome(projectId, cached, result);
        if (ended === undefined) return;
        settled = true;
        unsubscribe?.();
        resolve(ended);
      };
      signal?.addEventListener("abort", () => {
        settled = true;
        unsubscribe?.();
        reject(new Error("The wait for the clone was aborted."));
      });
      unsubscribe = appAtomRegistry.subscribe(atom, check);
      if (settled) unsubscribe();
      else check(appAtomRegistry.get(atom));
    },
  );
  if (clone !== null && "_tag" in clone) return { done: false, error: null };
  if (clone !== null) return { done: clone.phase === "done", error: clone.error };
  // It ended while this device was away. Git writes the branches once everything has arrived.
  // `listRefs` is a live list that never settles, so ask once.
  const branches = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.readRefs,
    { environmentId, input: { cwd, limit: 1 } },
    { label: "Check cloned project", reportFailure: false, signal },
  );
  const done =
    branches._tag === "Success" &&
    branches.value.isRepo &&
    branches.value.isAtRepositoryRoot === true &&
    branches.value.totalCount > 0;
  return { done, error: null };
}
