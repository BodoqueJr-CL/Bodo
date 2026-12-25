import { invoke } from "@tauri-apps/api/core";
import type { McpServerInfo } from "../types/music";

export async function startMcpServer(
  port: number,
  requireAuth: boolean,
  token: string | null,
): Promise<McpServerInfo> {
  return invoke<McpServerInfo>("start_mcp_server", {
    port,
    requireAuth,
    token: token && token.trim() ? token.trim() : null,
  });
}

export async function stopMcpServer(): Promise<McpServerInfo> {
  return invoke<McpServerInfo>("stop_mcp_server");
}

export async function getMcpStatus(): Promise<McpServerInfo> {
  return invoke<McpServerInfo>("get_mcp_status");
}

export async function generateMcpToken(): Promise<string> {
  return invoke<string>("generate_mcp_token");
}

export async function updateMcpSnapshot(snapshot: unknown): Promise<void> {
  return invoke<void>("update_mcp_snapshot", { snapshot });
}

export async function mcpCommandResult(
  requestId: string,
  ok: boolean,
  message: string,
  data?: unknown,
): Promise<void> {
  return invoke<void>("mcp_command_result", {
    requestId,
    ok,
    message,
    data: data ?? null,
  });
}
