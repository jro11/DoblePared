# Taking over as orchestrator

For the agent that continues the orchestration, whatever its model. [orchestration.md](orchestration.md) says **what** the orchestrator does: roles, models, prompts and checklist. This file says **how it has been done so far** and where the work is. Written on 2026-12-22, at the end of the first day.

Update *Where we are* at the end of each day and at each gate.

## Where we are

- **Phase 0:** finished. Gate 0 approved by the owner on 2026-12-22.
- **Phase 1:** every task is merged since 2026-12-28. **Gate 1 is open:** the owner is doing it. Start nothing of phase 2 before they approve it.
- **Name:** the product is Doble Pared since 2026-12-23 (PR 23). The first migration changed with it, so a local database from before must be created again.
- Nothing is deployed: there will be one server, only for the demo.
- **Known, found while preparing Gate 1:** the fake provider keeps its orders in memory. After a restart of the backend an open payment cannot be finished, and the refund of a booking paid before the restart stays `PENDING`. It affects local use and the demo. A small task to rebuild the orders from the payment table is proposed to the owner and not decided.
- The owner saw the screens of T-102, T-105 and T-107 on 2026-12-23. They approved the two columns of T-107 on 2026-12-26 and the look of T-111 on 2026-12-28.
- To suggest to the owner at gate 1: make `E2E` a required check of `develop`. Today it runs but does not block.

## The owner

- Speaks Spanish: talk to them in neutral, professional Spanish. Everything in the repository stays in English.
- Wants short answers, plain words and at most one question at a time. Say what happened and what they have to do, not every step.
- Does the merges, approves the gates and judges the look personally. A clickable mockup works better than screenshots or a description.
- Uses Windows 10, PowerShell 5.1 (`&&` does not work there) and Firefox. Give commands ready to paste.
- When they ask for a cause, find it and prove it before proposing the correction. If you were wrong, say so.
- Commits carry no attribution to an AI, not even `Co-Authored-By`.
- Has files of their own in the main checkout that are not committed (`frontend/angular.json`, `.agents/`, `.atl/`, `.claude/`, `skills-lock.json`). Do not touch or commit them.

## One task from beginning to end

1. **Before:** its dependencies are merged into `develop`. Read the task and its spec, and correct the document first if something is missing or contradictory. Check that **Owns** does not overlap with a task that is running.
2. **Start** the worker with the prompt of `orchestration.md`, its task id and what this task needs to know from earlier ones. A new worktree from `origin/develop`:

   ```bash
   orca orchestration worker-start --environment local --spec-file <file> --task-title "T-105" \
     --worktree new-child --name T-105 --base-branch origin/develop \
     --agent antigravity --model gemini-4-neon --effort high --setup skip --json
   ```

   Create or resume a Run first (`run-current`, `run-use`, `run-create`). A new orchestrator can take the old Run with `run-use`, and `send` to its finished workers continues them in the same conversation. `run-list` shows the Runs.
3. **Wait without polling.** Finish your turn: Orca wakes you when a worker reports or asks. Answer questions with `reply --id <message>`. Do not send thanks or acknowledgements.
4. **Review** (next section). The report of a worker is a claim, not proof.
5. **Correct:** write to the same worker with `send --to dispatch:<id> --body-file <file>`. Say what fails, the cause if you know it, how to reproduce it, what must not change and when it is done. Two failed rounds: stop and tell the owner.
6. **Merge:** ask the owner only when you would merge it yourself: CI green, your own checks done, and it works together with the other open pull requests. Say what you could not check.
7. **After the merge:** release the worker (`worker-release`), update the board, tell the running workers to rebase if it affects them, and start what was waiting.

Decisions of the owner go into the documents **before** the worker gets them, in a pull request of `docs/…`. Then the worker, the reviewer and the next agent read the same thing.

## How to review

Use a separate, detached worktree. Never the worker's and never the owner's checkout.

- **Read the diff**, tests included. Compare it with the spec, also in what it leaves out.
- **Break it on purpose.** Change the rules that matter (a lock, a limit, a comparison, a refund) and see that a test fails for each. Several mutations fit in one run if they belong to different tests. A mutation that nobody notices is either a missing test or redundant code: find out which.
- **Join the open pull requests** in a scratch worktree and run the whole suite. The CI of each one alone does not show that two of them clash. It happened twice.
- **Repeat** the concurrency and payment tests several times. A test that fails sometimes is a defect.
- **Migrations:** `docs/contracts/schema.sql` and all the migrations must give the same database. Load both in a disposable PostgreSQL 18 and compare columns, constraints and indexes.
- **Screens:** open them in a real browser at 320, 390 and 1280 px, with text at 200 %, with the keyboard, in both languages, with reduced motion and in the four states, and run axe. Compare them with `docs/design/`.
- **Animations:** look at every frame, not at the final state, and with slow images. A blink got through because only the end was checked, in Chromium. The owner saw it in Firefox at once.
- **Check your own check:** it has to fail on the broken version. Otherwise it proves nothing.
- **Critical tasks** (T-201 and T-203 are left) also get a reviewer with another model and a fresh context. Judge its findings; it can be wrong too.

## Practical notes

- Backend from Git Bash: set `JAVA_HOME` to the JDK 25 first, then `./mvnw verify` (about 1 min 40 s, 642 tests, needs Docker).
- To show the screens: `FRONTEND_PORT=4311 MOCK_API_PORT=4312 npm run start:mock` in `frontend/`, then `http://localhost:4311/dev/ui` and `/clubes`. Use `localhost`, not `127.0.0.1`.
- Do not read `.env` or `.env.example` if the permissions of the owner deny it. Ask instead.
- Nobody pushes to `develop` or `main`, and nobody force-pushes a shared branch. A worker may use `--force-with-lease` on its own branch after a rebase.
- Never expect Orca, the containers or a preview server to be running after a night. Check, and stop what you started when you finish.
- The worktrees of the merged tasks are still in the workspace folder of Orca. They have nothing pending and can be removed when the owner agrees.
