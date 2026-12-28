// What approving a provider means, shown before the approval is saved and safe
// to import in the browser. Keep it true: if a chat tool starts returning a new
// kind of field, add it here.

export const CHAT_PROVIDER_LABEL = { anthropic: 'Anthropic', openai: 'OpenAI' } as const;
export type ChatProviderKey = keyof typeof CHAT_PROVIDER_LABEL;
export type ChatUse = 'staff' | 'public';

export function approvalNotice(provider: ChatProviderKey, use: ChatUse): string {
  const name = CHAT_PROVIDER_LABEL[provider];
  return use === 'staff'
    ? `Real MatrixIQ data will be sent to ${name} when staff use the chatbot: what they type, exactly as typed; earlier messages in the same chat; their name; and the records it looks up for them from every module that is switched on under Chatbot. Depending on the modules, that includes tasks, leads, customer, partner, vendor and staff names, companies, notes, remarks, project values, quotation values, purchase orders, expenses, reimbursements, travel and payments. Bank, PAN and GST details, addresses and cost prices are never sent. Phone numbers and emails found inside records are hidden first. Those the user types are not.`
    : `When AI answers are switched on for the website, what visitors type will be sent to ${name}, with the text already published on the website. Phone numbers and emails they type are hidden first; names and anything else are not. No MatrixIQ records are sent.`;
}
