import { defineStore } from "pinia";
import { reactive } from "vue";

/**
 * セッション単位のエージェント状態と「見たら消える」通知バッジ。
 * キーはタブIDではなくsessionIdで、タブの開閉とは独立したライフサイクルを持つ。
 */
export const useAgentStateStore = defineStore("agent-state", () => {
  // sessionId → エージェント状態（backendはblocked/working/idleのみ）。
  const agentStates = reactive<Record<string, string>>({});
  // sessionId → 判定元（"hook"/"manifest"/"screen"、デバッグ表示専用）。
  const agentStateSources = reactive<Record<string, string>>({});

  /** status stream WSの状態をマージする。 */
  function applyAgentStates(states: Array<{ session_id: string, state: string, source?: string }>) {
    if (!Array.isArray(states)) return;
    for (const entry of states) {
      if (entry && typeof entry.session_id === "string" && typeof entry.state === "string") {
        agentStates[entry.session_id] = entry.state;
        if (typeof entry.source === "string") agentStateSources[entry.session_id] = entry.source;
      }
    }
  }

  function clearAgentState(sessionId: string | null | undefined) {
    if (!sessionId) return;
    delete agentStates[sessionId];
    delete agentStateSources[sessionId];
  }

  function clearNotifyFlag(flags: Record<string, boolean>, sessionId: string | null | undefined) {
    if (sessionId) delete flags[sessionId];
  }

  // sessionId → notify_phrase検知フラグ。タブ選択でクリアする。
  const phraseNotifySessions = reactive<Record<string, boolean>>({});

  function markPhraseNotify(sessionId: string) {
    if (sessionId) phraseNotifySessions[sessionId] = true;
  }

  function clearPhraseNotify(sessionId: string | null | undefined) {
    clearNotifyFlag(phraseNotifySessions, sessionId);
  }

  function clearSessionNotifyBadges(sessionId: string | null | undefined) {
    clearPhraseNotify(sessionId);
  }

  return {
    agentStates,
    agentStateSources,
    phraseNotifySessions,
    applyAgentStates,
    clearAgentState,
    markPhraseNotify,
    clearPhraseNotify,
    clearSessionNotifyBadges,
  };
});
