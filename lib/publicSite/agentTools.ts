import { FEATURE_PAGES } from '../featurePages';

// The read-only tools agents get on the public website, offered two ways:
// in the browser (WebMCP, components/landing/WebMcpTools.tsx) and over HTTP
// (MCP, app/api/public/mcp). Each one returns the Markdown copy of a published
// page. Nothing here signs in, writes, or reads an organization's data.

export interface AgentTool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  /** The public page this call reads, or null when the input is not valid. */
  page: (input: Record<string, unknown>) => string | null;
}

const NO_INPUT = { type: 'object', properties: {}, additionalProperties: false } as const;
const SLUGS = FEATURE_PAGES.map((p) => p.slug);

export const AGENT_TOOLS: AgentTool[] = [
  { name: 'get_overview', title: 'MatrixIQ overview', description: 'What MatrixIQ is, its modules, how work flows and who makes it.', inputSchema: NO_INPUT, page: () => '/' },
  {
    name: 'get_features',
    title: 'MatrixIQ features',
    description: 'List the MatrixIQ feature areas, or give one feature to read its details, users and common questions.',
    inputSchema: { type: 'object', properties: { feature: { type: 'string', enum: SLUGS, description: 'Feature area to read in full. Leave out to list them all.' } }, additionalProperties: false },
    page: ({ feature }) => (feature === undefined ? '/features' : typeof feature === 'string' && SLUGS.includes(feature) ? `/features/${feature}` : null)
  },
  { name: 'get_pricing', title: 'MatrixIQ pricing', description: 'Current MatrixIQ module, user and storage prices in Indian rupees, and billing questions.', inputSchema: NO_INPUT, page: () => '/pricing' },
  { name: 'get_contact_details', title: 'Contact MatrixIQ', description: 'Phone, email and office address of the MatrixIQ team, and how to request a demo.', inputSchema: NO_INPUT, page: () => '/contact' }
];
