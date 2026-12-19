// 用語の方針: Dispatch / worktree / workspace / token などの製品語は、原語（カタカナ・英字）のまま使う。
import type { MessageKey } from "../utils/i18n.ts";

const ja: Record<MessageKey, string> = {
  "error.workspace.directoryNotFound": "ディレクトリが存在しません: {path}",
  "error.workspace.nameTaken": "「{name}」は登録済みです",
  "error.workspace.pathRequired": "パスを入力してください",
};

export default ja;
