// What approving a provider means, shown before the approval is saved and safe
// to import in the browser. Keep it true: if a chat tool starts returning a new
// kind of field, add it here.

export const CHAT_PROVIDER_LABEL = { anthropic: 'Anthropic', openai: 'OpenAI' } as const;
export type ChatProviderKey = keyof typeof CHAT_PROVIDER_LABEL;
export type ChatUse = 'staff' | 'public';

export function approvalNotice(provider: ChatProviderKey, use: ChatUse): string {
  const name = CHAT_PROVIDER_LABEL[provider];
  return use === 'staff'
    ? `Real MatrixIQ data will be sent to ${name} when staff use the chatbot: what they type, exactly as typed; earlier messages in the same chat; their name; and the records it looks up for them (tasks, leads, follow-ups and sales projects), including customer and staff names, companies, notes, remarks and project values. Phone numbers and emails found inside records are hidden first. Those the user types are not.`
    : `What website visitors type will be sent to ${name}, exactly as typed. It can include names, phone numbers and emails. Public knowledge entries will be sent too. Public chat is not built yet, so nothing is sent until it is.`;
}
