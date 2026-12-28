import { SITE } from '../landingContent';
import { AGENT_TOOLS } from './agentTools';

// The public MCP server: JSON-RPC over Streamable HTTP, without sessions or
// streaming (a plain JSON reply to each POST is allowed by the transport).
// Read-only published website text; see ./agentTools.ts.

export const MCP_PATH = '/api/public/mcp';
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const MCP_SERVER = { name: 'com.nantatech.matrix-iq/website', title: 'MatrixIQ website', version: '1.0.0' };
const DESCRIPTION = 'Read-only information about MatrixIQ: overview, features, pricing and contact details.';
const CAPABILITIES = { tools: { listChanged: false } };

/** Anyone may read these from any origin: no cookie or login is ever used. */
export const PUBLIC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version'
};

/** Card at /.well-known/mcp/server-card.json (SEP-1649), which scanners still look for. */
export const WELL_KNOWN_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
  name: MCP_SERVER.name,
  version: MCP_SERVER.version,
  protocolVersion: MCP_PROTOCOL_VERSIONS[0],
  serverInfo: MCP_SERVER,
  description: DESCRIPTION,
  documentationUrl: `${SITE.url}/llms.txt`,
  transport: { type: 'streamable-http', endpoint: `${SITE.url}${MCP_PATH}` },
  capabilities: CAPABILITIES,
  authentication: { required: false, schemes: [] },
  tools: AGENT_TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema }))
};

/** Card at <endpoint>/server-card (SEP-2127, which replaced SEP-1649). */
export const SERVER_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
  ...MCP_SERVER,
  description: DESCRIPTION,
  websiteUrl: SITE.url,
  remotes: [{ type: 'streamable-http', url: `${SITE.url}${MCP_PATH}`, supportedProtocolVersions: MCP_PROTOCOL_VERSIONS }]
};

/** /.well-known/ai-catalog.json: where SEP-2127 clients find the card. */
export const AI_CATALOG = {
  specVersion: '1.0',
  entries: [{ identifier: 'urn:air:matrix-iq.nantatech.com:mcp:website', type: 'application/mcp-server-card+json', url: `${SITE.url}${MCP_PATH}/server-card` }]
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The reply to one JSON-RPC message, or null for a notification (nothing to answer). */
export async function answerMcp(message: unknown, readPage: (path: string) => Promise<string | null>): Promise<Json | null> {
  const fail = (id: unknown, code: number, text: string) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (!isObject(message) || message.jsonrpc !== '2.0') return fail(null, -32600, 'Invalid request');
  const { id, method } = message;
  // A notification has no id; a client's reply has no method. Neither is answered.
  if (id === undefined || (method === undefined && ('result' in message || 'error' in message))) return null;
  if ((typeof id !== 'string' && typeof id !== 'number') || typeof method !== 'string') return fail(null, -32600, 'Invalid request');
  const params = isObject(message.params) ? message.params : {};
  const ok = (result: Json) => ({ jsonrpc: '2.0', id, result });

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return ok({
        protocolVersion: typeof asked === 'string' && MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: CAPABILITIES,
        serverInfo: MCP_SERVER,
        instructions: `${DESCRIPTION} To book a demo, a person fills in the form at ${SITE.url}/request-demo.`
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: AGENT_TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } }))
      });
    case 'tools/call': {
      const tool = AGENT_TOOLS.find((t) => t.name === params.name);
      if (!tool) return fail(id, -32602, 'Unknown tool');
      const path = tool.page(isObject(params.arguments) ? params.arguments : {});
      const text = path && (await readPage(path));
      return ok(text ? { content: [{ type: 'text', text }] } : { content: [{ type: 'text', text: 'That input is not valid for this tool.' }], isError: true });
    }
    default:
      return fail(id, -32601, 'Method not found');
  }
}
