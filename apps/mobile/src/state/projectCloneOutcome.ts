import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

type CloneList = AsyncResult.AsyncResult<ReadonlyArray<ProjectCloneSnapshot>, unknown>;

/**
 * Undefined while the clone runs or nothing new arrived, the clone once it ended, null once a list
 * no longer has it: the server drops finished clones after 30 seconds, so null can mean success.
 * An open subscription is always `waiting`; only a list other than `cached` is fresh.
 */
export function projectCloneOutcome(projectId: ProjectId, cached: CloneList, result: CloneList) {
  if (result._tag === "Failure") return result.waiting || result === cached ? undefined : result;
  if (result._tag !== "Success") return undefined;
  if (cached._tag === "Success" && result.value === cached.value) return undefined;
  const clone = result.value.find((candidate) => candidate.projectId === projectId) ?? null;
  return clone?.phase === "running" ? undefined : clone;
}
