/** stdio MCP server that exposes the office to Antigravity. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { callTool, listTools } from '../desk/tools.js';

declare const PLUGIN_VERSION: string;

const server = new Server({ name: 'ai-office', version: PLUGIN_VERSION }, { capabilities: { tools: {} } });

// The project comes from the stamp on each call: a plugin server's cwd is not it.
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(process.cwd()) as never }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const result = await callTool(request.params.name, request.params.arguments);
    return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError };
  } catch (error) {
    return { content: [{ type: 'text' as const, text: `AI-OFFICE error: ${(error as Error).message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
