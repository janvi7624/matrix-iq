import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// The chatbot's real-AI test. Not part of `npm test`: see scripts/chat-eval/README.md.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: { environment: 'node', include: ['scripts/chat-eval/run.eval.ts'], setupFiles: ['scripts/chat-eval/guard.ts'], testTimeout: 0, hookTimeout: 0 }
});
