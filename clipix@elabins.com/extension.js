/* Clipix — clipboard history and snippets for GNOME Shell.
 *
 * Modelled on Clipy for macOS: everything you copy lands in a history, a
 * hotkey drops that history at the mouse cursor, and picking an item pastes
 * it straight into the window you were working in.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {ConfirmDialog} from './lib/confirm.js';
import {ClipboardMonitor} from './lib/monitor.js';
import {CursorMenu, LazyPopupMenu, fillMenu} from './lib/menu.js';
import {HistoryStore, SnippetStore} from './lib/store.js';
import {cancelPendingPaste, pasteToFocused} from './lib/paste.js';

/* Reading a stored image must not block the compositor, so the bytes arrive
 * on a callback and the paste follows them. */
function readFileBytes(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_bytes_async(null, (file, result) => {
            try {
                const [bytes] = file.load_bytes_finish(result);
                resolve(bytes?.get_size() ? bytes : null);
            } catch {
                resolve(null);
            }
        });
    });
}

/* Long enough for the close animation to finish before the rows go. */
const MENU_RELEASE_DELAY_MS = 500;

const KEYBINDING_MODES = Shell.ActionMode.NORMAL |
                         Shell.ActionMode.OVERVIEW |
                         Shell.ActionMode.POPUP;

const ClipixIndicator = GObject.registerClass(
class ClipixIndicator extends PanelMenu.Button {
    constructor(controller, iconPath) {
        super(0.5, 'Clipix');
        this._controller = controller;
        this._router = null;

        /* Replaces the button's own menu with one that fills itself on the
         * way open; from GNOME 50 the button opens it from a gesture, so
         * there is no event vfunc left to build it from. */
        this.setMenu(new LazyPopupMenu(this, 0.5, St.Side.TOP,
            () => this._ensureBuilt()));

        this.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(iconPath),
            style_class: 'system-status-icon',
        }));
        /* The menu is built the moment before it is shown and released once
         * it is out of sight, so a history nobody is looking at costs no
         * actors and no rebuilds. */
        this._stale = true;
        this._releaseId = 0;

        this._openStateId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._cancelRelease();
            else
                this._scheduleRelease();
        });

        this._keyPressId = this.menu.actor.connect('key-press-event', (_actor, event) => {
            if (this._router?.handleKey(event))
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });
    }

    /* Marks the menu out of date without doing the work; the next open pays
     * for it, and only once however many clippings arrive meanwhile. */
    invalidate() {
        this._stale = true;
    }

    /* PopupMenu.open() quietly refuses to show an empty menu, so the contents
     * must exist before it runs. */
    _ensureBuilt() {
        this._cancelRelease();
        if (!this._stale)
            return;
        this._router = fillMenu(this.menu, this._controller, 'all');
        this._stale = false;
    }

    _scheduleRelease() {
        this._cancelRelease();
        this._releaseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE,
            MENU_RELEASE_DELAY_MS, () => {
                this._releaseId = 0;
                if (!this.menu.isOpen) {
                    this.menu.removeAll();
                    this._router = null;
                    this._stale = true;
                }
                return GLib.SOURCE_REMOVE;
            });
    }

    _cancelRelease() {
        if (this._releaseId) {
            GLib.Source.remove(this._releaseId);
            this._releaseId = 0;
        }
    }

    destroy() {
        this._cancelRelease();
        if (this._openStateId) {
            this.menu.disconnect(this._openStateId);
            this._openStateId = 0;
        }
        if (this._keyPressId) {
            this.menu.actor.disconnect(this._keyPressId);
            this._keyPressId = 0;
        }
        this._controller = null;
        super.destroy();
    }
});

export default class ClipixExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this.history = new HistoryStore({
            persist: this._settings.get_boolean('persist-history'),
            limit: this._settings.get_int('history-size'),
        });
        /* Both stores read from disk asynchronously, so the listeners go on
         * first and the menus refresh once the contents land. */
        this._historyChangedId = this.history.connect(() => this._refreshMenus());
        this.history.load().catch(
            e => logError(e, 'Clipix: could not load the history'));

        this.snippets = new SnippetStore();
        this.snippets.watch(() => this._refreshMenus());
        this.snippets.load().catch(
            e => logError(e, 'Clipix: could not load the snippets'));

        this._cursorMenu = new CursorMenu(this);

        this._monitor = new ClipboardMonitor({
            onText: text => this._onClipboardText(text),
            onImage: (bytes, mimetype) => this._onClipboardImage(bytes, mimetype),
        });
        this._monitor.start();

        this._settingsIds = [
            this._settings.connect('changed::history-size', () => {
                this.history.limit = this._settings.get_int('history-size');
                this._refreshMenus();
            }),
            this._settings.connect('changed::persist-history', () => {
                this.history.persist = this._settings.get_boolean('persist-history');
            }),
            this._settings.connect('changed::show-indicator', () => this._syncIndicator()),
        ];

        this._addKeybinding('toggle-history', () => this._cursorMenu.toggle('all'));
        this._addKeybinding('toggle-snippets', () => this._cursorMenu.toggle('snippets'));
        this._addKeybinding('clear-history-shortcut', () => this.clearHistory());

        this._syncIndicator();
    }

    disable() {
        cancelPendingPaste();

        for (const name of ['toggle-history', 'toggle-snippets', 'clear-history-shortcut'])
            Main.wm.removeKeybinding(name);

        for (const id of this._settingsIds ?? [])
            this._settings.disconnect(id);
        this._settingsIds = null;

        if (this._historyChangedId) {
            this.history?.disconnect(this._historyChangedId);
            this._historyChangedId = null;
        }

        this._monitor?.destroy();
        this._monitor = null;

        this._cursorMenu?.destroy();
        this._cursorMenu = null;

        this._indicator?.destroy();
        this._indicator = null;

        this.history?.destroy();
        this.history = null;

        this.snippets?.destroy();
        this.snippets = null;

        this._settings = null;
    }

    /* --- used by the menus ---------------------------------------- */

    get settings() {
        return this._settings;
    }

    set settings(value) {
        this._settings = value;
    }

    /* Snippets only ever carry text. */
    activateText(text) {
        this._cursorMenu?.close();
        this._indicator?.menu.close();
        this._monitor.setText(text);
        this.history.add(text);
        this._pasteIfWanted();
    }

    activateEntry(entry) {
        if (entry.type !== 'image') {
            this.activateText(entry.text);
            return;
        }

        this._cursorMenu?.close();
        this._indicator?.menu.close();

        readFileBytes(entry.path).then(bytes => {
            /* disable() may have run while the read was in flight. */
            if (!this._monitor)
                return;

            if (!bytes) {
                /* The file went missing underneath us; drop the dead row. */
                this.history.clearMissing();
                return;
            }

            this._monitor.setImage(bytes, entry.mimetype);
            this.history.addImage(bytes, entry.mimetype);
            this._pasteIfWanted();
        }).catch(e => logError(e, 'Clipix: could not read a stored image'));
    }

    _pasteIfWanted() {
        if (this._settings.get_boolean('paste-on-select'))
            pasteToFocused();
    }

    editSnippets() {
        this._cursorMenu?.close();
        this._indicator?.menu.close();
        this._settings.set_string('prefs-initial-page', 'snippets');
        super.openPreferences();
    }

    openPreferences() {
        this._settings.set_string('prefs-initial-page', '');
        super.openPreferences();
    }

    clearHistory() {
        this._cursorMenu?.close();
        this._indicator?.menu.close();

        if (!this._settings.get_boolean('confirm-clear')) {
            this.history.clear();
            return;
        }

        new ConfirmDialog(
            _('Clear clipboard history?'),
            _('Every stored clipping will be removed. Snippets are not affected.'),
            _('Clear'),
            () => this.history.clear()
        ).open();
    }

    /* --- internals ------------------------------------------------- */

    _onClipboardText(text) {
        if (this._tooLarge(new TextEncoder().encode(text).length))
            return;

        this.history.add(text);
    }

    _onClipboardImage(bytes, mimetype) {
        if (!this._settings.get_boolean('store-images'))
            return;
        if (this._tooLarge(bytes.get_size()))
            return;

        this.history.addImage(bytes, mimetype);
    }

    _tooLarge(size) {
        const maxSize = this._settings.get_int('max-item-size');
        return maxSize > 0 && size > maxSize;
    }

    _refreshMenus() {
        this._indicator?.invalidate();
        if (this._cursorMenu?.isOpen)
            this._cursorMenu.open(this._cursorMenu.mode);
    }

    _addKeybinding(name, handler) {
        Main.wm.addKeybinding(
            name, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            KEYBINDING_MODES,
            handler);
    }

    _syncIndicator() {
        const wanted = this._settings.get_boolean('show-indicator');
        if (wanted && !this._indicator) {
            this._indicator = new ClipixIndicator(
                this, `${this.path}/icons/clipix-symbolic.svg`);
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!wanted && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
