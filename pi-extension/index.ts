import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { StringEnum } from "@earendil-works/pi-ai";
import { connect } from "node:net";

const SOCKET_PATH = "/tmp/working-indicator.sock";
const CLIENT_ID = `pi-${process.pid}`;

// Only activate on macOS
const isMacOs = process.platform === "darwin";

/**
 * Send a message to the Working Indicator and return the parsed response.
 * Returns null if the socket is unreachable.
 */
function indicator(action: string, client = CLIENT_ID): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const sock = connect(SOCKET_PATH, () => {
      sock.write(JSON.stringify({ action, client }) + "\n");
    });

    const timeout = setTimeout(() => {
      sock.destroy();
      resolve(null);
    }, 1000);

    sock.on("data", (data: Buffer) => {
      clearTimeout(timeout);
      try {
        resolve(JSON.parse(data.toString().trim()));
      } catch {
        resolve(null);
      }
      sock.end();
    });

    sock.on("error", () => {
      clearTimeout(timeout);
      sock.destroy();
      resolve(null);
    });
  });
}

// Track our own registration state so we only send what's needed
let registered = false;       // has pi sent "start" and not yet "stop"?
let localState: "idle" | "active" | "waiting" = "idle";

export default function (pi: ExtensionAPI) {
  if (!isMacOs) {
    // Silently skip on non-macOS platforms
    return;
  }

  // --- Check health on session start ---
  pi.on("session_start", async (_event, ctx) => {
    const status = await indicator("status");
    if (status && typeof (status as any).state === "string") {
      localState = (status as any).state;
    }
    updateStatus(ctx);
  });

  // --- Always deregister on shutdown ---
  pi.on("session_shutdown", async () => {
    if (registered) {
      await indicator("stop");
      registered = false;
      localState = "idle";
    }
  });

  // --- Agent work lifecycle ---
  pi.on("agent_start", async (_event, _ctx) => {
    if (!registered) {
      const result = await indicator("start");
      if (result && result.ok) {
        registered = true;
        localState = "active";
      } else {
        // Optimistic — indicator may not be running
        registered = true;
        localState = "active";
      }
    }
  });

  pi.on("agent_end", async (_event, ctx) => {
    if (registered) {
      const result = await indicator("stop");
      registered = false;
      if (result) {
        localState = ((result as any).state ?? "idle") as "idle" | "active" | "waiting";
      } else {
        localState = "idle";
      }
    }
    updateStatus(ctx);
  });

  // --- Detect user-blocking tools during a turn → waiting ---
  pi.on("tool_execution_start", async (event, _ctx) => {
    if (["ask_question", "ask_user"].includes(event.toolName)) {
      const result = await indicator("waiting");
      if (result && result.ok) {
        localState = "waiting";
      }
    }
  });

  pi.on("tool_execution_end", async (event, _ctx) => {
    if (["ask_question", "ask_user"].includes(event.toolName)) {
      localState = "active";
    }
  });

  pi.on("turn_start", async (_event, ctx) => {
    localState = "active";
    updateStatus(ctx);
  });

  pi.on("turn_end", async (_event, ctx) => {
    // Keep status in sync; agent_end handles the actual stop
    updateStatus(ctx);
  });

  // --- /indicator command ---
  pi.registerCommand("indicator", {
    description: "Check the macOS Working Indicator status",
    handler: async (_args, ctx) => {
      const status = await indicator("status");
      if (status) {
        const state: string = (status as any).state ?? "unknown";
        const count: number = (status as any).clientCount ?? 0;
        ctx.ui.notify(`Indicator: ${stateIcon(state)} ${state} (${count} client${count !== 1 ? "s" : ""})`, "info");
      } else {
        ctx.ui.notify("Indicator app is not running", "warning");
      }
    },
  });

  // --- LLM tool for manual control ---
  pi.registerTool({
    name: "indicator",
    label: "Working Indicator",
    description:
      "Control the macOS Working Indicator menu bar spinner. " +
      "Actions: start (show spinning), stop (hide spinner), status (query state).",
    promptSnippet: "Control the macOS working indicator spinner",
    parameters: Type.Object({
      action: StringEnum(["start", "stop", "status"] as const),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      switch (params.action) {
        case "start":
        case "stop": {
          const result = await indicator(params.action);
          return {
            content: [{
              type: "text",
              text: result !== null
                ? `Indicator ${params.action} successful. State: ${JSON.stringify(result)}`
                : "Indicator app may not be running.",
            }],
            details: {},
          };
        }
        case "status": {
          const result = await indicator("status");
          return {
            content: [{
              type: "text",
              text: result !== null ? JSON.stringify(result) : "Indicator app is not running.",
            }],
            details: {},
          };
        }
      }
    },
  });

  // --- Footer status line ---
  function updateStatus(ctx: any): void {
    ctx.ui.setStatus("indicator", stateIcon(localState) + " " + localState);
  }
}

function stateIcon(state: string): string {
  switch (state) {
    case "active":
      return "◐";
    case "waiting":
      return "❓";
    default:
      return "●";
  }
}
