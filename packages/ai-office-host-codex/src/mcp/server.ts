/** stdio MCP server that exposes the office to Codex. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { callTool, listTools } from '../office/tools.js';

declare const PLUGIN_VERSION: string;

/** The hooks bundle shipped next to this server: heartbeats carry its hash. */
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'desk.mjs');

const server = new Server({ name: 'ai-office', version: PLUGIN_VERSION }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(process.cwd()) as never }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const result = await callTool(request.params.name, request.params.arguments, { script });
    return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError };
  } catch (error) {
    return { content: [{ type: 'text' as const, text: `AI-OFFICE error: ${(error as Error).message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
