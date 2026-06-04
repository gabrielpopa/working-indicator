# Making Plugins for the Working Indicator

This document explains how external tools (harnesses, extensions, scripts) can control the macOS Working Indicator by sending events over its Unix socket API.

## Prerequisites

1. The **WorkingIndicator** menu bar app must be running and listening on its socket.

   ```bash
   WorkingIndicator/.build/release/WorkingIndicator &
   ```

   Verify it's ready:

   ```bash
   ls -la /tmp/working-indicator.sock
   ```

2. The socket path is **`/tmp/working-indicator.sock`**.

---

## Protocol Overview

| Aspect          | Detail                                        |
|-----------------|-----------------------------------------------|
| Transport       | Unix domain socket (`AF_UNIX`, `SOCK_STREAM`) |
| Socket path     | `/tmp/working-indicator.sock`                  |
| Wire format     | Newline-delimited JSON (one JSON object per line, terminated with `\n`) |
| Request         | `{"action": "...", "client": "..."}`  + `\n`  |
| Response        | `{"ok": true, "state": "...", "clientCount": N}` + `\n` |

The server accepts one or more JSON messages per connection and replies to each individually. The connection is short-lived — clients typically send one message, read the response, and disconnect.

---

## The `client` Field

Every `start`, `stop`, and `waiting` action **should** include a `"client"` string. This identifies the sender and enables reference counting:

- Calling `{"action":"start","client":"my-tool"}` registers `my-tool` as an active worker.
- Calling `{"action":"stop","client":"my-tool"}` deregisters it.

The spinner is visible as long as **at least one client** is registered. Multiple tools can register independently.

If `"client"` is omitted, the action is ignored (no client to track).

**Convention:** Set `INDICATOR_CLIENT_ID` as an environment variable and read it in your script or tool so users can override the default name.

---

## Actions

### `start` — Begin spinning

Tell the indicator that a worker is doing something.

**Request:**
```json
{"action": "start", "client": "my-tool"}
```

**Response:**
```json
{"ok": true, "state": "active", "clientCount": 1}
```

**Visual result:** The menu bar icon shows a spinning animation (`◐ ◓ ◑ ◒`).

### `stop` — Stop spinning

Tell the indicator that a worker is done.

**Request:**
```json
{"action": "stop", "client": "my-tool"}
```

**Response:**
```json
{"ok": true, "state": "idle", "clientCount": 0}
```

**Visual result:** If no other clients are registered, the menu bar icon returns to a static dot (`●`).

### `waiting` — Show waiting state

Tell the indicator that the worker is waiting on user input.

**Request:**
```json
{"action": "waiting", "client": "my-tool"}
```

**Response:**
```json
{"ok": true, "state": "waiting", "clientCount": 1}
```

**Visual result:** The menu bar icon shows a question mark (`❓`).

### `stop_all` — Force every client idle

Clears all registered and waiting clients in one shot.

**Request:**
```json
{"action": "stop_all"}
```

**Response:**
```json
{"ok": true, "state": "idle", "clientCount": 0}
```

> **Warning:** Other clients that don't know about this will be out of sync.

### `status` — Query current state

**Request:**
```json
{"action": "status"}
```

**Response:**
```json
{
  "state": "active",
  "active": true,
  "clients": ["my-tool", "other-tool"],
  "waitingClients": []
}
```

---

## States

| State     | Trigger                              | Menu bar icon     |
|-----------|--------------------------------------|--------------------|
| `idle`    | No clients registered                | `●` (static dot)   |
| `active`  | At least one client registered       | `◐ ◓ ◑ ◒` (spin)  |
| `waiting` | At least one client is waiting       | `❓` (question mark)|

State is computed as:
1. If any `clients` set is non-empty → **active**
2. Else if any `waitingClients` set is non-empty → **waiting**
3. Else → **idle**

---

## Example Implementations

### Bash (using `nc`)

```bash
SOCKET="/tmp/working-indicator.sock"
CLIENT="${INDICATOR_CLIENT_ID:-my-tool}"

sendMessage() {
    echo "{\"action\":\"$1\",\"client\":\"$CLIENT\"}" | nc -U "$SOCKET" -w 1
}

sendMessage start   # begin spinning
# ... do work ...
sendMessage stop    # stop spinning
```

### Python

```python
import socket, json

SOCKET = "/tmp/working-indicator.sock"

def indicator(action, client="my-tool"):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.connect(SOCKET)
        msg = json.dumps({"action": action, "client": client}) + "\n"
        s.sendall(msg.encode())
        resp = json.loads(s.recv(1024).decode())
    return resp

indicator("start", client="my-harness")
# ... do work ...
indicator("stop", client="my-harness")
```

### Node.js

```js
import { connect } from "net";

const SOCKET = "/tmp/working-indicator.sock";

function indicator(action, client = "my-tool") {
  return new Promise((resolve, reject) => {
    const sock = connect(SOCKET, () => {
      sock.write(JSON.stringify({ action, client }) + "\n");
    });
    sock.on("data", (data) => {
      resolve(JSON.parse(data.toString().trim()));
    });
    sock.on("error", reject);
    setTimeout(() => { sock.end(); reject(new Error("timeout")); }, 1000);
  });
}

await indicator("start", "my-harness");
// ... do work ...
await indicator("stop", "my-harness");
```

### Rust (`tokio`)

```rust
use tokio::net::UnixStream;
use tokio::io::{AsyncWriteExt, AsyncReadExt};

async fn indicator(action: &str, client: &str) -> Result<String, Box<dyn std::error::Error>> {
    let mut stream = UnixStream::connect("/tmp/working-indicator.sock").await?;
    let msg = format!("{{\"action\":\"{}\",\"client\":\"{}\"}}\n", action, client);
    stream.write_all(msg.as_bytes()).await?;
    let mut buf = Vec::new();
    stream.read_to_end(&mut buf).await?;
    Ok(String::from_utf8(buf)?)
}
```

---

## Lifecycle Pattern for a Harness

A well-behaved plugin should:

1. **On session/tool start:** send `{"action":"start","client":"<id>"}`
2. **On user input needed (optional):** send `{"action":"waiting","client":"<id>"}`
3. **On user responds (optional):** send `{"action":"start","client":"<id>"}`
4. **On session/tool end:** send `{"action":"stop","client":"<id>"}`
5. **On crash/unexpected exit:** the indicator won't know. Optionally register a signal handler or use `trap` (bash) / `atexit` (Python) to send `stop` on exit.

### Bash example with cleanup trap

```bash
#!/bin/bash
SOCKET="/tmp/working-indicator.sock"
CLIENT="${INDICATOR_CLIENT_ID:-my-build}"

cleanup() {
    echo "{\"action\":\"stop\",\"client\":\"$CLIENT\"}" | nc -U "$SOCKET" -w 1 2>/dev/null
}
trap cleanup EXIT

echo "{\"action\":\"start\",\"client\":\"$CLIENT\"}" | nc -U "$SOCKET" -w 1
# ... do actual work ...
```

---

## Error Handling

| Scenario                     | Response                                   |
|------------------------------|---------------------------------------------|
| Missing `action` field       | `{"error": "missing action"}`               |
| Unknown action               | `{"error": "unknown action: foo"}`          |
| Socket doesn't exist         | TCP/Unix connect error (no response)         |
| App not running              | TCP/Unix connect error                     |

Always handle the case where the socket is unreachable — the app may not be installed or running.

---

## See Also

- [`README.md`](./README.md) — Full project documentation
- [`copilot-extension/extension.mjs`](./copilot-extension/extension.mjs) — Reference implementation for a Copilot CLI extension
- [`indicator`](./indicator) — Bash CLI wrapper script (reference client)
