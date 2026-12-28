'use client';

import { useEffect } from 'react';
import type { AgentTool } from '@/lib/publicSite/agentTools';

// WebMCP: offers the read-only website tools to an AI agent running in the
// visitor's browser. Browsers without WebMCP ignore it. The API was renamed
// while being standardised, so both forms are supported: window.toolManager
// (current draft) and modelContext (earlier browsers and checkers).
// https://webmachinelearning.github.io/webmcp/

type Register = { registerTool?: (tool: unknown, options?: { signal: AbortSignal }) => unknown };

async function read(tool: AgentTool, input: unknown): Promise<string> {
  const page = tool.page((input ?? {}) as Record<string, unknown>);
  if (!page) throw new Error('That input is not valid for this tool.');
  const res = await fetch(`/api/public/markdown${page === '/' ? '' : page}`);
  if (!res.ok) throw new Error('Could not read the page. Please try again.');
  return res.text();
}

export default function WebMcpTools() {
  useEffect(() => {
    const toolManager = (window as unknown as { toolManager?: Register }).toolManager;
    const modelContext =
      (navigator as unknown as { modelContext?: Register }).modelContext ?? (document as unknown as { modelContext?: Register }).modelContext;
    if (!toolManager?.registerTool && !modelContext?.registerTool) return;
    const removal = new AbortController();

    const register = async (tool: AgentTool) => {
      const { name, title, description, inputSchema } = tool;
      if (toolManager?.registerTool) {
        const outputSchema = { type: 'object', properties: { markdown: { type: 'string' } }, required: ['markdown'] };
        await toolManager.registerTool(
          {
            name,
            naturalLanguageProperties: { title, description, inputSchema, outputSchema, annotations: { effectHint: 'none' } },
            execute: async (input: unknown) => ({ markdown: await read(tool, input) })
          },
          { signal: removal.signal }
        );
      } else if (modelContext?.registerTool) {
        await modelContext.registerTool(
          {
            name,
            title,
            description,
            inputSchema,
            annotations: { readOnlyHint: true },
            execute: async (input: unknown) => ({ content: [{ type: 'text', text: await read(tool, input) }] })
          },
          { signal: removal.signal }
        );
      }
    };
    // A browser that refuses a tool must not affect the page.
    void import('@/lib/publicSite/agentTools')
      .then(({ AGENT_TOOLS }) => {
        if (!removal.signal.aborted) AGENT_TOOLS.forEach((tool) => void register(tool).catch(() => {}));
      })
      .catch(() => {});
    return () => removal.abort();
  }, []);
  return null;
}
