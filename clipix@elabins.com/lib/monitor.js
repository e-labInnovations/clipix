/* Watches the CLIPBOARD selection and reports new text or images.
 *
 * GNOME Shell runs inside the compositor, so it owns the selection and can be
 * notified of changes instead of polling. A polling fallback is kept for the
 * rare case where the selection object is unavailable.
 *
 * Reading the clipboard is the whole point of a clipboard manager, so this is
 * the one place that touches St.Clipboard. What it reads goes to the history
 * in ~/.local/share/clipix and nowhere else: nothing is sent over the
 * network, and the extension opens no sockets. The CLIPBOARD selection only —
 * PRIMARY, the middle-click selection, is left alone.
 */

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {SUPPORTED_IMAGE_TYPES} from './store.js';

const POLL_INTERVAL_MS = 1000;

function checksum(bytes) {
    return GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
}

export class ClipboardMonitor {
    constructor({onText, onImage}) {
        this._onText = onText;
        this._onImage = onImage;
        this._clipboard = St.Clipboard.get_default();
        this._selection = null;
        this._ownerChangedId = 0;
        this._pollId = 0;
        this._last = null;
        /* Set while we write to the clipboard ourselves, so that pasting an
         * entry does not re-enter the history as a fresh clipping. */
        this._suppressed = null;
    }

    start() {
        const selection = global.display?.get_selection?.();
        if (selection) {
            this._selection = selection;
            this._ownerChangedId = selection.connect('owner-changed', (_selection, type) => {
                if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                    this._read();
            });
        } else {
            log('Clipix: selection signals unavailable, falling back to polling');
            this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, POLL_INTERVAL_MS, () => {
                this._read();
                return GLib.SOURCE_CONTINUE;
            });
        }

        /* Pick up whatever is already on the clipboard at enable time. */
        this._read();
    }

    /* Put content on the clipboard without treating it as a new clipping. */
    setText(text) {
        this._suppressed = text;
        this._last = text;
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
    }

    setImage(bytes, mimetype) {
        this._suppressed = checksum(bytes);
        this._last = this._suppressed;
        this._clipboard.set_content(St.ClipboardType.CLIPBOARD, mimetype, bytes);
    }

    _read() {
        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
            if (typeof text === 'string' && text !== '') {
                this._accept(text, () => this._onText(text));
                return;
            }
            this._readImage();
        });
    }

    _readImage() {
        const mimetype = this._offeredImageType();
        if (!mimetype)
            return;

        this._clipboard.get_content(St.ClipboardType.CLIPBOARD, mimetype,
            (_clipboard, bytes) => {
                if (!bytes || bytes.get_size() === 0)
                    return;
                this._accept(checksum(bytes), () => this._onImage(bytes, mimetype));
            });
    }

    /* Which image type the current owner is offering, in our order of
     * preference. */
    _offeredImageType() {
        if (!this._selection)
            return SUPPORTED_IMAGE_TYPES[0];

        const offered = this._selection.get_mimetypes(
            Meta.SelectionType.SELECTION_CLIPBOARD) ?? [];
        return SUPPORTED_IMAGE_TYPES.find(type => offered.includes(type)) ?? null;
    }

    /* Shared gate: skip our own writes and anything we already hold. */
    _accept(token, deliver) {
        if (this._suppressed !== null && token === this._suppressed) {
            this._suppressed = null;
            return;
        }
        this._suppressed = null;

        if (token === this._last)
            return;

        this._last = token;
        deliver();
    }

    destroy() {
        if (this._ownerChangedId) {
            this._selection.disconnect(this._ownerChangedId);
            this._ownerChangedId = 0;
        }
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        this._selection = null;
        this._clipboard = null;
        this._onText = null;
        this._onImage = null;
    }
}
