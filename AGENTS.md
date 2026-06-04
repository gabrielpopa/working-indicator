# AGENTS.md

## Project overview

macOS menu bar spinner with four parts:
- **WorkingIndicator/** — Swift AppKit menu bar app, built via SwiftPM
- **copilot-extension/** — Copilot CLI extension (`extension.mjs`) that signals state changes
- **opencode-plugin/** — OpenCode plugin (`plugin.js`) that signals state changes
- **indicator** — bash CLI helper for manual control

Communication happens over a Unix socket at `/tmp/working-indicator.sock` using newline-delimited JSON.

## Architecture

Three app states: `idle` (●), `active` (◐◓◑◒ spinning), `waiting` (❓).

```
copilot-extension/extension.mjs ──> /tmp/working-indicator.sock ──> WorkingIndicator (menu bar)
opencode-plugin/plugin.js        ───────────────────────────────────^
indicator (bash CLI)              ───────────────────────────────────^
```

Key source files:
- `WorkingIndicator/Sources/WorkingIndicator/main.swift` — entry point, wires up `StatusBarController` + `SocketServer`
- `WorkingIndicator/Sources/WorkingIndicator/SocketServer.swift` — Unix socket server, client tracking, state machine
- `WorkingIndicator/Sources/WorkingIndicator/StatusBarController.swift` — menu bar item, animation loop

## Building

**Xcode is required** — Command Line Tools alone will fail due to a SwiftPM linker bug on macOS.

```bash
cd WorkingIndicator
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer swift build -c release
```

Binary lands at `WorkingIndicator/.build/release/WorkingIndicator`.

Swift tools version is 6.0. Minimum deployment target: macOS 13 (Ventura).

## Socket protocol

Connect to `/tmp/working-indicator.sock`, send newline-terminated JSON:

| Request | Response |
|---------|----------|
| `{"action":"start","client":"id"}` | `{"ok":true,"state":"active","clientCount":N}` |
| `{"action":"stop","client":"id"}` | `{"ok":true,"state":"idle","clientCount":N}` |
| `{"action":"waiting","client":"id"}` | `{"ok":true,"state":"waiting","clientCount":N}` |
| `{"action":"stop_all"}` | `{"ok":true,"state":"idle","clientCount":0}` |
| `{"action":"status"}` | `{"state":"...","clients":[...],"waitingClients":[...]}` |

Clients are tracked by ID. State is `active` if any client is registered, `waiting` if only waiting-clients exist, otherwise `idle`.

## Extension installation

The copilot-extension **must be copied** to `~/.copilot/extensions/working-indicator/extension.mjs`. Symlinks are silently ignored by Copilot's extension discovery.

The opencode-plugin loads from `.opencode/plugins/plugin.js` (project) or `~/.config/opencode/plugins/plugin.js` (global). Copy or symlink `opencode-plugin/plugin.js` to either location.

## Conventions

- No tests, no linter, no CI configured.
- No Swift package dependencies — only Foundation + AppKit.
- The app runs headless (`.accessory` activation policy, no dock icon). Right-click menu bar item → Quit is the only exit path.
- `main.swift` uses `@MainActor` for the state callback from `SocketServer`; all AppKit interaction is on the main thread.
- Socket accept loop and connection handling run on `DispatchQueue.global(qos: .utility)`.
- State transitions from socket thread to main thread use `DispatchQueue.main.async`.
