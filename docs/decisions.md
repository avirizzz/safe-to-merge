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

## The harness is plain CommonJS

The target is CommonJS and the preload must patch `axios` inside the target's `node_modules`, so
the harness is a small `.cjs` file. Everything else is TypeScript.
