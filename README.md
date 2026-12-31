# CaSim

CaSim lets professors run classroom case simulations from a shared course dashboard. **Rapt Flight Systems** is the first case. Students consider a competitive aerospace bid, revisit their advice after Tanya raises a concern and discuss hypothetical business, reputational and ethical consequences. **Signal Station** is a fictional scored exercise that verifies the independent case interface.

## Run locally

Install Node.js 24 or newer, then run these commands from the repository root.

```sh
npm ci
npm start -- --demo --signal
```

Open [CaSim](http://localhost:4100). The demo offers fictional Administrator, Professor and Student accounts. Use separate browser profiles when running roles concurrently. Rapt starts on port 4101. The optional Signal Station service starts on 4102 and can be registered from **Case applications**.

Use `npm start` for an empty hub. The first administrator email defaults to `admin@casim.local`. The launcher prints the location of the local configuration file with the generated password. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before first launch to choose your own account. Service databases and local verification messages go under `.data/local` or `.data/demo`.

In local mode, invitation verification codes appear in the configured mailbox directory. Use the latest message for the fictional address. Copy invitation links from the invitation dialog before closing it. A lost link can be revoked and replaced.

## Run a classroom exercise

1. Add a professor and course. Register Rapt’s approved endpoint, verify it and activate the release after testing. Assign the professor to the course.
2. In the professor account, open the course, select Rapt and create a session. A demonstration can start immediately. Individual work requires active students. Team work also requires one team assignment per active student.
3. Start the session. Keep the professor dashboard open and use **Projector** on the classroom display. In a demonstration, use **Open case** to enter the class response. For individual or team work, students open the simulation from their course.
4. Close initial advice before revealing Tanya’s report. Release the follow-ups and open discussion. Preview a comparison, choose its visibility and explicitly release it to the class.
5. In **Reports**, filter sessions, prepare a snapshot and download Excel or PDF.

## Verify and deploy

```sh
npm test
```

The acceptance suite starts the hub and separately listening case services with synthetic accounts and isolated databases. Set `CASIM_EVIDENCE_DIR` to regenerate the sample reports during the suite.

- [Acceptance record](docs/acceptance.md)
- [Recorded pilot walkthrough](output/playwright/casim-pilot.mp4)
- [Release and recovery runbook](docs/runbook.md)
- [Developer guide for adding a case](docs/add-a-case.md)
- [Case OpenAPI](docs/case-api.yml) and [hub OpenAPI](docs/hub-api.yml)
- [Approved plan](case-study-simulation-hub.yml)

The local build uses SQLite and a same-process timer and delivery worker. Before institutional rollout, configure email, data retention and hosting, and confirm permission to publish the Rapt adaptation or distribute the source PDF. The supplied PDF is outside public assets and container images.
