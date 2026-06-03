import { joinSession } from "@github/copilot-sdk/extension";
import { connect } from "node:net";
import { appendFileSync } from "node:fs";

const SOCKET_PATH = "/tmp/working-indicator.sock";
let clientId = `copilot-${process.pid}-${Date.now()}`;
let currentState = "idle"; // idle, active, waiting
const LOG = "/tmp/working-indicator-ext.log";

function log(msg) {
    appendFileSync(LOG, `[${new Date().toISOString()}] ${msg}\n`);
}

function sendMessage(action) {
    return new Promise((resolve) => {
        const client = connect(SOCKET_PATH, () => {
            const msg = JSON.stringify({ action, client: clientId }) + "\n";
            client.write(msg);
        });
        client.on("data", (data) => {
            try {
                resolve(JSON.parse(data.toString().trim()));
            } catch {
                resolve(null);
            }
            client.end();
        });
        client.on("error", (err) => {
            log(`socket error: ${err.message}`);
            resolve(null);
        });
        setTimeout(() => {
            client.end();
            resolve(null);
        }, 1000);
    });
}

function signalState(newState) {
    if (newState !== currentState) {
        log(`state: ${currentState} -> ${newState}`);
        currentState = newState;
        sendMessage(newState === "active" ? "start" : newState === "waiting" ? "waiting" : "stop");
    }
}

const session = await joinSession({
    hooks: {
        onSessionEnd: async () => {
            log("hook: onSessionEnd");
            currentState = "idle";
            await sendMessage("stop");
        },
    },
    tools: [
        {
            name: "working_indicator",
            description: "Manually control the working indicator (start/stop/status)",
            parameters: {
                type: "object",
                properties: {
                    action: {
                        type: "string",
                        enum: ["start", "stop", "waiting", "status"],
                        description: "Action to perform",
                    },
                },
                required: ["action"],
            },
            handler: async (args) => {
                const result = await sendMessage(args.action);
                return result ? JSON.stringify(result) : "Failed to connect to indicator";
            },
        },
    ],
});

log("extension started, listening for events");

// Active when assistant starts working
session.on("assistant.turn_start", () => signalState("active"));

// Waiting when session goes idle (assistant done, user's turn)
session.on("session.idle", () => signalState("idle"));

// Detect tools that block on user input
session.on("tool.execution_start", (event) => {
    const toolName = event.data?.toolName || "";
    log(`tool.start: ${toolName}`);
    if (toolName === "ask_user" || toolName === "working_indicator") {
        signalState("waiting");
    }
});

// When a tool completes and it was ask_user, user responded — back to active
session.on("tool.execution_complete", (event) => {
    const toolName = event.data?.toolName || "";
    log(`tool.complete: ${toolName}`);
    if (toolName === "ask_user") {
        signalState("active");
    }
});

// Also detect permission requests
session.on("permission.requested", () => signalState("waiting"));

// When assistant finishes its final response (no more tool calls), go to waiting
session.on("assistant.turn_end", () => {
    log("turn_end");
});
