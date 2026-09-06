UUID = clipix@elabins.com
SRC = $(UUID)
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install uninstall pack check clean

all: schemas

schemas:
	glib-compile-schemas $(SRC)/schemas

check: schemas
	@for f in $(SRC)/*.js $(SRC)/lib/*.js; do \
		gjs -m -c "import('file://$(CURDIR)/$$f').catch(e => { if (!/gi:\/\/|resource:\/\//.test(e.message)) { print(e.message); imports.system.exit(1); } })" \
			>/dev/null || { echo "FAILED: $$f"; exit 1; }; \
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
