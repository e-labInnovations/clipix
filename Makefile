UUID = clipix@elabins.com
SRC = $(UUID)
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install uninstall pack check clean

all: schemas

schemas:
	glib-compile-schemas $(SRC)/schemas

# Parses every module without resolving gi:// and resource:// imports, which
# only exist inside gnome-shell.
check:
	@for f in $(SRC)/*.js $(SRC)/lib/*.js; do \
		node --input-type=module --check < $$f || { echo "FAILED: $$f"; exit 1; }; \
	done
	@echo "syntax OK"

install: schemas
	rm -rf $(INSTALL_DIR)
	mkdir -p $(INSTALL_DIR)
	cp -r $(SRC)/. $(INSTALL_DIR)/
	@echo "installed to $(INSTALL_DIR)"

uninstall:
	rm -rf $(INSTALL_DIR)

pack: schemas
	rm -f $(UUID).shell-extension.zip
	cd $(SRC) && zip -qr ../$(UUID).shell-extension.zip .
	@echo "packed $(UUID).shell-extension.zip"

clean:
	rm -f $(SRC)/schemas/gschemas.compiled $(UUID).shell-extension.zip
