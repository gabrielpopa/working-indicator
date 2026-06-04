# Working Indicator

A macOS menu bar spinner that shows when Copilot CLI (or other tools) are actively working.

- **Idle:** `●` (dot)
- **Active:** `◐ ◓ ◑ ◒` (spinning)

## Architecture

```
┌─────────────────┐     Unix Socket      ┌────────────────────┐
│ Copilot CLI Ext │ ──────────────────►  │ Menu Bar App       │
│ (extension.mjs) │  /tmp/working-       │ (Swift, no dock)   │
└─────────────────┘  indicator.sock      └────────────────────┘
                                                  ▲
┌─────────────────┐                               │
│ indicator CLI   │ ──────────────────────────────┘
│ (any harness)   │
└─────────────────┘
```

## Prerequisites

- macOS 13+ (Ventura or later)
- Xcode installed (Command Line Tools alone won't work due to a SwiftPM linker issue)

## Install

### 1. Build the menu bar app

```bash
cd WorkingIndicator
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer swift build -c release
```

The binary will be at `WorkingIndicator/.build/release/WorkingIndicator`.

### 2. Install the Copilot CLI extension

```bash
mkdir -p ~/.copilot/extensions/working-indicator
cp copilot-extension/extension.mjs ~/.copilot/extensions/working-indicator/extension.mjs
```

Then restart your Copilot CLI session (or run `/clear`) to load the extension.

> **Note:** Symlinks are not followed during extension discovery — you must copy the file.

### 3. (Optional) Add CLI helper to PATH

```bash
ln -s "$(pwd)/indicator" /usr/local/bin/indicator
```

### 4. Install the pi extension (optional)

#### Global (all projects)

```bash
cp pi-extension/index.ts ~/.pi/agent/extensions/working-indicator.ts
```

#### Project-local

```bash
mkdir -p .pi/extensions
cp pi-extension/index.ts .pi/extensions/working-indicator.ts
```

Then restart pi (or run `/reload`). The extension adds:
- **Automatic spin** — starts when pi is working, stops when idle
- **Waiting state** — shows `❓` when pi blocks on user input tools (`ask_question` / `ask_user`)
- **Footer status** — `◐ active` / `● idle` / `❓ waiting` in pi's footer
- **User command** — `/indicator` to query status
- **LLM tool** — model can manually call `indicator` for start/stop/status

## Run

### Start the menu bar app

```bash
WorkingIndicator/.build/release/WorkingIndicator &
```

A `●` dot appears in your menu bar. Right-click it to quit.

### Auto-start on login

Create a Launch Agent so it starts automatically:

```bash
cat > ~/Library/LaunchAgents/com.working-indicator.plist << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.working-indicator</string>
    <key>ProgramArguments</key>
    <array>
        <string>$(cd WorkingIndicator && pwd)/.build/release/WorkingIndicator</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
</dict>
</plist>
EOF

launchctl load ~/Library/LaunchAgents/com.working-indicator.plist
```

To stop: `launchctl unload ~/Library/LaunchAgents/com.working-indicator.plist`

## Usage

### Automatic (Copilot CLI)

Once the extension is installed, the indicator automatically spins whenever Copilot is thinking or running tools, and stops when it goes idle. No manual action needed.

### Manual (any tool/script)

```bash
./indicator start    # spinner activates
./indicator stop     # back to dot
./indicator status   # check current state
```

Use `INDICATOR_CLIENT_ID` to identify different workers:

```bash
INDICATOR_CLIENT_ID="my-build" ./indicator start
# ... do work ...
INDICATOR_CLIENT_ID="my-build" ./indicator stop
```

The spinner stays active as long as **any** client is registered (supports multiple concurrent workers).

### Integrating other tools

Any process can control the indicator by connecting to the Unix socket at `/tmp/working-indicator.sock` and sending newline-delimited JSON:

```python
import socket, json

def indicator(action, client="my-tool"):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.connect("/tmp/working-indicator.sock")
    s.sendall((json.dumps({"action": action, "client": client}) + "\n").encode())
    resp = json.loads(s.recv(1024).decode())
    s.close()
    return resp

indicator("start")   # begin spinning
indicator("stop")    # stop spinning
indicator("status")  # check state
```

## Protocol Reference

Socket: `/tmp/working-indicator.sock` — newline-delimited JSON.

| Message | Response |
|---------|----------|
| `{"action":"start","client":"id"}` | `{"ok":true,"active":true,"clientCount":N}` |
| `{"action":"stop","client":"id"}` | `{"ok":true,"active":false,"clientCount":N}` |
| `{"action":"stop_all"}` | `{"ok":true,"active":false,"clientCount":0}` |
| `{"action":"status"}` | `{"active":true/false,"clients":["..."]}` |

## Uninstall

```bash
# Stop the app
launchctl unload ~/Library/LaunchAgents/com.working-indicator.plist
rm ~/Library/LaunchAgents/com.working-indicator.plist

# Remove the extensions
rm -rf ~/.copilot/extensions/working-indicator
rm -f ~/.pi/agent/extensions/working-indicator.ts
rm -rf .pi/extensions/working-indicator.ts

# Remove the socket
rm -f /tmp/working-indicator.sock
```
