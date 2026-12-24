# escalation-bridge

Raises one desktop card when a bb thread waits on you, and clears it when the thread moves again.

A card goes up only when the waiting thread is e-staff in the [`org`](../../org/) roster, is a top-level thread, or is on a turn that you started. Questions from delegated employees stay with their manager.

## Requirements

[Omarchy](https://omarchy.org) with a shell plugin that accepts `show`, `complete` and `cancel` calls through `omarchy-shell`. That shell plugin is not in this repo. Set `BB_ESCALATION_IPC` to its id. Without it, the bridge only writes log warnings.

## Install

```sh
npm install
bb plugin install .
```
