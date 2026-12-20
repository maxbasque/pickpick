OUT   ?= pickpick
DENO  ?= deno
FLAGS := --allow-net --allow-read --allow-write --allow-env --allow-run --allow-ffi \
         --include src/web/static --include src/db/schema.sql --include src/server_worker.ts --include src/ingest/worker.ts

.PHONY: build mac dev test golden check fmt install uninstall clean

build:
	$(DENO) compile $(FLAGS) --output "$(OUT)" cmd/pickpick.ts

# one macOS architecture; packaging/macos/build-app.sh builds both
mac:
	$(DENO) compile $(FLAGS) --target $(TARGET) --output "$(OUT)" cmd/pickpick.ts

# server only: http://127.0.0.1:7474
dev:
	$(DENO) task dev

test:
	$(DENO) test --allow-all

check:
	$(DENO) check cmd/ src/
	$(DENO) lint
	$(DENO) fmt --check

fmt:
	$(DENO) fmt

# recommendation quality, against the real catalogue on this machine
golden:
	$(DENO) task golden

# Linux, current user only. On macOS use packaging/macos/build-app.sh.
install:
	./packaging/install.sh

uninstall:
	./packaging/uninstall.sh

clean:
	rm -rf pickpick dist
