# CaSim acceptance record

The [automated suite](../tests/acceptance.test.mjs) uses synthetic course and student records, a controllable clock, separate HTTP services and separate SQLite databases. The assertions cover the eight implementation phases.

| Requirement | Check exercised | Result |
| --- | --- | --- |
| PR-01 | Administrator creates an account and a course from an empty hub | Passed |
| PR-02 | Assigned professor opens a Rapt session from a course | Passed |
| PR-03 | Two applications supply different stages and decisions from separate services | Passed |
| PR-04 | Rapt runs in demonstration, individual and team modes | Passed |
| PR-05 | Complete a Rapt demonstration with one class respondent | Passed |
| PR-06 | Two students submit different decisions and reconnect to their own outcomes | Passed |
| PR-07 | Team outcomes count one accepted response per group | Passed |
| PR-08 | Rapt and Signal Station supply different stages, prompts and actions | Passed |
| PR-09 | Shared Rapt evidence leads to distinct private follow-up paths | Passed |
| PR-10 | Signal Station returns a real zero. Rapt remains qualitative | Passed |
| PR-11 | Case-specific discussion questions reach the projector | Passed |
| PR-12 | Administrator registers and launches both independently listening apps | Passed |
| PR-13 | Signal Station connects through the case contract in all three modes | Passed |
| PR-14 | Demonstration advances through start, pause, resume and end | Passed |
| PR-15 | Professor progress distinguishes eligible people, teams and class responses | Passed |
| PR-16 | Dashboard uses case-supplied actions and blocks student access to them | Passed |
| PR-17 | Advice is recorded before and after Tanya’s report | Passed |
| PR-18 | All nine Rapt recommendation pairs resolve to the expected follow-up | Passed |
| PR-19 | Class debrief and private decision timeline preserve the two rounds | Passed |
| PR-20 | Separate professors receive the correct course assignments | Passed |
| PR-21 | Removing a membership preserves the account and its other course access | Passed |
| PR-22 | Case selection and removal affect the selected course. Registry access is checked separately | Passed |
| PR-23 | Course roles restrict team, session and report access | Passed |
| PR-24 | The seven-row CSV and matching Excel workbook reconcile without duplicate memberships | Passed |
| PR-25 | Existing accounts enrol directly and new accounts receive an invitation | Passed |
| PR-26 | Shared link and QR are generated from the same invitation. Verified registration and revocation are tested over HTTP | Passed locally |
| PR-27 | Temporary setup remains separate from reusable course teams | Passed |
| PR-28 | Team saves enforce unique allocation and preserve session membership | Passed |
| PR-29 | Random allocation preserves membership and balances team sizes | Passed |
| PR-30 | Self-selection checks capacity and respects session setup | Passed |
| PR-31 | Excel team assignments reject conflicts and reapply without duplication | Passed |
| PR-32 | The same six teams complete rounds under all four methods | Passed |
| PR-33 | Non-representatives cannot submit. A saved draft survives transfer of rights | Passed |
| PR-34 | A 3–2–1 split remains pending. Four approvals settle a six-person vote | Passed |
| PR-35 | Five votes remain pending and six agree. Edited proposals invalidate prior-version votes | Passed |
| PR-36 | Simultaneous confirmations produce one accepted decision ID and one effect | Passed |
| PR-37 | All four pacing options exercise each team submission rule | Passed |
| PR-38 | Manual pacing waits for the professor after all responses arrive | Passed |
| PR-39 | Automatic pacing advances after the second team finalises | Passed |
| PR-40 | Expiry records a missing answer and rejects late inputs. Pause preserves time remaining | Passed |
| PR-41 | Rapt’s first checkpoint blocks Tanya’s report. An independent final response releases its private follow-up | Passed |
| PR-42 | Progress counts accepted responses and joins consistently across reconnects | Passed |
| PR-43 | History retains round evidence, written reasoning and outcomes | Passed |
| PR-44 | Six-team distribution matches 3 pause, 2 continue and 1 withdraw. Two of five matched teams changed | Passed |
| PR-45 | Course reports retain session version, mode and sample size. Board and export access follow course role | Passed |
| PR-46 | Preview, explicit release and hide work in both named and anonymous formats | Passed |
| PR-47 | Excel and PDF use one snapshot and reconcile to the same 40% change rate | Passed |
| PR-48 | The hub build identifier remains identical after Signal Station registration and activation | Passed |
| PR-49 | Single-use launch, view scoping, sequential events and receipt replay work across service boundaries | Passed |
| PR-50 | Rapt 1.0.0 stays pinned after 1.1.0 activation. An outage recovers and reports survive service loss and hub restore | Passed |

## Pilot quality checks

| Check | Evidence |
| --- | --- |
| Q-01 | A loopback burst of 100 submissions met the two-second target. The suite prints the observed time of the 95th response on each run. |
| Q-02 | A duplicate event retrieves its original receipt. A deadline closes the round during a case outage and recovery opens the next round with its full duration. |
| Q-03 | Tests cover cross-course access, revoked launch access after roster removal, private facilitator notes, release preview and visibility. |
| Q-04 | The [recorded browser walkthrough](../output/playwright/casim-pilot.mp4) covers the administrator, professor, mobile student and projector views. The mobile view passed a 393-pixel width check. Physical classroom projection and real-device QR scanning remain pilot checks. |
| Q-05 | The hub restored an online SQLite backup and returned the same historical report with Rapt offline. Coordinated infrastructure restore is a pilot-host exercise. |
| Q-06 | Synthetic records were used. The suite verifies temporary snapshot expiry. Persistent student records and backup retention require the institution’s policy and rollout settings. |
| Q-07 | The registry checks each mode, rejects incompatible and duplicate manifests and preserves the original release during upgrades. |

## Sample reports

The fictional example uses six teams. Five answered both rounds and two changed their recommendation. The same result appears in each format.

| Visibility | Excel | PDF |
| --- | --- | --- |
| Named | [Named workbook](../output/xlsx/rapt-named.xlsx) | [Named PDF](../output/pdf/rapt-named.pdf) |
| Anonymous | [Anonymous workbook](../output/xlsx/rapt-anonymous.xlsx) | [Anonymous PDF](../output/pdf/rapt-anonymous.pdf) |

The local architecture uses SQLite, one hub process and polling for classroom updates. A live deployment, institution-managed email and retention, and Rapt publishing permission remain rollout work.
