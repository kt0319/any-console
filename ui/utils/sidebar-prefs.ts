// サイドバーの設定。この端末だけに保存する（他の表示設定と同じ）。

export interface SidebarPrefs {
  /** サイドバーに出す対象のワークスペース名。null はすべて（あとで追加したものも含む）、空配列は出さない。 */
  activeWorkspaceNames: string[] | null;
}

export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = {
  activeWorkspaceNames: null,
};

export function normalizeSidebarPrefs(raw: unknown): SidebarPrefs {
  const names = (raw as Partial<SidebarPrefs> | null)?.activeWorkspaceNames;
  if (!Array.isArray(names)) return { ...DEFAULT_SIDEBAR_PREFS };
  return { activeWorkspaceNames: names.filter((name): name is string => typeof name === "string" && name !== "") };
}

/** 設定から、観測する（ベースの）ワークスペース名を決める。`allNames` は登録済みの全ワークスペース。 */
export function activeWorkspaceTargets(prefs: SidebarPrefs, allNames: string[]): string[] {
  if (prefs.activeWorkspaceNames === null) return allNames;
  const registered = new Set(allNames);
  return prefs.activeWorkspaceNames.filter((name) => registered.has(name));
}

/** 1つのチェックを切り替えた結果。登録済みの全部が揃ったら、あとで増えるものも含めるため null（すべて）に戻す。 */
export function toggleActiveWorkspace(prefs: SidebarPrefs, allNames: string[], name: string, checked: boolean): SidebarPrefs {
  const current = new Set(activeWorkspaceTargets(prefs, allNames));
  if (checked) current.add(name);
  else current.delete(name);
  if (allNames.every((n) => current.has(n))) return { activeWorkspaceNames: null };
  return { activeWorkspaceNames: allNames.filter((n) => current.has(n)) };
}
