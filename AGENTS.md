# Instructions for coding agents

Read `SPEC.md` for what to build and `CONTRIBUTING.md` for how to commit. Follow both.

- Work on one milestone at a time, on its own branch.
- Commit each small finished change with a short message, and push after every commit. Don't
  leave more than 30 minutes of work uncommitted.
- Run `npm run check` before each commit. If it fails, fix the cause.
- When a milestone is done, open a pull request, wait for its checks, merge it and tag it.
- Ask before: force pushing, deleting a branch that isn't merged, changing repository settings,
  or adding a dependency that isn't in the spec.
- Read only this repository and `../payzorray-target`. Never print or commit keys.
- During a shift, never change the folder the crew is running from.

## Never commit or push

These rules have no exceptions. If one gets in the way, stop and ask.

- Never commit `.env`, keys, tokens, passwords, or customer names, emails or phone numbers,
  including in tests, logs, screenshots, commit messages and pull requests.
- Never commit what the repo doesn't need: `node_modules`, `dist`, `state`, caches, temporary
  files, or anything over 5 MB.
- Stage files by name. Never use `git add .`, `git add -A` or `git add -f`.
- Read `git diff --staged` before every commit.
- Never skip or weaken the checks in `.githooks`, and never use `--no-verify`.
- If a key is ever pushed, stop at once and say so. Deleting it isn't enough; it must be revoked.

## Layout

    src/agents/     one file per agent
    src/drills/     fake services and the checks that decide pass or fail
    src/workflow/   Omega workflow, saved progress, event log
    src/report/     morning report
    src/dashboard/  read-only live page
    test/           mirrors src/
    runs/           logs and reports from finished shifts
    docs/           decisions and diagrams

Keep files under about 250 lines, give functions one job, and write comments only to say why.
Record any important choice in `docs/decisions.md`: what was chosen, why, and what was rejected.
