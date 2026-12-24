# agent-badge

An ID badge under every bb thread header: role, job title, manager, what the agent works on now, and how many requests wait for it.

It needs the [`org`](../../org/) command at `~/.local/bin/org`.

## What it does

- **Badge:** promote, demote, hire and archive from the thread header.
- **Agent tools:** `org_profile` lets an agent keep its badge current. `org_directory` lists every agent before one delegates.
- **One request at a time:** messages from other agents wait in the queue instead of interrupting a running turn. Managers and the human always get through.
- **Onboarding:** new threads are sent to the Chief Agent Officer thread for a job title.
- **Records:** a thread's history is exported to `~/.bb/org/archive/` when it is archived or deleted.
- **Models:** runs `org model sync` when roles change. This does nothing for roles while `"auto"` is false in `models.json`.

It also adds short instructions to every agent session: keep the badge true, keep a handoff note, and write messages that are easy to act on.

## Install

```sh
npm install
bb plugin install .
```

Overload alerts use an `omarchy-shell` card. Set `BB_ESCALATION_IPC` to your shell plugin's id. Without `omarchy-shell`, the alert is only logged.
