# org

An org chart for [bb](https://github.com/get-bb/bb) threads. Each thread is an agent with a role, a manager, a job title and a model. Employee, manager and director come from the thread tree. You grant e-staff by hand.

| File | What it is |
|---|---|
| `org` | The command. One Python file, standard library only |
| `STANDARDS.template.md` | A handbook that tells every agent how the org works |
| `models.example.json` | Which model each role runs on |
| `config.example.json` | The CAO thread and the hiring freeze |

The [`agent-badge`](../plugins/agent-badge/) plugin shows all of this in bb and runs the parts that need events. [`escalation-bridge`](../plugins/escalation-bridge/) is optional.

## Install

```sh
install -Dm755 org/org ~/.local/bin/org
mkdir -p ~/.bb/org
cp -n org/models.example.json ~/.bb/org/models.json   # edit the model names; "auto": true applies them
cp -n org/config.example.json ~/.bb/org/config.json   # set caoThreadId to the thread that runs HR
cp -n org/STANDARDS.template.md ~/.bb/AGENTS.md       # -n keeps a handbook you already have
bb plugin install ./plugins/agent-badge
org list
```

`agent-badge` looks for the command at `~/.local/bin/org`.

## Common commands

```sh
org whoami                                   # this thread's role
org list                                     # every thread, role and manager
org hire <manager> "<task>" --why "<reason>" # refuses without a reason
org promote <thread> --why "<justification>" # grant e-staff
org model show                               # the model each role runs on
org handoff <thread> --provider <harness> --model <model>
org snapshot                                 # save a dossier of every agent
org review --notify                          # daily check, sent to the CAO
```

For a daily review, schedule `org snapshot --quiet; org review --notify` as a bb script automation.

## Your data stays local

`org` writes the roster, profiles, personnel notes, transcripts and snapshots to `~/.bb/org/`. Those files hold real conversation content. Do not commit them.

`org audit` and `org review` can also read an optional trace database for agents outside bb. Set `ORG_TRACES_DB` to use one. Without it, those rows are skipped.
