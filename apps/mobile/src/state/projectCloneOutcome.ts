import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

type CloneList = AsyncResult.AsyncResult<ReadonlyArray<ProjectCloneSnapshot>, unknown>;

/**
 * Builds a reader for the clone subscription that returns the finished clone, null once it is
 * gone or the subscription failed, and undefined while there is nothing to report yet. Every
 * value of a live subscription is marked `waiting`, so only a new list tells fresh from stale.
 */
export function projectCloneOutcome(projectId: ProjectId, cached: CloneList) {
  const stale = cached._tag === "Success" ? cached.value : null;
  let seen = false;
  return (result: CloneList): ProjectCloneSnapshot | null | undefined => {
    if (result._tag === "Failure") return result.waiting || result === cached ? undefined : null;
    if (result._tag !== "Success" || result.value === stale) return undefined;
    const clone = result.value.find((candidate) => candidate.projectId === projectId);
    if (clone === undefined) return seen ? null : undefined;
    seen = true;
    return clone.phase === "running" ? undefined : clone;
  };
}
