// @vitest-environment happy-dom
/** 統合テスト: 共通の部品（設定メニュー・確認ダイアログの閉じるボタン・空ペイン）が、選んだ言語で表示される */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import SettingsMenu from "../../../ui/components/SettingsMenu.vue";
import DialogCloseButton from "../../../ui/components/DialogCloseButton.vue";
import { LS_KEY_LOCALE } from "../../../ui/utils/constants.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";
import { confirmCloseTab } from "../../../ui/utils/tab-close-confirm.ts";
import { agentStateDescriptor } from "../../../ui/utils/session-sidebar.ts";
import { buildRemoteResult } from "../../../ui/utils/git-remote.ts";
import { confirmDeleteBranch } from "../../../ui/utils/branch-delete-confirm.ts";
import { tp } from "../../../ui/utils/i18n.ts";
import { TERMINAL_SETTINGS_META } from "../../../ui/utils/terminal-settings.ts";
import { buildReconnectLabel } from "../../../ui/utils/terminal-ws.ts";
import { INFO_PILLS } from "../../../ui/utils/info-pills.ts";
import { filterPaletteItems, paletteGroupLabel } from "../../../ui/utils/command-palette.ts";
import { circleKeypadCornerLabels } from "../../../ui/utils/circle-keypad-presets.ts";
import { useAuthStore } from "../../../ui/stores/auth.ts";

describe("共通の部品の多言語表示", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
  });

  afterEach(() => {
    setLocalePreference("en");
    localStorage.removeItem(LS_KEY_LOCALE);
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  async function mountSettingsMenu() {
    const modalTitle = ref("");
    const wrapper = mount(SettingsMenu, {
      attachTo: document.body,
      global: { provide: { modalTitle, modalBranch: ref(""), pushView: () => {}, popView: () => {}, updateViewState: () => {} } },
    });
    await flushPromises();
    return { wrapper, modalTitle };
  }

  it("設定メニューは、既定の英語で出る", async () => {
    const { wrapper, modalTitle } = await mountSettingsMenu();
    expect(modalTitle.value).toBe("Settings");
    expect(wrapper.text()).toContain("Edit Workspaces");
    expect(wrapper.text()).toContain("Customize");
    wrapper.unmount();
  });

  it("日本語を選ぶと、設定メニューの見出し・項目・タイトルが日本語になる", async () => {
    setLocalePreference("ja");
    const { wrapper, modalTitle } = await mountSettingsMenu();
    expect(modalTitle.value).toBe("設定");
    expect(wrapper.text()).toContain("ワークスペースの編集");
    expect(wrapper.text()).toContain("カスタマイズ");
    expect(wrapper.text()).not.toContain("Edit Workspaces");
    wrapper.unmount();
  });

  it("ダイアログの閉じるボタンのラベルも、言語に従う", () => {
    setLocalePreference("ja");
    const wrapper = mount(DialogCloseButton);
    expect(wrapper.attributes("aria-label")).toBe("キャンセル");
    expect(wrapper.attributes("data-tooltip")).toBe("キャンセル");
    wrapper.unmount();
  });

  it("タブを閉じる確認と、エージェントの状態の表示が、言語に従う", () => {
    const confirm = vi.fn(async () => true);
    confirmCloseTab(confirm, { workspace: "proj" }, true);
    const [message, opts] = confirm.mock.calls[0];
    expect(message).toBe('Close "proj" tab?');
    expect(opts.extra.label).toBe("Detach");
    expect(agentStateDescriptor("working").label).toBe("Working");

    setLocalePreference("ja");
    confirmCloseTab(confirm, { workspace: "proj" }, true);
    const [jaMessage, jaOpts] = confirm.mock.calls[1];
    expect(jaMessage).toBe("「proj」のタブを閉じますか？");
    expect(jaOpts.extra.label).toBe("切り離す");
    expect(jaOpts.extra2.label).toBe("worktree を削除");
    expect(jaOpts.ok.label).toBe("閉じる");
    expect(agentStateDescriptor("working").label).toBe("作業中");
  });

  it("Git のプル・プッシュの結果と、ブランチ削除の確認が、言語に従う", () => {
    const data = { commits: { count: 2, messages: ["feat: x"] } };
    expect(buildRemoteResult("Pull", data).headline).toBe("2 Pulled");
    expect(buildRemoteResult("Push", { commits: { count: 0 } }).headline).toBe("Nothing to push");

    setLocalePreference("ja");
    expect(buildRemoteResult("Pull", data).headline).toBe("2 Pulled");
    expect(buildRemoteResult("Push", { commits: { count: 0 } }).headline).toBe("push するものはありません");

    const confirm = vi.fn(async () => true);
    confirmDeleteBranch(confirm, { name: "feature/x" }, { worktreeDesc: "x" });
    const [message, opts] = confirm.mock.calls[0];
    expect(message).toBe("branch「feature/x」を削除しますか？ この操作は元に戻せません。");
    expect(opts.extra.label).toBe("Local + remote");
    expect(opts.ok.label).toBe("Local only");
  });

  it("スタッシュの確認は、件数で複数形を選ぶ", () => {
    expect(tp("git.stashConfirm", 1)).toBe("Stash 1 changed file, including untracked files? The working tree will be reverted.");
    expect(tp("git.stashConfirm", 4)).toBe("Stash 4 changed files, including untracked files? The working tree will be reverted.");
    setLocalePreference("ja");
    expect(tp("git.stashConfirm", 4)).toContain("4 件のファイル");
  });

  it("ペアリングのリンクのエラーが、言語に従う", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 410, json: async () => ({}) })));
    const auth = useAuthStore();
    expect((await auth.claimPairing("id", "tok")).error).toBe("This pairing link has expired or was already used");
    setLocalePreference("ja");
    expect((await auth.claimPairing("id", "tok")).error).toBe("このペアリングのリンクは、期限が切れたか、すでに使われています");
  });

  it("Dispatch の未 commit の警告は、件数で複数形を選ぶ", () => {
    expect(tp("dispatch.dirtyWorkspace", 1)).toContain("(1 file)");
    expect(tp("dispatch.dirtyWorkspace", 3)).toContain("(3 files)");
    setLocalePreference("ja");
    expect(tp("dispatch.dirtyWorkspace", 3)).toContain("3 件のファイル");
  });

  it("ターミナルの設定項目と再接続の表示が、言語に従う", () => {
    expect(TERMINAL_SETTINGS_META.fontSize.label).toBe("Font Size");
    expect(buildReconnectLabel("retry 2")).toBe("Reconnecting (retry 2)");
    setLocalePreference("ja");
    expect(TERMINAL_SETTINGS_META.fontSize.label).toBe("文字の大きさ");
    expect(TERMINAL_SETTINGS_META.cursorStyle.options[0].label).toBe("ブロック");
    expect(buildReconnectLabel("retry 2")).toBe("再接続しています（2 回目の再試行）");
    expect(buildReconnectLabel("stale")).toBe("再接続しています（応答なし）");
    expect(buildReconnectLabel("resume")).toBe("再接続しています（復帰）");
    expect(buildReconnectLabel("other")).toBe("再接続しています（other）");
  });

  it("サークルキーパッドの四隅の名前が、言語に従う", () => {
    expect(circleKeypadCornerLabels()[0]).toBe("Top-Left");
    setLocalePreference("ja");
    expect(circleKeypadCornerLabels()).toEqual(["左上", "右上", "左下", "右下"]);
  });

  it("情報ピルの名前と、コマンドパレットのグループが、言語に従う", () => {
    expect(INFO_PILLS[0].label).toBe("Workspace");
    setLocalePreference("ja");
    expect(INFO_PILLS[0].label).toBe("ワークスペース");
    expect(paletteGroupLabel("Tabs")).toBe("タブ");
    const items = [{ id: "a", group: "Tabs", label: "x", icons: [], run() {} }];
    expect(filterPaletteItems(items, "タブ")).toHaveLength(1);
    expect(filterPaletteItems(items, "tabs")).toHaveLength(1);
  });
});
