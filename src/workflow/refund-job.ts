import { refundSpec } from "../agents/refund-job.ts";
import { runFixJob } from "./fix-job.ts";
import type { FixJobDeps, JobState } from "./fix-job.ts";

export type RefundJobDeps = FixJobDeps;
export type { JobState };

// Fixed thread, so a restart resumes the job.
export const runRefundJob = (deps: RefundJobDeps): Promise<JobState> => runFixJob(refundSpec(), { ...deps, threadId: deps.threadId ?? "refund-job" });
