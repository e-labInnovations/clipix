/* A minimal yes/no dialog, used before throwing the history away. */

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

export const ConfirmDialog = GObject.registerClass(
class ConfirmDialog extends ModalDialog.ModalDialog {
    constructor(title, body, confirmLabel, onConfirm) {
        super({styleClass: 'clipix-confirm-dialog'});

        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'clipix-confirm-content',
            x_expand: true,
        });
        content.add_child(new St.Label({
            text: title,
            style_class: 'clipix-confirm-title',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        content.add_child(new St.Label({
            text: body,
            style_class: 'clipix-confirm-body',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        this.contentLayout.add_child(content);

        this.addButton({
            label: _('Cancel'),
            key: Clutter.KEY_Escape,
            action: () => this.close(),
        });
        this.addButton({
            label: confirmLabel,
            default: true,
            action: () => {
                this.close();
                onConfirm();
            },
        });
    }
});
