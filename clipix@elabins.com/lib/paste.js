/* Synthesises the paste shortcut for the focused window.
 *
 * Clutter's virtual input device works on both Wayland and X11, which a
 * helper like xdotool would not.
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

/* The menu has to finish closing and hand keyboard focus back to the
 * application before the keystroke lands. */
const FOCUS_SETTLE_MS = 80;

let pendingId = 0;

const TERMINALS = new Set([
    'org.gnome.terminal', 'gnome-terminal', 'gnome-terminal-server',
    'org.gnome.ptyxis', 'ptyxis', 'org.gnome.console', 'kgx',
    'terminator', 'tilix', 'com.gexperts.tilix', 'xfce4-terminal',
    'mate-terminal', 'konsole', 'org.kde.konsole', 'kitty', 'alacritty',
    'ghostty', 'com.mitchellh.ghostty', 'wezterm', 'org.wezfurlong.wezterm',
]);

function tapPaste() {
    const target = global.display.get_focus_window();
    if (!target)
        return;
    const shift = [target.get_gtk_application_id(), target.get_wm_class()]
        .some(id => TERMINALS.has(id?.toLowerCase()));
    const seat = Clutter.get_default_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const time = GLib.get_monotonic_time();

    keyboard.notify_keyval(time, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    if (shift)
        keyboard.notify_keyval(time, Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(time, Clutter.KEY_v, Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(time, Clutter.KEY_v, Clutter.KeyState.RELEASED);
    if (shift)
        keyboard.notify_keyval(time, Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
    keyboard.notify_keyval(time, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

export function pasteToFocused() {
    cancelPendingPaste();
    pendingId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOCUS_SETTLE_MS, () => {
        pendingId = 0;
        try {
            tapPaste();
        } catch (e) {
            logError(e, 'Clipix: could not synthesise a paste');
        }
        return GLib.SOURCE_REMOVE;
    });
}

export function cancelPendingPaste() {
    if (pendingId) {
        GLib.Source.remove(pendingId);
        pendingId = 0;
    }
}
