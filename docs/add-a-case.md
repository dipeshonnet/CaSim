# Add a case application

The integration boundary is the [case API](case-api.yml). Signal Station is a [fictional example](../cases/signal/scenario.mjs) with its own classroom theme, decision and scoring. The [case runtime](../case-runtime/server.mjs) implements the protocol for Node.js services. A case can use another stack through the same API.

1. Choose a permanent case ID, semantic release version, subject and short description. Set `learningObjective` to the primary skill practiced and reuse an existing objective label when cases teach that skill. The navigator uses the subject for releases without an objective. Use **Check** in the release registry to pick up an objective added to an existing release. Assign a distinct service identity and key.
2. Define the first stage, its evidence and the decision fields. Label source evidence, reported claims and hypothetical material. The hub snapshots prompt occurrences and owns decisions, timers, submission rules and membership.
3. Define each teaching action’s label, preview and destination stage. Indicate whether automatic pacing or a deadline can trigger it. An independent pacing action can release a respondent’s private follow-up while the remainder of the class is still working. Use an explicit professor action at shared checkpoints and final discussion.
4. Validate a complete response without side effects. Evaluate accepted decision events once. Supply a reportable outcome, with a score of zero for an earned zero and a null score for unscored work. Supply a before-and-after comparison definition when two stages use compatible choice keys.
5. Keep the private facilitator guide behind the authenticated controls endpoint. Public assets and classroom responses should carry only the content permitted for their view.

The hub sends its release-specific bearer credential and X-Case-Identity on case API calls. The versioned path ends in /api/v1. The corresponding /launch endpoint responds to a readiness GET and accepts a form POST with a short-lived code. Exchange the code using the hub’s launches/exchange endpoint. Keep the returned opaque grant server-side. Pass it as X-Launch-Grant when calling the hub’s case-context endpoint. The hub rechecks current course access and projection or participant scope.

The hub sends increasing event sequences per session. Persist the effect and receipt together. A repeat request returns the saved receipt. Reject a sequence gap or a changed payload under a previously used event ID. A decision receipt contains the decision ID and outcome. A stage-release receipt contains the next stage descriptor. The hub waits for that receipt before starting the next timer.

For `session.reopened`, the payload contains `fromStage`, the target `stage` and its original `promptId`. Verify the current stage, return the run to the target prompt stage in Live status and include that stage descriptor in the receipt. Preserve accepted decisions and prior receipts. The hub clears missing markers and resumes input after it receives the receipt.

```json
{
  "id": "event-25",
  "sessionId": "session-11",
  "sequence": 25,
  "type": "decision.accepted",
  "payload": {
    "stage": "dispatch",
    "promptId": "prompt-03",
    "decisionId": "decision-22",
    "respondentId": "team-04",
    "response": {
      "choice": "hold_fleet",
      "label": "Hold the fleet at the depot",
      "explanation": "Keep the vehicles together until the road is inspected."
    }
  }
}
```

For this response, Signal Station returns score 0 and the on-time loads metric valued at 0. A missed response appears in the prompt closure’s missing array and produces no outcome.

Verify the first descriptor for all three participation modes using test mode, then use synthetic participants to verify launch, reconnect, pause, retry, missing votes and a real zero if scoring is enabled. Check compatibility against the [acceptance suite](../tests/acceptance.test.mjs). Add the endpoint to the deployment allowlist and register it from the hub dashboard.
