<div align="center">

<img src="clipix@elabins.com/icons/clipix-logo.svg" alt="Clipix" width="200">

**Clipboard history and snippets for GNOME Shell.**

[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-48%20%7C%2049%20%7C%2050-4a86cf)](https://release.gnome.org/)
[![Session](https://img.shields.io/badge/session-Wayland%20%7C%20X11-4a86cf)](https://wayland.freedesktop.org/)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-4a86cf)](LICENSE)

</div>

---

Clipix is a GNOME Shell port of [Clipy](https://github.com/Clipy/Clipy), the
macOS clipboard manager. Everything you copy lands in a history. A hotkey drops
that history **at the mouse cursor**, a number key picks an entry, and it is
pasted straight into the window you were working in.

<p align="center">
  <img src="docs/screenshots/history-folder.jpg" alt="The Clipix menu with a history folder open, showing numbered clippings and image thumbnails" width="360">
</p>

## Features

- **Clipboard history** — text *and* images, deduplicated, newest first,
  persisted across reboots
- **Grouped like Clipy** — folders of ten: `1 - 10`, `11 - 20`, …
- **Snippets** — folders of text you paste often, editable in preferences
- **Menus at the cursor** — not just in the panel
- **Keyboard first** — `1`–`9` and `0` pick an entry inside the open folder
- **Paste on select** — sends `Ctrl+Shift+V` in recognized terminals and `Ctrl+V` elsewhere on Wayland and X11
- **Panel icon** — the same menu, one click away

<p align="center">
  <img src="docs/screenshots/panel-menu.jpg" alt="The Clipix panel menu: history folders, snippet folders, and the actions beneath" width="230">
</p>

## Install

Requires GNOME Shell 48, 49, or 50.

```sh
git clone https://github.com/e-labInnovations/clipix.git
cd clipix
make install
```

Log out and back in — GNOME cannot load a new extension into a running Wayland
session — then:

```sh
gnome-extensions enable clipix@elabins.com
gnome-extensions prefs clipix@elabins.com
```

Installing onto another machine over SSH:

```sh
scripts/deploy.sh user@host
```

## Usage

| Shortcut | Action |
| --- | --- |
| `Super`+`Shift`+`V` | Full menu — history and snippets — at the cursor |
| `Super`+`Shift`+`B` | Snippets only, at the cursor |
| `1`–`9`, `0` | Pick an entry inside the open folder |
| `Esc` | Close the menu |

Both shortcuts are rebindable under **Preferences → Shortcuts**.

<p align="center">
  <img src="docs/screenshots/cursor-menu.jpg" alt="The Clipix menu opened at the mouse pointer, on top of a code editor" width="420">
  <br>
  <em>The menu opens where the pointer is, not up in the panel.</em>
</p>

## Settings

| Setting | Meaning |
| --- | --- |
| Items to keep | How many clippings the history holds |
| Store images | Keep copied pictures alongside text |
| Items per folder | How many entries each menu folder shows |
| Largest clipping | Clippings above this size are ignored |
| Remember across restarts | Persist the history to disk |
| Label length | Characters of each clipping shown in the menu |
| Show shortcut marks | Number the entries inside a folder |
| Paste on select | Send the focused app’s paste shortcut after picking an entry |
| Show panel icon | Put the Clipix icon in the top bar |
| Confirm before clearing | Ask before emptying the history |

<p align="center">
  <img src="docs/screenshots/preferences.jpg" alt="The Clipix preferences window, General page" width="560">
</p>

History and snippets live in `~/.local/share/clipix/` as plain JSON; copied
images are written to `~/.local/share/clipix/images/`, named by content hash so
the same picture is never stored twice. Images can be large, so if disk use
matters, set **Largest clipping** to cap what gets kept.

## Resource use

Clipix is meant to sit in the background and cost nothing:

- **No polling.** The extension runs inside the compositor, so it is *told* when
  the clipboard owner changes rather than waking up to check.
- **Menus are built on demand** and released half a second after they close, so
  a history nobody is looking at holds no actors. Copying a hundred things
  while the menu is shut costs one rebuild, not a hundred.
- **Thumbnails, not images.** Menu rows read a 64px PNG rather than making the
  texture cache decode a full-size screenshot for every visible row.
- **Images are deduplicated** by SHA-256 — the checksum is the filename — and
  files orphaned by a crash are swept at startup.
- `history.json` is written compactly and only after edits settle; snippets stay
  pretty-printed because you may want to read them.

Disk use is bounded by **Items to keep** and **Largest clipping**. The size cap
defaults to unlimited, so set it if you copy large images often.

## Development

```sh
make check     # parse every module
make schemas   # compile the GSettings schema
make install   # install into ~/.local/share/gnome-shell/extensions
make pack      # build a shell-extension.zip
```

Watch the shell's own log while testing:

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```

Two traps that cost real time on this codebase:

- **GNOME caches extension modules for the life of a session.** Editing
  `extension.js` or anything under `lib/` and then running `gnome-extensions
  disable && … enable` keeps running the *old* code. Under Wayland the only way
  to load a change is to log out and back in. `prefs.js` runs in its own
  process, so closing the preferences window is enough there.
- **`PopupMenu.open()` returns early when the menu is empty.** A menu whose
  contents are built from its own `open-state-changed` handler can therefore
  never open — fill menus *before* opening them.

### Layout

| Path | Purpose |
| --- | --- |
| `extension.js` | Lifecycle, keybindings, panel indicator |
| `prefs.js` | Preferences window |
| `lib/store.js` | History and snippet persistence |
| `lib/monitor.js` | Clipboard selection watcher |
| `lib/menu.js` | Menu building and the cursor popup |
| `lib/paste.js` | Terminal detection and synthetic paste shortcuts |
| `lib/confirm.js` | Confirmation dialog |
| `icons/` | Panel icon and logo |

## Credits

- [Clipy](https://github.com/Clipy/Clipy) — the macOS app this follows
- [Lucide](https://lucide.dev/) (ISC) — the `clipboard-list` icon the panel mark
  is drawn from

## License

[GPL-3.0-or-later](LICENSE)
