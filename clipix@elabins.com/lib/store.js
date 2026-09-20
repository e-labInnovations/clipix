/* Persistence for Clipix.
 *
 * Only GLib/Gio is imported here so that both the shell process and the
 * preferences process can use these stores.
 */

import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

export const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'clipix']);
export const HISTORY_FILE = GLib.build_filenamev([DATA_DIR, 'history.json']);
export const SNIPPETS_FILE = GLib.build_filenamev([DATA_DIR, 'snippets.json']);
export const IMAGE_DIR = GLib.build_filenamev([DATA_DIR, 'images']);

/* Clipboard image types worth keeping, best first. */
const IMAGE_EXTENSIONS = new Map([
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/jpeg', 'jpg'],
    ['image/gif', 'gif'],
    ['image/bmp', 'bmp'],
]);

export const SUPPORTED_IMAGE_TYPES = [...IMAGE_EXTENSIONS.keys()];

export function imageExtension(mimetype) {
    return IMAGE_EXTENSIONS.get(mimetype) ?? null;
}

/* Menu rows are tiny, so they read a small thumbnail rather than making the
 * texture cache decode a full-size screenshot for every visible row. */
const THUMBNAIL_PIXELS = 64;

function thumbnailPath(hash) {
    return GLib.build_filenamev([IMAGE_DIR, `${hash}.thumb.png`]);
}

function saveThumbnail(pixbuf, path) {
    try {
        pixbuf.savev(path, 'png', [], []);
        return true;
    } catch (e) {
        logError(e, 'Clipix: could not write an image thumbnail');
        return false;
    }
}

/* Rebuilds a thumbnail from the stored image, for entries written before
 * thumbnails existed and for ones whose thumbnail was deleted. */
function ensureThumbnail(imagePath, path) {
    if (GLib.file_test(path, GLib.FileTest.EXISTS))
        return true;
    try {
        return saveThumbnail(GdkPixbuf.Pixbuf.new_from_file_at_scale(
            imagePath, THUMBNAIL_PIXELS, THUMBNAIL_PIXELS, true), path);
    } catch (e) {
        logError(e, 'Clipix: could not rebuild an image thumbnail');
        return false;
    }
}

function writeThumbnail(bytes, path) {
    try {
        const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
        const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_at_scale(
            stream, THUMBNAIL_PIXELS, THUMBNAIL_PIXELS, true, null);
        stream.close(null);
        return saveThumbnail(pixbuf, path);
    } catch (e) {
        logError(e, 'Clipix: could not build an image thumbnail');
        return false;
    }
}

function ensureDataDir() {
    GLib.mkdir_with_parents(DATA_DIR, 0o700);
}

function deleteQuietly(path) {
    try {
        Gio.File.new_for_path(path).delete(null);
    } catch {
        // Already gone, which is all we wanted.
    }
}

/* Gio's async read as a promise. The prototype is deliberately left alone —
 * Gio._promisify patches it for the whole process, which is shared with
 * every other extension. */
function readFileAsync(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(null, (file, result) => {
            try {
                const [ok, bytes] = file.load_contents_finish(result);
                resolve(ok ? bytes : null);
            } catch {
                resolve(null);
            }
        });
    });
}

async function readJson(path, fallback) {
    const bytes = await readFileAsync(path);
    if (bytes === null)
        return fallback;
    try {
        const value = JSON.parse(new TextDecoder().decode(bytes));
        return value ?? fallback;
    } catch {
        return fallback;
    }
}

function writeJson(path, value, pretty = false) {
    ensureDataDir();
    const text = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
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
        this._repairId = 0;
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

    async load() {
        if (!this._persist) {
            this._items = [];
            return;
        }
        const raw = await readJson(this._path, []);
        this._items = (Array.isArray(raw) ? raw : [])
            .map(item => this._restore(item))
            .filter(item => item !== null);
        this._trim();
        this._emit();
        this._scheduleRepair();
    }

    /* Sweeping the image directory and decoding thumbnails are both far too
     * slow to do while the shell is starting, so they wait for an idle
     * moment and take one entry at a time. The menu is told once the
     * thumbnails are in. */
    _scheduleRepair() {
        if (this._repairId) {
            GLib.Source.remove(this._repairId);
            this._repairId = 0;
        }

        const missing = this._items.filter(
            item => item.type === 'image' && item.thumbPath === null);
        let pruned = false;
        let index = 0;

        this._repairId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            if (!pruned) {
                this._pruneImages();
                pruned = true;
                return GLib.SOURCE_CONTINUE;
            }

            if (index < missing.length) {
                const entry = missing[index++];
                const thumb = thumbnailPath(entry.hash);
                if (ensureThumbnail(entry.path, thumb))
                    entry.thumbPath = thumb;
                return GLib.SOURCE_CONTINUE;
            }

            this._repairId = 0;
            if (missing.length > 0)
                this._emit();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._repairId) {
            GLib.Source.remove(this._repairId);
            this._repairId = 0;
        }
        super.destroy();
    }

    save() {
        if (this._persist)
            writeJson(this._path, this._items);
    }

    /* Sweeps image files a crash or a manual edit left behind. */
    _pruneImages() {
        let enumerator;
        try {
            enumerator = Gio.File.new_for_path(IMAGE_DIR).enumerate_children(
                'standard::name', Gio.FileQueryInfoFlags.NONE, null);
        } catch {
            return;
        }

        const keep = new Set();
        for (const item of this._items) {
            if (item.type !== 'image')
                continue;
            keep.add(GLib.path_get_basename(item.path));
            if (item.thumbPath)
                keep.add(GLib.path_get_basename(item.thumbPath));
        }

        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const name = info.get_name();
            if (!keep.has(name))
                deleteQuietly(GLib.build_filenamev([IMAGE_DIR, name]));
        }
        enumerator.close(null);
    }

    erase() {
        deleteQuietly(this._path);
        for (const item of this._items) {
            if (item.type !== 'image')
                continue;
            deleteQuietly(item.path);
            if (item.thumbPath)
                deleteQuietly(item.thumbPath);
        }
    }

    /* Entries written before images existed carry no type. */
    _restore(item) {
        if (!item)
            return null;

        if (item.type === 'image') {
            if (!item.path || !item.hash ||
                !GLib.file_test(item.path, GLib.FileTest.EXISTS))
                return null;
            /* A missing thumbnail is rebuilt later, off the enable path. */
            const thumb = thumbnailPath(item.hash);
            const thumbPath = GLib.file_test(thumb, GLib.FileTest.EXISTS)
                ? thumb : null;
            return {
                id: item.id ?? newId('h'),
                type: 'image',
                hash: item.hash,
                path: item.path,
                thumbPath,
                mimetype: item.mimetype ?? 'image/png',
                ts: item.ts ?? 0,
            };
        }

        if (typeof item.text !== 'string' || item.text === '')
            return null;

        return {
            id: item.id ?? newId('h'),
            type: 'text',
            text: item.text,
            ts: item.ts ?? 0,
        };
    }

    _trim() {
        if (this._items.length <= this._limit)
            return false;
        const dropped = this._items.splice(this._limit);
        this._dropImages(dropped);
        return true;
    }

    /* An image file is shared by every entry with the same hash, so it only
     * goes when the last of them does. */
    _dropImages(entries) {
        for (const entry of entries) {
            if (entry.type !== 'image')
                continue;
            if (this._items.some(item => item.hash === entry.hash))
                continue;
            deleteQuietly(entry.path);
            if (entry.thumbPath)
                deleteQuietly(entry.thumbPath);
        }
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

        this._items.unshift({
            id: newId('h'),
            type: 'text',
            text,
            ts: GLib.get_real_time(),
        });
        this._trim();
        this._changed();
        return true;
    }

    /* Stores the bytes under their own checksum, so copying the same picture
     * twice reuses one file instead of filling the disk. */
    addImage(bytes, mimetype) {
        const extension = imageExtension(mimetype);
        if (!extension || !bytes || bytes.get_size() === 0)
            return false;

        const hash = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
        const existing = this._items.findIndex(item => item.hash === hash);
        if (existing === 0) {
            this._items[0].ts = GLib.get_real_time();
            return false;
        }

        if (existing > 0) {
            const [entry] = this._items.splice(existing, 1);
            entry.ts = GLib.get_real_time();
            this._items.unshift(entry);
            this._changed();
            return true;
        }

        GLib.mkdir_with_parents(IMAGE_DIR, 0o700);
        const path = GLib.build_filenamev([IMAGE_DIR, `${hash}.${extension}`]);
        const thumbPath = thumbnailPath(hash);
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
            try {
                Gio.File.new_for_path(path).replace_contents(
                    bytes.get_data(), null, false,
                    Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            } catch (e) {
                logError(e, 'Clipix: could not store a clipboard image');
                return false;
            }
        }

        const hasThumbnail = GLib.file_test(thumbPath, GLib.FileTest.EXISTS) ||
            writeThumbnail(bytes, thumbPath);

        this._items.unshift({
            id: newId('h'),
            type: 'image',
            hash,
            path,
            thumbPath: hasThumbnail ? thumbPath : null,
            mimetype,
            ts: GLib.get_real_time(),
        });
        this._trim();
        this._changed();
        return true;
    }

    /* Drops image entries whose file has gone missing underneath us. */
    clearMissing() {
        const before = this._items.length;
        this._items = this._items.filter(item =>
            item.type !== 'image' || GLib.file_test(item.path, GLib.FileTest.EXISTS));
        if (this._items.length !== before)
            this._changed();
    }

    clear() {
        if (this._items.length === 0)
            return;
        const dropped = this._items;
        this._items = [];
        this._dropImages(dropped);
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

    async load() {
        const raw = await readJson(this._path, null);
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
        writeJson(this._path, this._folders, true);
    }

    static defaultFolders() {
        return [{
            id: newId('f'),
            name: 'Snippets',
            enabled: true,
            snippets: [{
                id: newId('s'),
                name: 'Example',
                text: 'Add your own snippets in Clipix preferences.',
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
            this.load()
                .then(() => onChanged?.(this))
                .catch(e => logError(e, 'Clipix: could not reload the snippets'));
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
