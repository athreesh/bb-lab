# CEO

A BB dashboard for managing your AI agent organization. Open **CEO** from the sidebar.

- **Overview:** Needs you, Working now, and recent updates, with compact filter-scoped activity counts. Due team reviews appear alongside input requests and blockers.
- **All agents:** live state across all projects, including hidden and child threads, latest updates, project and provider, search, and project filters.
- **Goals:** actual durable agent goals, their status, and the expected outcomes you record.
- **My team:** agents you choose to track, with names, roles, priorities, review dates, expected outcomes, and manager notes.
- **Agent brief:** current goal and token usage, work plan, latest assistant update, and links to the agent and its parent.

Team records persist in BB's plugin storage. They are management notes: saving them does not send instructions or create work. Use **Open agent thread** to give instructions or answer a question. Removing a team record does not stop or delete the agent. Archived and deleted threads are excluded from the dashboard; their stored records are retained and reappear if the thread is unarchived.

A dashboard agent is a BB thread, not a process or human employee. Provider-managed background agents appear as a count on their parent. Threads outside this BB installation are not included.

State refreshes after lifecycle/output events (coalesced), on window focus, and every 15 seconds while visible. Goals come from the current SDK's `timeline.extensionStates.goal`. Goal summaries and update previews are cached and invalidated on thread events. Failed goal reads are shown as unavailable; a failed inventory refresh retains the last snapshot. Inventory pages through up to 10,000 non-archived threads and displays a notice if capped. Activity counts and lists share the current search and project filters. The full snapshot remains available under All agents.

The existing `ceo-interaction` collaboration skill remains available. `skills/ceo-dashboard/SKILL.md` documents the dashboard's RPC surface.

## Development

```sh
npm install --include=dev --ignore-scripts
npm test
npm run typecheck
bb plugin build .
bb plugin install . --yes
```

Tests cover goal extraction and failure states, hidden inventory and pagination, cache invalidation, persistence across reload, validation, dashboard filtering, brief navigation, and saving a team record. The test harness imports SQLite but these tests do not open a native database.

[UX rationale](UX.md) explains the management-first hierarchy, progressive disclosure, scope, and validation boundaries.
