# Clipix

Clipboard history and snippets for GNOME Shell, modelled on
[Clipy](https://github.com/Clipy/Clipy) for macOS.

Everything you copy lands in a history. A hotkey drops that history at the
mouse cursor, a number key picks an entry, and the entry is pasted straight
into the window you were working in.

## Features

- Clipboard history, deduplicated, most recent first
- History bundled into folders of ten — `1 - 10`, `11 - 20`, … — the way Clipy
  groups it
- Snippet folders for text you paste often
- Menus that open **at the mouse cursor**, not only in the panel
- `1`–`9` and `0` pick an entry inside whichever folder is open
- Paste on select, via a synthetic `Ctrl+V` that works on Wayland and X11
- Top-bar icon carrying the same menu
- History persisted to `~/.local/share/clipix/history.json`

## Default shortcuts

| Shortcut | Action |
| --- | --- |
| `Super+Shift+V` | Full menu — history and snippets — at the cursor |
| `Super+Shift+B` | Snippets only, at the cursor |

Both are configurable under Preferences → Shortcuts.

## Settings

| Setting | Meaning |
| --- | --- |
| Items to keep | How many clippings the history holds |
| Items per folder | How many entries each menu folder shows |
| Largest clipping | Clippings above this size are ignored |
| Remember across restarts | Persist the history to disk |
| Label length | Characters of each clipping shown in the menu |
| Show shortcut marks | Number the entries inside a folder |
| Paste on select | Send `Ctrl+V` after picking an entry |
| Show panel icon | Put the Clipix icon in the top bar |
| Confirm before clearing | Ask before emptying the history |

## Requirements

GNOME Shell 48 or 49, Wayland or X11.

## Install

```sh
make install
```

Then log out and back in, and enable it:

```sh
gnome-extensions enable clipix@elabins.com
gnome-extensions prefs clipix@elabins.com
```

To install onto another machine over SSH:

```sh
scripts/deploy.sh user@host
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

Two things worth knowing before you debug this:

- **GNOME caches extension modules for the life of a session.** Editing
  `extension.js` or anything under `lib/` and then running
  `gnome-extensions disable && … enable` will keep running the *old* code. Under
  Wayland the only way to load a change is to log out and back in. `prefs.js` is
  loaded by a separate process, so closing the preferences window is enough
  there.
- **`PopupMenu.open()` returns early when a menu is empty**, so a menu whose
  contents are built from its own `open-state-changed` handler can never open.
  Fill menus before opening them.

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
| `icons/` | Panel icon |
