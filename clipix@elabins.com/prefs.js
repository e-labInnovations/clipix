/* Preferences for Clipix. */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import GObject from 'gi://GObject';

import {ExtensionPreferences, gettext as _} from
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {SnippetStore} from './lib/store.js';

/* gettext is only usable once an extension context exists, so the strings are
 * translated when the page is built rather than at module scope. */
function shortcutDefinitions() {
    return [
        ['toggle-history', _('Show clipboard menu'), _('Opens history and snippets at the mouse cursor')],
        ['toggle-snippets', _('Show snippets'), _('Opens the snippets menu at the mouse cursor')],
        ['clear-history-shortcut', _('Clear history'), _('Throws away every stored clipping')],
    ];
}

function accelLabel(accel) {
    if (!accel)
        return _('Disabled');
    const [ok, key, mods] = Gtk.accelerator_parse(accel);
    if (!ok)
        return _('Disabled');
    return Gtk.accelerator_get_label(key, mods);
}

/* Grabs the next key combination the user presses. */
const ShortcutDialog = GObject.registerClass(
class ShortcutDialog extends Adw.Dialog {
    constructor(title, onCaptured) {
        super({title, content_width: 420, content_height: 200});

        const status = new Adw.StatusPage({
            title: _('Press a shortcut'),
            description: _('Press Backspace to disable, or Escape to cancel.'),
        });

        const view = new Adw.ToolbarView({content: status});
        view.add_top_bar(new Adw.HeaderBar());
        this.set_child(view);

        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_controller, keyval, keycode, state) => {
            const mask = state & Gtk.accelerator_get_default_mod_mask() &
                ~Gdk.ModifierType.LOCK_MASK;

            if (keyval === Gdk.KEY_Escape && mask === 0) {
                this.close();
                return Gdk.EVENT_STOP;
            }
            if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                onCaptured('');
                this.close();
                return Gdk.EVENT_STOP;
            }
            /* A bare key would swallow normal typing, so require a modifier. */
            if (mask === 0 || !Gtk.accelerator_valid(keyval, mask))
                return Gdk.EVENT_STOP;

            onCaptured(Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask));
            this.close();
            return Gdk.EVENT_STOP;
        });
        this.add_controller(controller);
    }
});

const ShortcutRow = GObject.registerClass(
class ShortcutRow extends Adw.ActionRow {
    constructor(settings, key, title, subtitle) {
        super({title, subtitle, activatable: true});
        this._settings = settings;
        this._key = key;

        this._label = new Gtk.ShortcutLabel({
            disabled_text: _('Disabled'),
            valign: Gtk.Align.CENTER,
        });
        this.add_suffix(this._label);
        this._sync();

        this._changedId = settings.connect(`changed::${key}`, () => this._sync());
        this.connect('activated', () => this._edit());
        this.connect('destroy', () => settings.disconnect(this._changedId));
    }

    _sync() {
        this._label.accelerator = this._settings.get_strv(this._key)[0] ?? '';
    }

    _edit() {
        const dialog = new ShortcutDialog(this.title, accel => {
            this._settings.set_strv(this._key, accel ? [accel] : []);
        });
        dialog.present(this.get_root());
    }
});

/* ------------------------------------------------------------------ */

/* Multi-line editor for one snippet. */
const SnippetDialog = GObject.registerClass(
class SnippetDialog extends Adw.Dialog {
    constructor(snippet, onSave) {
        super({
            title: snippet.id ? _('Edit snippet') : _('New snippet'),
            content_width: 520,
            content_height: 420,
        });

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup();
        page.add(group);

        const nameRow = new Adw.EntryRow({title: _('Name'), text: snippet.name ?? ''});
        group.add(nameRow);

        const textGroup = new Adw.PreferencesGroup({title: _('Content')});
        page.add(textGroup);

        const buffer = new Gtk.TextBuffer({text: snippet.text ?? ''});
        const textView = new Gtk.TextView({
            buffer,
            monospace: true,
            top_margin: 8,
            bottom_margin: 8,
            left_margin: 8,
            right_margin: 8,
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
        });
        const scrolled = new Gtk.ScrolledWindow({
            child: textView,
            height_request: 200,
            css_classes: ['card'],
        });
        textGroup.add(scrolled);

        const header = new Adw.HeaderBar({show_end_title_buttons: false});
        const cancel = new Gtk.Button({label: _('Cancel')});
        cancel.connect('clicked', () => this.close());
        header.pack_start(cancel);

        const save = new Gtk.Button({label: _('Save'), css_classes: ['suggested-action']});
        save.connect('clicked', () => {
            const start = buffer.get_start_iter();
            const end = buffer.get_end_iter();
            onSave(nameRow.text, buffer.get_text(start, end, false));
            this.close();
        });
        header.pack_end(save);

        const view = new Adw.ToolbarView({content: page});
        view.add_top_bar(header);
        this.set_child(view);
    }
});

function askForName(parent, heading, value, onSave) {
    const entry = new Gtk.Entry({text: value, activates_default: true});
    const dialog = new Adw.AlertDialog({heading, extra_child: entry});
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('save', _('Save'));
    dialog.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
    dialog.set_default_response('save');
    dialog.set_close_response('cancel');
    dialog.connect('response', (_dialog, response) => {
        const name = entry.text.trim();
        if (response === 'save' && name !== '')
            onSave(name);
    });
    dialog.present(parent);
}

function confirm(parent, heading, body, confirmLabel, onConfirm) {
    const dialog = new Adw.AlertDialog({heading, body});
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('confirm', confirmLabel);
    dialog.set_response_appearance('confirm', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.connect('response', (_dialog, response) => {
        if (response === 'confirm')
            onConfirm();
    });
    dialog.present(parent);
}

/* ------------------------------------------------------------------ */

export default class ClipixPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const snippets = new SnippetStore();
        /* The window can close before the debounced save has run. */
        window.connect('close-request', () => snippets.flush());

        const snippetsPage = this._snippetsPage(snippets, window);
        window.add(this._generalPage(settings));
        window.add(this._shortcutsPage(settings));
        window.add(snippetsPage);

        if (settings.get_string('prefs-initial-page') === 'snippets')
            window.visible_page = snippetsPage;
        settings.set_string('prefs-initial-page', '');
    }

    _generalPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'preferences-system-symbolic',
        });

        const history = new Adw.PreferencesGroup({title: _('History')});
        page.add(history);

        const size = new Adw.SpinRow({
            title: _('Items to keep'),
            subtitle: _('How many clippings the history holds'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 500, step_increment: 1}),
        });
        settings.bind('history-size', size, 'value', 0);
        history.add(size);

        const groupSize = new Adw.SpinRow({
            title: _('Items per folder'),
            subtitle: _('The menu bundles the history into folders this big'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 50, step_increment: 1}),
        });
        settings.bind('group-size', groupSize, 'value', 0);
        history.add(groupSize);

        const maxSize = new Adw.SpinRow({
            title: _('Largest clipping (KB)'),
            subtitle: _('Anything bigger is ignored. 0 keeps everything.'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 10240, step_increment: 16}),
        });
        /* The schema stores bytes; the row talks in kilobytes. */
        maxSize.value = Math.round(settings.get_int('max-item-size') / 1024);
        maxSize.connect('notify::value',
            () => settings.set_int('max-item-size', maxSize.value * 1024));
        history.add(maxSize);

        const storeImages = new Adw.SwitchRow({
            title: _('Store images'),
            subtitle: _('Keep copied pictures alongside text'),
        });
        settings.bind('store-images', storeImages, 'active', 0);
        history.add(storeImages);

        const persist = new Adw.SwitchRow({
            title: _('Remember across restarts'),
            subtitle: _('Stores the history on disk in ~/.local/share/clipix'),
        });
        settings.bind('persist-history', persist, 'active', 0);
        history.add(persist);

        const menu = new Adw.PreferencesGroup({title: _('Menu')});
        page.add(menu);

        const length = new Adw.SpinRow({
            title: _('Label length'),
            subtitle: _('Characters of each clipping shown in the menu'),
            adjustment: new Gtk.Adjustment({lower: 10, upper: 200, step_increment: 1}),
        });
        settings.bind('label-length', length, 'value', 0);
        menu.add(length);

        const marks = new Adw.SwitchRow({
            title: _('Show shortcut marks'),
            subtitle: _('Number keys that pick an item inside an open folder'),
        });
        settings.bind('show-marks', marks, 'active', 0);
        menu.add(marks);

        const paste = new Adw.SwitchRow({
            title: _('Paste on select'),
            subtitle: _('Sends Ctrl+Shift+V in recognized terminals and Ctrl+V elsewhere'),
        });
        settings.bind('paste-on-select', paste, 'active', 0);
        menu.add(paste);

        const indicator = new Adw.SwitchRow({
            title: _('Show panel icon'),
            subtitle: _('Adds a Clipix icon to the top bar'),
        });
        settings.bind('show-indicator', indicator, 'active', 0);
        menu.add(indicator);

        const confirmClear = new Adw.SwitchRow({
            title: _('Confirm before clearing'),
        });
        settings.bind('confirm-clear', confirmClear, 'active', 0);
        menu.add(confirmClear);

        return page;
    }

    _shortcutsPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Shortcuts'),
            icon_name: 'preferences-desktop-keyboard-symbolic',
        });
        const group = new Adw.PreferencesGroup({
            title: _('Keyboard shortcuts'),
            description: _('Click a shortcut to change it.'),
        });
        page.add(group);

        for (const [key, title, subtitle] of shortcutDefinitions())
            group.add(new ShortcutRow(settings, key, title, subtitle));

        return page;
    }

    _snippetsPage(snippets, window) {
        const page = new Adw.PreferencesPage({
            title: _('Snippets'),
            icon_name: 'view-list-bullet-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: _('Snippet folders'),
            description: _('Reusable text, reachable from the snippets hotkey.'),
        });
        page.add(group);

        const addFolder = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            tooltip_text: _('Add folder'),
            valign: Gtk.Align.CENTER,
        });
        group.set_header_suffix(addFolder);

        /* Rebuilding wholesale keeps the rows honest after every edit. */
        let rows = [];
        const rebuild = () => {
            for (const row of rows)
                group.remove(row);
            rows = snippets.folders.map(folder =>
                this._folderRow(snippets, folder, window, rebuild));
            for (const row of rows)
                group.add(row);
        };

        addFolder.connect('clicked', () => {
            askForName(window, _('New folder'), '', name => {
                snippets.addFolder(name);
                rebuild();
            });
        });

        /* The page is handed back empty and fills itself once the snippets
         * have been read, so the window opens without waiting on the disk. */
        snippets.load()
            .then(rebuild)
            .catch(e => logError(e, 'Clipix: could not load the snippets'));

        return page;
    }

    _folderRow(snippets, folder, window, rebuild) {
        const row = new Adw.ExpanderRow({
            title: folder.name,
            subtitle: folder.snippets.length === 1
                ? _('1 snippet')
                : `${folder.snippets.length} ${_('snippets')}`,
        });

        const enabled = new Gtk.Switch({
            active: folder.enabled !== false,
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Show this folder in the menu'),
        });
        enabled.connect('notify::active',
            () => snippets.updateFolder(folder.id, {enabled: enabled.active}));
        row.add_prefix(enabled);

        const rename = new Gtk.Button({
            icon_name: 'document-edit-symbolic',
            tooltip_text: _('Rename folder'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        rename.connect('clicked', () => {
            askForName(window, _('Rename folder'), folder.name, name => {
                snippets.updateFolder(folder.id, {name});
                rebuild();
            });
        });
        row.add_suffix(rename);

        const remove = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            tooltip_text: _('Delete folder'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        remove.connect('clicked', () => {
            confirm(window, `${_('Delete folder')} “${folder.name}”?`,
                _('The folder and its snippets will be removed.'), _('Delete'), () => {
                    snippets.removeFolder(folder.id);
                    rebuild();
                });
        });
        row.add_suffix(remove);

        for (const snippet of folder.snippets)
            row.add_row(this._snippetRow(snippets, folder, snippet, window, rebuild));

        const addRow = new Adw.ActionRow({title: _('Add snippet'), activatable: true});
        addRow.add_prefix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
        addRow.connect('activated', () => {
            const dialog = new SnippetDialog({name: '', text: ''}, (name, text) => {
                snippets.addSnippet(folder.id, name || _('Snippet'), text);
                rebuild();
            });
            dialog.present(window);
        });
        row.add_row(addRow);

        return row;
    }

    _snippetRow(snippets, folder, snippet, window, rebuild) {
        const row = new Adw.ActionRow({
            title: snippet.name || _('Untitled'),
            subtitle: snippet.text.replace(/\s+/gu, ' ').trim().slice(0, 80),
            activatable: true,
        });

        row.connect('activated', () => {
            const dialog = new SnippetDialog(snippet, (name, text) => {
                snippets.updateSnippet(folder.id, snippet.id, {name, text});
                rebuild();
            });
            dialog.present(window);
        });

        const remove = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            tooltip_text: _('Delete snippet'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        remove.connect('clicked', () => {
            snippets.removeSnippet(folder.id, snippet.id);
            rebuild();
        });
        row.add_suffix(remove);

        return row;
    }
}
