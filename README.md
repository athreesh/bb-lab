# bb-lab

Plugins for [bb](https://github.com/get-bb/bb), the agent IDE that builds itself.

## Plugins

| Plugin | What you get | Surface |
| --- | --- | --- |
| [`council`](plugins/council/) | Several agents on different providers argue one question under a turn budget; a chief seat synthesizes the debate into a recorded verdict. | Nav panel, `/council` slash command, `bb council` CLI |
| [`usage-hud`](plugins/bb-plugin-usage-hud/) | Live inference metrics — context %, per-turn token breakdown, tok/s, TTFT, cost — as a fixed HUD in the bb window. | App overlay, `bb usage-hud` CLI |
| [`ceo-interaction`](plugins/bb-plugin-ceo-interaction/) | Monitor AI agents, review goals and blockers, and manage roles and expected outcomes with an intervention-first overview. | CEO sidebar dashboard, collaboration skills |
| [`review-desk`](plugins/review-desk/) | Review GitHub PRs with diffs, inline threads, an analyst, automated review rounds, and adoption/UX/documentation guidance. | Review Desk panel, `bb review-desk` CLI |

Each plugin directory has its own README with full details. The collection manifest also supports Git installs, for example `bb plugin install git:https://github.com/athreesh/bb-lab.git@main --plugin review-desk` (or `--plugin ceo-interaction`).

## Install

```sh
git clone https://github.com/athreesh/bb-lab.git
cd bb-lab
bb plugin install ./plugins/council
bb plugin install ./plugins/review-desk
bb plugin install ./plugins/bb-plugin-ceo-interaction
```

## Develop

From a plugin directory:

```sh
npm install
bb plugin install .
bb plugin reload <plugin-name>   # reload after changes
bb plugin dev                    # rebuild + reload on save
```

## License

MIT
