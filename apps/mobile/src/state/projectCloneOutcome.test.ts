import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectCloneSnapshot } from "@t3tools/contracts/projectClone";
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
  const outcome = projectCloneOutcome(projectId, AsyncResult.initial());
  expect(outcome(live())).toBeUndefined();
  expect(outcome(live(clone("running")))).toBeUndefined();
  expect(outcome(live(clone("done")))?.phase).toBe("done");
});

it("ignores the list cached before the clone started", () => {
  const cached = live(clone("failed"));
  const outcome = projectCloneOutcome(projectId, cached);
  expect(outcome(cached)).toBeUndefined();
  expect(outcome(AsyncResult.waitingFrom(Option.some(cached)))).toBeUndefined();
  expect(outcome(live(clone("failed")))?.phase).toBe("failed");
});

it("reports a clone that was removed", () => {
  const outcome = projectCloneOutcome(projectId, AsyncResult.initial());
  outcome(live(clone("running")));
  expect(outcome(live())).toBeNull();
});
