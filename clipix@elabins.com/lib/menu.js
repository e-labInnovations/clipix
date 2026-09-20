/* Menu construction shared by the panel indicator and the cursor popup.
 *
 * The shape follows Clipy: a "History" section whose entries are bundled into
 * folders of ten, a "Snippet" section of folders, and the actions underneath.
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

/* Keys that pick an entry once a folder is open: 1-9 then 0 for the tenth. */
const MARKS = [...'1234567890'];

const DIM_OPACITY = 140;

const THUMBNAIL_SIZE = 22;

/* Long enough for the close animation to finish before the rows go. */
const RELEASE_DELAY_MS = 500;

/* Collapse newlines and runs of whitespace so every row is one tidy line. */
function summarise(text, maxLength) {
    const flattened = text.replace(/\s+/gu, ' ').trim();
    if (flattened.length <= maxLength)
        return flattened;
    return `${flattened.slice(0, maxLength - 1)}…`;
}

const ClippingItem = GObject.registerClass(
class ClippingItem extends PopupMenu.PopupBaseMenuItem {
    constructor(mark, label, thumbnailPath = null) {
        super();

        if (mark !== null) {
            const markLabel = new St.Label({
                text: mark,
                style_class: 'clipix-mark',
                y_align: Clutter.ActorAlign.CENTER,
            });
            markLabel.opacity = DIM_OPACITY;
            this.add_child(markLabel);
        }

        if (thumbnailPath !== null) {
            this.add_child(new St.Icon({
                gicon: Gio.icon_new_for_string(thumbnailPath),
                icon_size: THUMBNAIL_SIZE,
                style_class: 'clipix-thumbnail',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        this.label = new St.Label({
            text: label,
            style_class: 'clipix-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this.label);
        this.label_actor = this.label;
    }
});

/* Number keys act on whichever folder is open, so the router follows the
 * submenus rather than the menu as a whole. */
class MarkRouter {
    constructor() {
        this._active = null;
    }

    register(submenuItem, marks) {
        submenuItem.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._active = marks;
            else if (this._active === marks)
                this._active = null;
        });
    }

    /* Returns whether the key was consumed. */
    handleKey(event) {
        if (!this._active)
            return false;

        /* GJS hands gunichar back as a string on some versions and as a
         * code point on others. */
        const raw = event.get_key_unicode();
        const character = typeof raw === 'string' ? raw : String.fromCharCode(raw);
        if (!character)
            return false;

        const item = this._active.get(character);
        if (!item)
            return false;

        item.activate(event);
        return true;
    }
}

function addHeader(menu, text) {
    const item = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
        style_class: 'clipix-header',
    });
    const label = new St.Label({text});
    label.opacity = DIM_OPACITY;
    item.add_child(label);
    menu.addMenuItem(item);
}

function addNotice(menu, text) {
    const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
    const label = new St.Label({text, style_class: 'clipix-notice'});
    label.opacity = DIM_OPACITY;
    item.add_child(label);
    menu.addMenuItem(item);
}

function addFolder(menu, title) {
    const folder = new PopupMenu.PopupSubMenuMenuItem(title, true);
    folder.icon.icon_name = 'folder-symbolic';
    menu.addMenuItem(folder);
    return folder;
}

/* Splits the history into folders of `groupSize`, numbered the way Clipy
 * numbers them: 1 - 10, 11 - 20, and so on. */
function addHistorySection(menu, controller, router) {
    const settings = controller.settings;
    const groupSize = Math.max(1, settings.get_int('group-size'));
    const labelLength = settings.get_int('label-length');
    const showMarks = settings.get_boolean('show-marks');
    const items = controller.history.items;

    addHeader(menu, _('History'));

    if (items.length === 0) {
        addNotice(menu, _('Nothing copied yet'));
        return;
    }

    for (let start = 0; start < items.length; start += groupSize) {
        const group = items.slice(start, start + groupSize);
        const folder = addFolder(menu, `${start + 1} - ${start + group.length}`);
        const marks = new Map();

        group.forEach((entry, offset) => {
            const position = start + offset + 1;
            const isImage = entry.type === 'image';
            const item = new ClippingItem(
                showMarks ? `${position}.` : null,
                isImage ? _('(Image)') : summarise(entry.text, labelLength),
                isImage ? entry.thumbPath ?? entry.path : null);
            item.connect('activate', () => controller.activateEntry(entry));
            folder.menu.addMenuItem(item);

            if (offset < MARKS.length)
                marks.set(MARKS[offset], item);
        });

        router.register(folder, marks);
    }
}

function addSnippetSection(menu, controller, router) {
    const labelLength = controller.settings.get_int('label-length');
    const showMarks = controller.settings.get_boolean('show-marks');
    const folders = controller.snippets.enabledFolders;

    addHeader(menu, _('Snippet'));

    if (folders.length === 0) {
        addNotice(menu, _('No snippets yet'));
        return;
    }

    for (const folder of folders) {
        const submenu = addFolder(menu, folder.name);
        const marks = new Map();

        if (folder.snippets.length === 0) {
            addNotice(submenu.menu, _('Empty'));
            continue;
        }

        folder.snippets.forEach((snippet, offset) => {
            const label = snippet.name?.trim()
                ? snippet.name
                : summarise(snippet.text, labelLength);
            const item = new ClippingItem(
                showMarks ? `${offset + 1}.` : null, label);
            item.connect('activate', () => controller.activateText(snippet.text));
            submenu.menu.addMenuItem(item);

            if (offset < MARKS.length)
                marks.set(MARKS[offset], item);
        });

        router.register(submenu, marks);
    }
}

/* Builds the whole menu for a mode and returns the router that turns number
 * keys into activations. */
export function fillMenu(menu, controller, mode) {
    menu.removeAll();
    const router = new MarkRouter();

    if (mode !== 'snippets')
        addHistorySection(menu, controller, router);

    if (mode !== 'history') {
        if (mode !== 'snippets')
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        addSnippetSection(menu, controller, router);
    }

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    if (mode !== 'snippets') {
        const clear = new PopupMenu.PopupMenuItem(_('Clear History'));
        clear.connect('activate', () => controller.clearHistory());
        menu.addMenuItem(clear);
    }

    const editSnippets = new PopupMenu.PopupMenuItem(_('Edit Snippets…'));
    editSnippets.connect('activate', () => controller.editSnippets());
    menu.addMenuItem(editSnippets);

    const prefs = new PopupMenu.PopupMenuItem(_('Preferences…'));
    prefs.connect('activate', () => controller.openPreferences());
    menu.addMenuItem(prefs);

    return router;
}

/* GNOME 50 opens a panel button's menu from a Clutter gesture rather than
 * from the button's event vfuncs, so overriding those no longer gives a
 * lazily built menu its chance to fill. open() is the one funnel every route
 * — gesture, keyboard, toggle() — passes through, and it is also where an
 * empty menu is refused, so the rows have to exist by the time it runs. */
export class LazyPopupMenu extends PopupMenu.PopupMenu {
    constructor(sourceActor, arrowAlignment, arrowSide, onBeforeOpen) {
        super(sourceActor, arrowAlignment, arrowSide);
        this._onBeforeOpen = onBeforeOpen;
    }

    open(animate) {
        if (!this.isOpen)
            this._onBeforeOpen();
        super.open(animate);
    }
}

/* ------------------------------------------------------------------ */

/* A menu anchored to the mouse pointer rather than to a panel button, which
 * is how Clipy's hotkey menu behaves. */
export class CursorMenu {
    constructor(controller) {
        this._controller = controller;
        this._router = new MarkRouter();
        this._mode = 'history';

        this._anchor = new St.Widget({width: 0, height: 0, opacity: 0, reactive: false});
        Main.layoutManager.uiGroup.add_child(this._anchor);

        this.menu = new PopupMenu.PopupMenu(this._anchor, 0.0, St.Side.TOP);
        this.menu.actor.add_style_class_name('clipix-cursor-menu');
        Main.layoutManager.uiGroup.add_child(this.menu.actor);
        this.menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(this._anchor);
        this._manager.addMenu(this.menu);

        this._keyPressId = this.menu.actor.connect('key-press-event', (_actor, event) => {
            if (this._router.handleKey(event))
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });

        this._releaseId = 0;
        this._openStateId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._cancelRelease();
            else
                this._scheduleRelease();
        });
    }

    get isOpen() {
        return this.menu.isOpen;
    }

    get mode() {
        return this._mode;
    }

    toggle(mode) {
        if (this.menu.isOpen) {
            const sameMode = this._mode === mode;
            this.menu.close(BoxPointer.PopupAnimation.NONE);
            if (sameMode)
                return;
        }
        this.open(mode);
    }

    open(mode) {
        this._cancelRelease();
        this._mode = mode;
        this._router = fillMenu(this.menu, this._controller, mode);
        this._placeAtPointer();
        this.menu.open(BoxPointer.PopupAnimation.NONE);
    }

    close() {
        this.menu.close(BoxPointer.PopupAnimation.NONE);
    }

    /* The menu is rebuilt on every open, so holding its rows while it is
     * closed costs memory for nothing. */
    _scheduleRelease() {
        this._cancelRelease();
        this._releaseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE,
            RELEASE_DELAY_MS, () => {
                this._releaseId = 0;
                if (!this.menu.isOpen) {
                    this.menu.removeAll();
                    this._router = new MarkRouter();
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

    /* Keep the box pointer inside the monitor the cursor is on. */
    _placeAtPointer() {
        const [x, y] = global.get_pointer();
        const index = global.display.get_monitor_index_for_rect(
            new Mtk.Rectangle({x, y, width: 1, height: 1}));
        const workArea = Main.layoutManager.getWorkAreaForMonitor(index);

        this._anchor.set_position(
            Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - 1)),
            Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - 1)));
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
        this._manager.removeMenu(this.menu);
        this._manager = null;
        this.menu.destroy();
        this.menu = null;
        this._anchor.destroy();
        this._anchor = null;
        this._router = null;
        this._controller = null;
    }
}
