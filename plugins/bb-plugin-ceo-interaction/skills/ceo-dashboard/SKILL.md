---
name: ceo-dashboard
description: Inspect or manage the CEO agent dashboard and its team records when explicitly asked to track an AI agent, inspect the CEO roster, or maintain agent roles and expected outcomes.
---

# CEO dashboard

Open CEO in the BB sidebar for live thread inventory, attention, goals and My team.
Each agent is a non-archived BB thread, including hidden children. Background
provider agents appear as counts on the parent, not independent employees.

Plugin ID: `ceo-interaction`. Its schema-validated RPC methods are:

- `overview(null)`: all agent summaries, `fetchedAt`, `truncated`.
- `details({ threadId })`: durable goal, pending plan, latest assistant output.
- `saveAssignment({ threadId, name, role, expectation, priority, reviewDate, notes })`:
  upsert a team record. Priority: `high`, `normal`, `low`. Review date:
  `YYYY-MM-DD` or empty string. All text fields are required; empty is allowed.
- `removeAssignment({ threadId })`: remove only the team record.

Call through `sdk.plugins.callRpc` with this plugin ID. Saving a record does not
send instructions. Do not infer a durable goal or progress percentage from
idle/running state. Use the agent thread to give instructions or answer input
requests. Team records survive reload and are retained for archived threads.
