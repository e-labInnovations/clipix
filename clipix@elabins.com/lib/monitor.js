/* Watches the CLIPBOARD selection and reports new text.
 *
 * GNOME Shell runs inside the compositor, so it owns the selection and can be
 * notified of changes instead of polling. A polling fallback is kept for the
 * rare case where the selection object is unavailable.
 */

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

const POLL_INTERVAL_MS = 1000;

export class ClipboardMonitor {
    constructor(onText) {
        this._onText = onText;
        this._clipboard = St.Clipboard.get_default();
        this._selection = null;
        this._ownerChangedId = 0;
        this._pollId = 0;
        this._lastText = null;
        /* Set while we write to the clipboard ourselves, so that pasting an
         * item does not re-enter the history as a fresh clipping. */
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

    /* Put text on the clipboard without treating it as a new clipping. */
    setText(text) {
        this._suppressed = text;
        this._lastText = text;
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
    }

    _read() {
        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
            if (typeof text !== 'string' || text === '')
                return;

            if (this._suppressed !== null && text === this._suppressed) {
                this._suppressed = null;
                return;
            }
            this._suppressed = null;

            if (text === this._lastText)
                return;

            this._lastText = text;
            this._onText(text);
        });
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
    }
}
