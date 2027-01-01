import { changeAiSettings, getAiSettings } from '../ai/aiSettingsStore';
import type { AiSettings } from '../ai/types';
import { getAppConfig } from '../appConfigStore';
import { ChatSwitchPatch, chatReadiness, describeChatChanges, mergeChatSwitches } from '../chat/adminChatSettings';
import { chatEnvFor } from '../chat/orgAiKeys';
import { runAsOrg } from '../tenant/context';
import type { ChatProblem } from '../chat/user/providers';
import type { ChatModuleSwitches } from '../chat/screens';

// Platform → Organizations → Chatbot: the staff chatbot's on/off switch and
// modules for ONE organization. The same settings as that organization's own
// Admin > AI > Chatbot, read and saved as that organization (runAsOrg).
//
// Only these two. Approving an AI provider sends the organization's data
// outside, so that decision, and the limits, stay with its own admins; a
// request naming them is refused (strict schema).
export const OrgChatPatch = ChatSwitchPatch.pick({ userEnabled: true, modules: true }).refine((p) => p.userEnabled !== undefined || p.modules !== undefined);
export type OrgChatPatch = Pick<ChatSwitchPatch, 'userEnabled' | 'modules'>;

export interface OrgChat {
  enabled: boolean;
  modules: ChatModuleSwitches;
  /** Staff see the chat button. */
  buttonShown: boolean;
  /** Answers come from the built-in search, without AI. */
  builtIn: boolean;
  problems: ChatProblem[];
}

const view = async (orgId: string, ai: AiSettings): Promise<OrgChat> => {
  const { buttonShown, builtIn, problems } = chatReadiness(ai, (await chatEnvFor(orgId)).env);
  return { enabled: ai.chat.userEnabled, modules: ai.chat.modules, buttonShown, builtIn, problems };
};

export function loadOrgChat(orgId: string): Promise<OrgChat> {
  return runAsOrg(orgId, async () => view(orgId, await getAiSettings()));
}

/** `changes`: one line per switch that really changed, for the audit log. */
export function changeOrgChat(orgId: string, patch: OrgChatPatch): Promise<{ chat: OrgChat; changes: string[] }> {
  return runAsOrg(orgId, async () => {
    await getAppConfig(); // creates the organization's settings row if it has none yet
    const { before, after } = await changeAiSettings((ai) => ({ chat: mergeChatSwitches(ai.chat, patch) }));
    return { chat: await view(orgId, after), changes: describeChatChanges(before.chat, after.chat) };
  });
}
