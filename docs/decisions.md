# Decisions

## Run TypeScript directly with Node, check types with tsc

Chosen: Node 22.18+ strips types itself, so scripts and tests run as `.ts` with no build step.
`tsc --noEmit` does the type check, with `erasableSyntaxOnly`. Rejected: a build to `dist/`
(more moving parts) and `tsx` (an extra dependency).

## Test with `node:test`

Chosen: the built-in runner, no dependency. Rejected: vitest and jest (extra dependencies the
spec does not list).

## Lint with ESLint and typescript-eslint

The spec asks for lint but names no tool. Chosen: `eslint`, `@eslint/js`, `typescript-eslint`,
`typescript` and `@types/node` as dev dependencies only. Rejected: Biome (a different
stack from the one the spec names) and a separate formatter (`.editorconfig` covers basics).

## Run target calls in a child process

Chosen: each drill runs one target call in a child Node process with a preload that redirects the
Razorpay SDK to the fake server. This gives a hard 5 second kill and a clean module state per
condition, and leaves the target untouched. Rejected: loading the target in-process (module
cache and env leak between conditions, and a hung call would hang the Arsonist) and editing the
target to read a base URL (the target must stay as it is).

## Drill tests that need the target skip themselves when it is missing

Chosen: tests that run the real `payzorray-target` skip when `../payzorray-target` is absent, as
it is on GitHub Actions. The checks that decide pass or fail are tested on built results, so CI
still covers them. Rejected: committing a copy of the target or its `node_modules` (too big, and
the target must stay the one source of truth).

## The crew's code changes happen in a clone, not in the target folder

Chosen: the Medic clones `../payzorray-target` into `.worktrees/<job>` (ignored by git) and links its
`node_modules`. Commits and pushes there use `-c core.hooksPath` so the secret scan runs and no
Git config is written. Rejected: a Git worktree of the target (writes inside the target's `.git`)
and editing the target folder directly (the Arsonist reads it, and a failed job would leave it
dirty).

## The Medic opens the pull request, the Fire Marshal can close it

Chosen: the SonarQube gate runs only on a pull request, so the Medic pushes its branch and opens
it, and the Fire Marshal closes it with a comment when it rejects the fix. Rejected: opening it
after the checks (no gate to wait for, and rejected fixes would leave no trace on GitHub).

## The Fire Marshal judges the job's own findings

Chosen: after the fix, the checks that belong to the job must be clean under every condition, and
no other check may fail where it passed before. The 5 second limit finding (`hang`) is a separate
bug and stays for its own job. Rejected: requiring zero findings overall (it would block a correct
fix for an unrelated bug).

## The CI target is pinned

Chosen: CI checks out the target at the commit that still has the refund bug, because the
Arsonist test asserts that the bug is found. Once the fix is merged in the target, `main` no
longer has it. Rejected: following `main` (the test would fail after the first real fix).

## The harness is plain CommonJS

The target is CommonJS and the preload must patch `axios` inside the target's `node_modules`, so
the harness is a small `.cjs` file. Everything else is TypeScript.
