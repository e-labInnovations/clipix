# Clipix

Clipboard history and snippets for GNOME Shell, modelled on
[Clipy](https://github.com/Clipy/Clipy) for macOS.

Everything you copy lands in a history. A hotkey drops that history at the
mouse cursor, a number key picks an entry, and the entry is pasted straight
into the window you were working in.

## Features

- Clipboard history, deduplicated, most recent first
- Snippet folders for text you paste often
- Hotkey menu that opens **at the mouse cursor**, not in the panel
- `1`-`9`, `0`, `a`-`z` marks to pick an item without the mouse
- Paste on select, via a synthetic `Ctrl+V` that works on Wayland and X11
- Optional top-bar icon with the same menu
- History persisted to `~/.local/share/clipix/history.json`

## Default shortcuts

| Shortcut | Action |
| --- | --- |
| `Super+Shift+V` | Clipboard history at the cursor |
| `Super+Shift+B` | Snippets at the cursor |

Both are configurable in the preferences.

## Requirements

GNOME Shell 48 or 49, Wayland or X11.

## Install

```sh
make install
```

Then log out and back in (GNOME Shell cannot be restarted in place under
Wayland) and enable it:

```sh
gnome-extensions enable clipix@elabins.com
gnome-extensions prefs clipix@elabins.com
```

## Development

```sh
make check     # parse every module
make schemas   # compile the GSettings schema
make pack      # build a shell-extension.zip
```

Watch the shell's own log while testing:

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```

## Layout

| Path | Purpose |
| --- | --- |
| `extension.js` | Lifecycle, keybindings, panel indicator |
| `prefs.js` | Preferences window |
| `lib/store.js` | History and snippet persistence |
| `lib/monitor.js` | Clipboard selection watcher |
| `lib/menu.js` | Menu building and the cursor popup |
| `lib/paste.js` | Synthetic `Ctrl+V` |
| `lib/confirm.js` | Confirmation dialog |
