/* Menu construction shared by the panel indicator and the cursor popup. */

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

/* Clipy labels its entries 1-9 then 0 then the alphabet. */
const MARKS = [...'1234567890abcdefghijklmnopqrstuvwxyz'];

const MARK_OPACITY = 140;

/* Collapse newlines and runs of whitespace so every row is one tidy line. */
export function summarise(text, maxLength) {
    const flattened = text.replace(/\s+/gu, ' ').trim();
    if (flattened.length <= maxLength)
        return flattened;
    return `${flattened.slice(0, maxLength - 1)}…`;
}

class ClippingItem extends PopupMenu.PopupBaseMenuItem {
    static {
        GObject.registerClass(this);
    }

    constructor(mark, label) {
        super();

        if (mark !== null) {
            const markLabel = new St.Label({
                text: mark,
                style_class: 'clipix-mark',
                y_align: Clutter.ActorAlign.CENTER,
            });
            markLabel.opacity = MARK_OPACITY;
            this.add_child(markLabel);
        }

        this.label = new St.Label({
            text: label,
            style_class: 'clipix-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this.label);
        this.label_actor = this.label;
    }
}

/* A scrolling container so a long history does not run off the screen. */
function makeScrollSection(styleClass) {
    const section = new PopupMenu.PopupMenuSection();
    const scroll = new St.ScrollView({
        style_class: styleClass,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        overlay_scrollbars: true,
        x_expand: true,
    });
    scroll.set_child(section.actor);

    const holder = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
        style_class: 'clipix-scroll-holder',
    });
    holder.add_child(scroll);
    return {section, holder};
}

/* Builds the whole menu for a mode and returns the mark -> item map so that
 * typing a mark can activate the matching row. */
export function fillMenu(menu, controller, mode) {
    menu.removeAll();

    const marks = new Map();
    const settings = controller.settings;
    const showMarks = settings.get_boolean('show-marks');
    const labelLength = settings.get_int('label-length');
    let markIndex = 0;

    const nextMark = () => {
        if (!showMarks || markIndex >= MARKS.length)
            return null;
        const mark = MARKS[markIndex];
        markIndex += 1;
        return mark;
    };

    const addEntry = (parentSection, label, onActivate) => {
        const mark = nextMark();
        const item = new ClippingItem(mark, label);
        item.connect('activate', () => onActivate());
        parentSection.addMenuItem(item);
        if (mark !== null)
            marks.set(mark, item);
        return item;
    };

    const addNotice = (parentSection, text) => {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const label = new St.Label({text, style_class: 'clipix-notice'});
        label.opacity = MARK_OPACITY;
        item.add_child(label);
        parentSection.addMenuItem(item);
    };

    if (mode !== 'snippets') {
        const history = controller.history.items;
        if (history.length === 0) {
            addNotice(menu, _('History is empty'));
        } else {
            const {section, holder} = makeScrollSection('clipix-history-scroll');
            menu.addMenuItem(holder);
            for (const entry of history) {
                addEntry(section, summarise(entry.text, labelLength),
                    () => controller.activateText(entry.text));
            }
        }
    }

    if (mode !== 'history') {
        const folders = controller.snippets.enabledFolders
            .filter(folder => folder.snippets.length > 0);

        if (mode === 'snippets' && folders.length === 0)
            addNotice(menu, _('No snippets yet'));

        if (folders.length > 0) {
            if (mode !== 'snippets')
                menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            for (const folder of folders) {
                const submenu = new PopupMenu.PopupSubMenuMenuItem(folder.name);
                menu.addMenuItem(submenu);
                for (const snippet of folder.snippets) {
                    const label = snippet.name?.trim()
                        ? snippet.name
                        : summarise(snippet.text, labelLength);
                    addEntry(submenu.menu, label,
                        () => controller.activateText(snippet.text));
                }
            }
        }
    }

    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    if (mode !== 'snippets') {
        const clearItem = new PopupMenu.PopupMenuItem(_('Clear History'));
        clearItem.connect('activate', () => controller.clearHistory());
        menu.addMenuItem(clearItem);
    }

    const prefsItem = new PopupMenu.PopupMenuItem(_('Preferences'));
    prefsItem.connect('activate', () => controller.openPreferences());
    menu.addMenuItem(prefsItem);

    return marks;
}

/* Activates the row whose mark matches a typed character. Returns whether the
 * key was consumed. */
export function activateMark(marks, event) {
    const unicode = Clutter.keyval_to_unicode(event.get_key_symbol());
    if (!unicode)
        return false;

    const character = String.fromCharCode(unicode).toLowerCase();
    const item = marks.get(character);
    if (!item)
        return false;

    item.activate(event);
    return true;
}

/* ------------------------------------------------------------------ */

/* A menu anchored to the mouse pointer rather than to a panel button, which
 * is how Clipy's hotkey menu behaves. */
export class CursorMenu {
    constructor(controller) {
        this._controller = controller;
        this._marks = new Map();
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
            if (activateMark(this._marks, event))
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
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
        this._mode = mode;
        this._marks = fillMenu(this.menu, this._controller, mode);
        this._placeAtPointer();
        this.menu.open(BoxPointer.PopupAnimation.NONE);
    }

    close() {
        this.menu.close(BoxPointer.PopupAnimation.NONE);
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
        this._marks.clear();
        this._controller = null;
    }
}
