// Stored message limits (must match the CHECK in migration 20270102100000).
export const USER_MESSAGE_MAX = 2000;
export const ASSISTANT_MESSAGE_MAX = 12000;

/** Clip an assistant answer before saving; a clipped answer is marked incomplete. */
export function clipAssistantAnswer(text: string): { content: string; clipped: boolean } {
  if (text.length <= ASSISTANT_MESSAGE_MAX) return { content: text, clipped: false };
  return { content: text.slice(0, ASSISTANT_MESSAGE_MAX - 1) + '…', clipped: true };
}

/** User input over the limit is rejected at the route (Zod), never silently clipped. */
export function userMessageTooLong(text: string): boolean {
  return text.length > USER_MESSAGE_MAX;
}
