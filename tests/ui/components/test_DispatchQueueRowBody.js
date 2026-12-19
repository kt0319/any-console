// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import DispatchQueueRowBody from "../../../ui/components/DispatchQueueRowBody.vue";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";
import { expectNoA11yViolations } from "./axe-helper.js";

describe("DispatchQueueRowBody", () => {
  afterEach(() => setLocalePreference("en"));

  it("日本語では、結果のラベルと日時のツールチップが日本語になる", () => {
    setLocalePreference("ja");
    const wrapper = mount(DispatchQueueRowBody, { props: { request: { text: "echo hi" }, outcome: "failed" } });
    expect(wrapper.find(".dispatch-queue-ws").text()).toBe("失敗");
    expect(wrapper.find(".dispatch-queue-recent-head .mdi").attributes("aria-label")).toBe("失敗");
    wrapper.unmount();
  });

  it.each([
    ["executed", "mdi-check-circle-outline"],
    ["failed", "mdi-alert-circle-outline"],
    ["discarded", "mdi-close-circle-outline"],
  ])("outcome=%s は %s アイコンと、色以外で判別できるラベルを付ける", async (outcome, icon) => {
    const wrapper = mount(DispatchQueueRowBody, {
      props: { request: { text: "echo hi" }, outcome },
      attachTo: document.body,
    });
    const iconEl = wrapper.find(".dispatch-queue-recent-head .mdi");
    expect(iconEl.classes()).toContain(icon);
    expect(iconEl.attributes("aria-label")).toBe(outcome);
    await expectNoA11yViolations(document.body);
    wrapper.unmount();
  });

  it.each([
    ["executed", "Executed"],
    ["failed", "Failed"],
    ["discarded", "Discarded"],
  ])("outcome=%s でブランチ指定が無い行は、アイコンの右に %s を出す", (outcome, label) => {
    const wrapper = mount(DispatchQueueRowBody, { props: { request: { text: "echo hi" }, outcome } });
    expect(wrapper.find(".dispatch-queue-recent-head .dispatch-queue-ws").text()).toBe(label);
  });

  it("ブランチ指定がある行はアイコンの右にブランチ名を出す", () => {
    const wrapper = mount(DispatchQueueRowBody, {
      props: { request: { text: "echo hi", branch: "feature/x" }, outcome: "executed" },
    });
    expect(wrapper.find(".dispatch-queue-recent-head .dispatch-queue-ws").text()).toBe("feature/x");
  });

  it("ブランチが無ければ worktree、それも無ければジョブ名をアイコンの右に出す", () => {
    const head = (props) => mount(DispatchQueueRowBody, { props: { outcome: "executed", ...props } }).find(".dispatch-queue-recent-head .dispatch-queue-ws").text();
    expect(head({ request: { worktree: "feat/x" }, jobLabel: "Build" })).toBe("feat/x");
    expect(head({ request: {}, jobLabel: "Build" })).toBe("Build");
  });

  it("outcome が無い承認待ち行には結果アイコンを出さない", () => {
    const wrapper = mount(DispatchQueueRowBody, { props: { request: { text: "echo hi" } } });
    expect(wrapper.find(".dispatch-queue-recent-head").exists()).toBe(false);
  });

  it("direct スコープで実行された履歴項目でも、トークン名は表示しない", () => {
    const direct = mount(DispatchQueueRowBody, {
      props: { request: { text: "fix" }, outcome: "executed", auth: "direct:nightly-cron" },
    });
    expect(direct.text()).not.toContain("nightly-cron");
    expect(direct.find(".dispatch-queue-auth").exists()).toBe(false);
  });

  it("direct で実行された行は、成功も失敗も結果アイコンの代わりに雷を出す", () => {
    const props = { request: { text: "fix" }, auth: "direct:nightly-cron" };
    for (const outcome of ["executed", "failed"]) {
      const wrapper = mount(DispatchQueueRowBody, { props: { ...props, outcome } });
      expect(wrapper.find(".dispatch-queue-direct").attributes("aria-label")).toBe(`Direct run: ${outcome}`);
      expect(wrapper.find(".mdi-check-circle-outline").exists()).toBe(false);
      expect(wrapper.find(".mdi-alert-circle-outline").exists()).toBe(false);
    }
  });
});
