# Safe to Merge

Your tests say the update is fine. Our night crew checks whether that's true.

Started 23 December 2026 for the WeMakeDevs Night Shift hackathon.
**Status:** set up, nothing built yet. The plan is in [SPEC.md](SPEC.md).

The crew practises on [payzorray-target](https://github.com/avirizzz/payzorray-target),
a copy of an app built before the hackathon. It contains real bugs, plus 22 planted on
purpose to test the crew. It never uses real payment keys.

How it was built, session by session: [docs/build-log.md](docs/build-log.md).

## Tools used

- **Tirion:** main build tool, and writes every fix during a shift
- **Omega:** runs the agents
- **SonarQube Cloud:** quality gate
- **Claude:** research, planning, repository setup, and planting and checking the test bugs
