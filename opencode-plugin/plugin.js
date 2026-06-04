import { connect } from "node:net";

const SOCKET_PATH = "/tmp/working-indicator.sock";
const clientId = `opencode-${process.pid}-${Date.now()}`;
let currentState = "idle";


function sendMessage(action) {
    return new Promise((resolve) => {
        const socket = connect(SOCKET_PATH, () => {
            const msg = JSON.stringify({ action, client: clientId }) + "\n";
            socket.write(msg);
        });
        socket.on("data", (data) => {
            try {
                resolve(JSON.parse(data.toString().trim()));
            } catch {
                resolve(null);
            }
            socket.end();
        });
        socket.on("error", () => {
            resolve(null);
        });
        setTimeout(() => {
            socket.end();
            resolve(null);
        }, 1000);
    });
}

function signalState(newState) {
    if (newState !== currentState) {
        currentState = newState;
        const action =
            newState === "active" ? "start" :
            newState === "waiting" ? "waiting" : "stop";
        sendMessage(action);
    }
}

export const WorkingIndicatorPlugin = async ({ client }) => {
    await client.app.log({
        body: {
            service: "working-indicator",
            level: "info",
            message: "Working indicator plugin loaded",
        },
    });

    return {
        event: async ({ event }) => {
            const type = event.type;

            // session.status is the main signal — OpenCode fires it with
            // status.type: "busy" | "idle" | "paused" | "aborted" etc.
            if (type === "session.status") {
                const statusType = event?.properties?.status?.type
                    || event?.detail?.status?.type
                    || (typeof event === "object" && event.status ? event.status.type : null);
                if (statusType === "busy") {
                    signalState("active");
                } else if (statusType === "idle") {
                    signalState("idle");
                }
                return;
            }

            if (type === "session.idle") {
                signalState("idle");
            }
        },
    };
};