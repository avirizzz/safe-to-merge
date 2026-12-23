import { refundSpec } from "../agents/refund-job.ts";
import { runFixJob } from "./fix-job.ts";
import type { FixJobDeps, JobState } from "./fix-job.ts";

export type RefundJobDeps = FixJobDeps;
export type { JobState };

// The first job: the refund bug, with a fixed thread so a restart resumes it.
export const runRefundJob = (deps: RefundJobDeps): Promise<JobState> => runFixJob(refundSpec(), { ...deps, threadId: deps.threadId ?? "refund-job" });
