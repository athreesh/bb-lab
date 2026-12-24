# bin

Launch scripts for bb on Omarchy (Hyprland).

- `bb`: forwards to the newest bb CLI in the npx cache. It never opens a window.
- `bb-ide`: starts the bb server if needed, then focuses the existing bb window or opens one. The bb-app version is pinned in the script.

```sh
install -m755 bin/bb bin/bb-ide ~/.local/bin/
```
