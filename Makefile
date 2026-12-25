SHELL := /bin/bash
.DEFAULT_GOAL := build

VERSION := $(shell sed -n 's/^version = "\(.*\)"/\1/p' crates/tracer-cli/Cargo.toml)
PLATFORM := $(shell uname -s | tr A-Z a-z)-$(shell uname -m)
WEB_PKG := svgforge-web-$(VERSION).tar.gz
CLI_PKG := svgforge-cli-$(VERSION)-$(PLATFORM).tar.gz

# Load nvm when npm is not already on PATH.
NODE_ENV := command -v npm >/dev/null || source "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh"
NPM := $(NODE_ENV) && npm --prefix web

.PHONY: help build cli wasm web run preview test e2e package clean distclean

help:
	@echo "make build      CLI into bin/ and web app into dist/web/"
	@echo "make cli        native binary into bin/svgforge"
	@echo "make wasm       WASM module into web/src/wasm/"
	@echo "make web        web app into dist/web/"
	@echo "make run        dev server"
	@echo "make preview    serve the production web build"
	@echo "make test       cargo tests"
	@echo "make e2e        browser tests (needs Google Chrome)"
	@echo "make package    archives into dist/"
	@echo "make clean      remove build output"
	@echo "make distclean  clean, plus web/node_modules"

build: cli web

cli:
	cargo build --release -p tracer-cli
	mkdir -p bin
	cp target/release/svgforge bin/

web/node_modules: web/package.json
	$(NPM) install
	@touch $@

wasm:
	wasm-pack build crates/tracer-wasm --target web --release --out-dir ../../web/src/wasm

web: wasm web/node_modules
	$(NPM) run build -- --outDir ../dist/web --emptyOutDir

run: wasm web/node_modules
	$(NPM) run dev

preview: web
	$(NPM) run preview -- --outDir ../dist/web

test:
	cargo test

e2e: wasm web/node_modules
	$(NPM) run e2e

package: build
	tar -czf dist/$(WEB_PKG) -C dist/web .
	tar -czf dist/$(CLI_PKG) -C bin svgforge
	cd dist && sha256sum $(WEB_PKG) $(CLI_PKG) > SHA256SUMS

clean:
	cargo clean
	rm -rf bin dist web/dist web/src/wasm

distclean: clean
	rm -rf web/node_modules
