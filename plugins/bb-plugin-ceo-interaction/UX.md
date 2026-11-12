# CEO dashboard: UX rationale

The primary job is to decide where to intervene, then check whether agents are producing the intended outcomes. This is a design hypothesis based on the user's AI-agent management request, not a usability-study finding.

## Before

Four large metric cards and a generic heading pushed useful work below the fold. The default inventory mixed running work, idle conversations and old hidden workers. Goal presence was shown without the objective in the list. Token details and a long team form competed with the agent brief. Counts stayed global when project filters changed.

## Intended scan

1. **Needs you:** input requests, errors, blocked or limited goals, and team reviews due today or earlier. State the reason and offer the brief. A due review is a management follow-up, not an agent failure.
2. **Working now:** running or preparing agents that are not already above. Show intended outcome, latest update and status together.
3. **Recent updates:** up to five visible inactive agents, ordered by the thread's update time. Idle is not treated as completed. Hidden idle workers remain in All agents.

Compact activity links replace large KPI cards. Overview, Goals, My team and All agents give each view a distinct job. Search, project selection and activity counts share the same scope.

## Principles and implementation

| Principle | Layout decision | Reason |
| --- | --- | --- |
| Information hierarchy | Intervention queue before running work and inactive inventory | Make the next management decision visible on entry. |
| Recognition over recall | Agent identity, role/project, expected outcome, latest update and status in one row | Avoid requiring the user to remember what a thread was meant to deliver. |
| Status visibility | Specific blocker labels, refresh feedback, unavailable/error states | Distinguish work, input requests, resource limits and stale data. |
| Progressive disclosure | Brief on selection; plans, token usage and team editing expandable | Keep monitoring light while preserving access to detail. |
| Consistency and proximity | Repeated row structure and adjacent status/action | Support scanning and comparison. |
| User control | Preserve overview scroll; selected-row state; Escape/close and focus return | Support repeated review without losing context. |
| Responsive layout | Container-based breakpoints, side brief on wide panes, full-width brief on narrow panes | Respond to BB split panes as well as phone viewport width. |

The narrow brief hides the background workspace from focus and accessibility until closed. Status uses text as well as color. Preview cleanup removes common Markdown syntax and inline directives without executing or rendering agent HTML. No outcome is inferred from idle state, and no progress percentage is fabricated.

## Limits and validation

The dashboard covers BB threads, not persistent worker identities across different threads. It does not infer hidden blockers from free-text responses. Review dates are local-calendar reminders. Recent-update ordering uses BB thread update timestamps, not guaranteed assistant-message timestamps. Metrics describe the filtered snapshot.

Automated checks cover attention/hidden-worker grouping, due reviews, scoped counts, search/goals, brief navigation, team editing and Escape. Live checks cover layout and interaction at desktop and phone widths. This is heuristic evaluation and functional verification; comparative user testing has not been conducted.

Sources: [NN/g usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [heuristics in complex applications](https://www.nngroup.com/articles/usability-heuristics-complex-applications/), [status visibility](https://www.nngroup.com/articles/visibility-system-status/).
