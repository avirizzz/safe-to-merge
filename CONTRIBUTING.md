# How we work

## Branches

- `main` always works: tests pass and the SonarQube quality gate is green.
- Work happens on one short branch per milestone or fix, then a pull request:
  `feat/arsonist`, `feat/resume`, `fix/log-format`, `docs/readme`.
- Never commit straight to `main` once milestone 1 is merged.

## Commits

One commit is one small, finished change that passes `npm run check`. Aim for one every
15 to 30 minutes of work, and push after each.

Messages are short and plain, in the form `type: what it does`:

    feat: add fake payment server
    feat: detect refused refunds
    fix: stop drills after 5 seconds
    test: cover lost replies
    docs: explain how to run a shift
    chore: add lint and format

- Types: `feat`, `fix`, `test`, `docs`, `refactor`, `chore`, `ci`.
- Lower case, no full stop, under 60 characters. Add a body only when the reason isn't obvious.
- Don't mix unrelated changes, and don't commit broken or commented-out code.
- Don't pad the history with empty or trivial commits, and don't change dates.
- Don't rewrite history that has been pushed.

## Before every commit

Once per clone, turn on the checks that block secrets, for both repos:

    git config core.hooksPath "$PWD/.githooks"
    git -C ../payzorray-target config core.hooksPath "$PWD/.githooks"

1. `npm run check` (types, lint, tests).
2. `git status` and `git diff --staged`: only the files you meant, and no keys.

`.env`, `node_modules`, `dist` and `state` are never committed. Finished run logs in `runs/`
are, because they are the evidence.

## Showing how it was built

- End the body of every commit with the line `Built-with: Tirion`. Commits that are already
  pushed are not rewritten; list them in the build log instead.
- Keep `docs/build-log.md` up to date: for each Tirion session record the session ID, date and
  time, model, what was asked, what was built, the commits, and any bug or SonarQube issue found
  and how it was fixed. No keys or personal data.

## Pull requests

1. Push the branch and open a pull request with `gh pr create`. Fill in the template.
2. Wait for CI and the SonarQube gate. Fix what they find with a new commit.
3. Merge with `gh pr merge --merge --delete-branch`, then pull `main`.

If a check fails, it is never skipped or weakened to get a merge.

## Milestones

Tag `main` when a milestone is merged: `v0.1.0` for milestone 1, `v0.2.0` for milestone 2,
and so on. Before the 6-hour shift, tag the exact code it runs as `shift-1`.
`v1.0.0` is the submitted version.

## Commits made by the crew

In `payzorray-target`, each job gets its own branch, such as `fix/refused-refund`, and its own
pull request. The first commit adds the failing test, the second fixes the code:

    test: show refused refund reported as success
    fix: report refused refunds

The pull request links the evidence: what happened before, what happens now, and the gate result.
