/* Persistence for Clipix.
 *
 * Only GLib/Gio is imported here so that both the shell process and the
 * preferences process can use these stores.
 */

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

export const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'clipix']);
export const HISTORY_FILE = GLib.build_filenamev([DATA_DIR, 'history.json']);
export const SNIPPETS_FILE = GLib.build_filenamev([DATA_DIR, 'snippets.json']);

function ensureDataDir() {
    GLib.mkdir_with_parents(DATA_DIR, 0o700);
}

function readJson(path, fallback) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return fallback;
        const text = new TextDecoder().decode(bytes);
        const value = JSON.parse(text);
        return value ?? fallback;
    } catch {
        return fallback;
    }
}

function writeJson(path, value) {
    ensureDataDir();
    const text = JSON.stringify(value, null, 2);
    const file = Gio.File.new_for_path(path);
    try {
        file.replace_contents(
            new TextEncoder().encode(text), null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        return true;
    } catch (e) {
        logError(e, `Clipix: could not write ${path}`);
        return false;
    }
}

let idCounter = 0;

function newId(prefix) {
    idCounter += 1;
    return `${prefix}-${GLib.get_real_time()}-${idCounter}`;
}

/* A small base class giving stores a debounced save and a change signal
 * without pulling in GObject. */
class JsonStore {
    constructor(path) {
        this._path = path;
        this._listeners = new Set();
        this._saveId = 0;
    }

    connect(callback) {
        this._listeners.add(callback);
        return callback;
    }

    disconnect(callback) {
        this._listeners.delete(callback);
    }

    _emit() {
        for (const callback of [...this._listeners]) {
            try {
                callback(this);
            } catch (e) {
                logError(e, 'Clipix: store listener failed');
            }
        }
    }

    /* Coalesce bursts of edits into a single disk write. */
    _scheduleSave() {
        if (this._saveId)
            return;
        this._saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 400, () => {
            this._saveId = 0;
            this.save();
            return GLib.SOURCE_REMOVE;
        });
    }

    flush() {
        if (this._saveId) {
            GLib.Source.remove(this._saveId);
            this._saveId = 0;
            this.save();
        }
    }

    destroy() {
        this.flush();
        this._listeners.clear();
    }
}

/* ------------------------------------------------------------------ */

export class HistoryStore extends JsonStore {
    constructor({persist = true, limit = 30} = {}) {
        super(HISTORY_FILE);
        this._items = [];
        this._persist = persist;
        this._limit = limit;
    }

    get items() {
        return this._items;
    }

    set limit(value) {
        this._limit = Math.max(1, value);
        if (this._trim())
            this._changed();
    }

    set persist(value) {
        this._persist = value;
        if (value)
            this._scheduleSave();
        else
            this.erase();
    }

    load() {
        if (!this._persist) {
            this._items = [];
            return;
        }
        const raw = readJson(this._path, []);
        this._items = (Array.isArray(raw) ? raw : [])
            .filter(item => item && typeof item.text === 'string' && item.text !== '')
            .map(item => ({
                id: item.id ?? newId('h'),
                text: item.text,
                ts: item.ts ?? 0,
            }));
        this._trim();
    }

    save() {
        if (this._persist)
            writeJson(this._path, this._items);
    }

    erase() {
        try {
            Gio.File.new_for_path(this._path).delete(null);
        } catch {
            // Nothing stored yet; nothing to erase.
        }
    }

    _trim() {
        if (this._items.length <= this._limit)
            return false;
        this._items.length = this._limit;
        return true;
    }

    _changed() {
        this._scheduleSave();
        this._emit();
    }

    /* Returns true when the history actually changed. */
    add(text) {
        if (typeof text !== 'string' || text.trim() === '')
            return false;

        const existing = this._items.findIndex(item => item.text === text);
        if (existing === 0) {
            this._items[0].ts = GLib.get_real_time();
            return false;
        }

        if (existing > 0)
            this._items.splice(existing, 1);

        this._items.unshift({id: newId('h'), text, ts: GLib.get_real_time()});
        this._trim();
        this._changed();
        return true;
    }

    remove(id) {
        const index = this._items.findIndex(item => item.id === id);
        if (index < 0)
            return;
        this._items.splice(index, 1);
        this._changed();
    }

    clear() {
        if (this._items.length === 0)
            return;
        this._items = [];
        this._changed();
    }
}

/* ------------------------------------------------------------------ */

/* Snippets are grouped into folders, the way Clipy organises them.
 * Shape: [{id, name, enabled, snippets: [{id, name, text}]}] */
export class SnippetStore extends JsonStore {
    constructor() {
        super(SNIPPETS_FILE);
        this._folders = [];
    }

    get folders() {
        return this._folders;
    }

    get enabledFolders() {
        return this._folders.filter(folder => folder.enabled !== false);
    }

    load() {
        const raw = readJson(this._path, null);
        if (raw === null) {
            this._folders = SnippetStore.defaultFolders();
            this.save();
            return;
        }
        this._folders = (Array.isArray(raw) ? raw : []).map(folder => ({
            id: folder.id ?? newId('f'),
            name: folder.name ?? 'Folder',
            enabled: folder.enabled !== false,
            snippets: (Array.isArray(folder.snippets) ? folder.snippets : []).map(snippet => ({
                id: snippet.id ?? newId('s'),
                name: snippet.name ?? '',
                text: snippet.text ?? '',
            })),
        }));
    }

    save() {
        writeJson(this._path, this._folders);
    }

    static defaultFolders() {
        return [{
            id: newId('f'),
            name: 'Snippets',
            enabled: true,
            snippets: [{
                id: newId('s'),
                name: 'Email',
                text: 'mohammed.ashad@thoughtspot.com',
            }],
        }];
    }

    _changed() {
        this._scheduleSave();
        this._emit();
    }

    addFolder(name = 'New folder') {
        const folder = {id: newId('f'), name, enabled: true, snippets: []};
        this._folders.push(folder);
        this._changed();
        return folder;
    }

    removeFolder(folderId) {
        const index = this._folders.findIndex(folder => folder.id === folderId);
        if (index < 0)
            return;
        this._folders.splice(index, 1);
        this._changed();
    }

    updateFolder(folderId, props) {
        const folder = this._folders.find(item => item.id === folderId);
        if (!folder)
            return;
        Object.assign(folder, props);
        this._changed();
    }

    moveFolder(folderId, offset) {
        const index = this._folders.findIndex(folder => folder.id === folderId);
        const target = index + offset;
        if (index < 0 || target < 0 || target >= this._folders.length)
            return;
        const [folder] = this._folders.splice(index, 1);
        this._folders.splice(target, 0, folder);
        this._changed();
    }

    addSnippet(folderId, name = 'New snippet', text = '') {
        const folder = this._folders.find(item => item.id === folderId);
        if (!folder)
            return null;
        const snippet = {id: newId('s'), name, text};
        folder.snippets.push(snippet);
        this._changed();
        return snippet;
    }

    removeSnippet(folderId, snippetId) {
        const folder = this._folders.find(item => item.id === folderId);
        if (!folder)
            return;
        const index = folder.snippets.findIndex(snippet => snippet.id === snippetId);
        if (index < 0)
            return;
        folder.snippets.splice(index, 1);
        this._changed();
    }

    updateSnippet(folderId, snippetId, props) {
        const folder = this._folders.find(item => item.id === folderId);
        const snippet = folder?.snippets.find(item => item.id === snippetId);
        if (!snippet)
            return;
        Object.assign(snippet, props);
        this._changed();
    }

    /* Watch the file so edits made in the preferences window show up in the
     * shell without a restart. */
    watch(onChanged) {
        ensureDataDir();
        this._monitor = Gio.File.new_for_path(this._path)
            .monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitorId = this._monitor.connect('changed', (_monitor, _file, _other, event) => {
            if (event !== Gio.FileMonitorEvent.CHANGES_DONE_HINT &&
                event !== Gio.FileMonitorEvent.CREATED)
                return;
            this.load();
            onChanged?.(this);
        });
    }

    destroy() {
        if (this._monitor) {
            this._monitor.disconnect(this._monitorId);
            this._monitor.cancel();
            this._monitor = null;
        }
        super.destroy();
    }
}
