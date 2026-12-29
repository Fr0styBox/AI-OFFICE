/** stdio MCP server that exposes the office to Claude Code. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { callTool, listTools } from '../office/tools.js';

declare const PLUGIN_VERSION: string;

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

const server = new Server({ name: 'ai-office', version: PLUGIN_VERSION }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(projectDir) as never }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const result = await callTool(projectDir, request.params.name, request.params.arguments);
    return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError };
  } catch (error) {
    return { content: [{ type: 'text' as const, text: `AI-OFFICE error: ${(error as Error).message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
