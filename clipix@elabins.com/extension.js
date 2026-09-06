/* Clipix — clipboard history and snippets for GNOME Shell.
 *
 * Modelled on Clipy for macOS: everything you copy lands in a history, a
 * hotkey drops that history at the mouse cursor, and picking an item pastes
 * it straight into the window you were working in.
 */

import Gio from 'gi://Gio';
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
import {CursorMenu, fillMenu} from './lib/menu.js';
import {HistoryStore, SnippetStore} from './lib/store.js';
import {cancelPendingPaste, pasteToFocused} from './lib/paste.js';

const KEYBINDING_MODES = Shell.ActionMode.NORMAL |
                         Shell.ActionMode.OVERVIEW |
                         Shell.ActionMode.POPUP;

const ClipixIndicator = GObject.registerClass(
class ClipixIndicator extends PanelMenu.Button {
    constructor(controller) {
        super(0.5, 'Clipix');
        this._controller = controller;
        this._router = null;

        this.add_child(new St.Icon({
            icon_name: 'edit-paste-symbolic',
            style_class: 'system-status-icon',
        }));

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._router = fillMenu(this.menu, this._controller, 'all');
        });

        this._keyPressId = this.menu.actor.connect('key-press-event', (_actor, event) => {
            if (this._router?.handleKey(event))
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });
    }

    destroy() {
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
        this.history.load();

        this.snippets = new SnippetStore();
        this.snippets.load();
        this.snippets.watch(() => this._refreshOpenMenus());

        this._cursorMenu = new CursorMenu(this);

        this._monitor = new ClipboardMonitor(text => this._onClipboardText(text));
        this._monitor.start();

        this._settingsIds = [
            this._settings.connect('changed::history-size', () => {
                this.history.limit = this._settings.get_int('history-size');
                this._refreshOpenMenus();
            }),
            this._settings.connect('changed::persist-history', () => {
                this.history.persist = this._settings.get_boolean('persist-history');
            }),
            this._settings.connect('changed::show-indicator', () => this._syncIndicator()),
        ];

        this._addKeybinding('toggle-history', () => this._cursorMenu.toggle('history'));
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

    activateText(text) {
        this._cursorMenu?.close();
        this._indicator?.menu.close();
        this._monitor.setText(text);
        this.history.add(text);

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
        const maxSize = this._settings.get_int('max-item-size');
        if (maxSize > 0 && new TextEncoder().encode(text).length > maxSize)
            return;

        if (this.history.add(text))
            this._refreshOpenMenus();
    }

    _refreshOpenMenus() {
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
            this._indicator = new ClipixIndicator(this);
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!wanted && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
