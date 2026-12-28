import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it } from "vite-plus/test";

import { projectCloneOutcome } from "./projectCloneOutcome";

const projectId = ProjectId.make("demo");
const clone = (phase: ProjectCloneSnapshot["phase"]) =>
  ({ projectId, phase }) as ProjectCloneSnapshot;
// How a subscription that is still open reports its values.
const live = (...clones: ReadonlyArray<ProjectCloneSnapshot>) =>
  AsyncResult.success(clones, { waiting: true });

it("finishes on a value from an open subscription", () => {
  const cached = AsyncResult.initial(true);
  expect(projectCloneOutcome(projectId, cached, cached)).toBeUndefined();
  expect(projectCloneOutcome(projectId, cached, live(clone("running")))).toBeUndefined();
  expect(projectCloneOutcome(projectId, cached, live(clone("done")))).toMatchObject({
    phase: "done",
  });
});

it("ignores the list cached before the clone started", () => {
  const cached = live(clone("failed"));
  const refreshing = AsyncResult.waitingFrom(Option.some(cached));
  expect(projectCloneOutcome(projectId, cached, refreshing)).toBeUndefined();
});

it("ends when a fresh list no longer has the clone", () => {
  expect(projectCloneOutcome(projectId, AsyncResult.initial(true), live())).toBeNull();
  expect(projectCloneOutcome(projectId, live(), live())).toBeNull();
});

it("reports a list that can no longer be read", () => {
  const failed = AsyncResult.failure<ReadonlyArray<ProjectCloneSnapshot>, string>(
    Cause.fail("denied"),
  );
  expect(projectCloneOutcome(projectId, live(), failed)).toBe(failed);
  expect(projectCloneOutcome(projectId, failed, failed)).toBeUndefined();
});
