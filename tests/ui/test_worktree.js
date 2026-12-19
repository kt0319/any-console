// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { setLocalePreference } from "../../ui/utils/i18n.ts";
import { worktreeBranchLabel, worktreeConfirmLabel, removeWorktreeConfirmMessage, worktreeResidueNote, workspaceDisplayName, findOpenTabsForWorktree, baseWorkspaceName, worktreeWorkspaceName, tabInsertIndex, groupTabsByBaseWorkspace } from "../../ui/utils/worktree.ts";

describe("worktreeBranchLabel", () => {
  it("returns the branch name as-is (単独表示用、縦線は付与しない)", () => {
    expect(worktreeBranchLabel("feature/x")).toBe("feature/x");
  });

  it("returns empty string for missing branch", () => {
    expect(worktreeBranchLabel("")).toBe("");
    expect(worktreeBranchLabel(undefined)).toBe("");
  });
});

describe("worktreeConfirmLabel", () => {
  it("ワークスペース一覧のworktreeエントリはworktree_branchを優先する", () => {
    expect(worktreeConfirmLabel({ worktree_branch: "feature/x", name: "proj-feature-x", path: "/tmp/wt" })).toBe("feature/x");
  });

  it("ブランチ一覧のworktree（branch/pathのみ）はbranchを使う", () => {
    expect(worktreeConfirmLabel({ branch: "feature/x", path: "/tmp/wt" })).toBe("feature/x");
  });

  it("ブランチ名が無ければname、それも無ければpathへフォールバックする", () => {
    expect(worktreeConfirmLabel({ name: "proj-feature-x", path: "/tmp/wt" })).toBe("proj-feature-x");
    expect(worktreeConfirmLabel({ path: "/tmp/wt" })).toBe("/tmp/wt");
    expect(worktreeConfirmLabel(undefined)).toBe("");
  });
});

describe("removeWorktreeConfirmMessage（日本語）", () => {
  afterEach(() => setLocalePreference("en"));

  it("確認文と、閉じるセッション・止める dev server の注記が日本語になる", () => {
    setLocalePreference("ja");
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { openTabs: 1, devServers: 2 })).toBe(
      "worktree「feature/x」を削除しますか？ 作業ツリーのディレクトリが削除されます。この操作は元に戻せません。 開いているセッションも閉じます。 dev server の 2 件のプロセスも停止します。",
    );
  });
});

describe("removeWorktreeConfirmMessage", () => {
  it("何が起きるか（ディレクトリ削除・取り消し不可）を明示した文言を作る", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone.',
    );
  });

  it("開いているタブが1件ある時はそれも閉じることを単数形で明示する", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { openTabs: 1 })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone. Its open session will also be closed.',
    );
  });

  it("開いているタブ+detachedセッションの合計が複数の時は複数形で明示する", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { openTabs: 1, detachedSessions: 1 })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone. Its open sessions will also be closed.',
    );
  });

  it("dev serverプロセスが検出された時は停止することも明示する（単数）", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { devServers: 1 })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone. Its dev server process will also be stopped.',
    );
  });

  it("dev serverプロセスが複数の時は複数形で明示する", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { devServers: 2 })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone. Its 2 dev server processes will also be stopped.',
    );
  });

  it("セッション・dev server両方ある時は両方明示する", () => {
    expect(removeWorktreeConfirmMessage({ branch: "feature/x", path: "/tmp/wt" }, { openTabs: 1, devServers: 1 })).toBe(
      'Remove worktree "feature/x"? The working tree directory will be deleted. This cannot be undone. Its open session will also be closed. Its dev server process will also be stopped.',
    );
  });
});

describe("worktreeResidueNote", () => {
  it("該当が無ければ空文字", () => {
    expect(worktreeResidueNote()).toBe("");
    expect(worktreeResidueNote({})).toBe("");
  });

  it("removeWorktreeConfirmMessageと同じ一文を返す（残骸部分のみ切り出し）", () => {
    expect(worktreeResidueNote({ openTabs: 1, devServers: 1 })).toBe(
      "Its open session will also be closed. Its dev server process will also be stopped.",
    );
  });
});

describe("findOpenTabsForWorktree", () => {
  const tabs = [
    { id: 1, workspace: "app" },
    { id: 2, workspace: "app-feature-x" },
    { id: 3, workspace: null },
  ];

  it("GitChangeBranch.vue経由（wt.workspaceが登録名）のタブを見つける", () => {
    const found = findOpenTabsForWorktree(tabs, { branch: "feature/x", path: "/tmp/wt", workspace: "app-feature-x" });
    expect(found).toEqual([tabs[1]]);
  });

  it("SessionOpenHome.vue経由（wt自体が登録ワークスペース、wt.nameが登録名）のタブを見つける", () => {
    const found = findOpenTabsForWorktree(tabs, { name: "app-feature-x", worktree: true });
    expect(found).toEqual([tabs[1]]);
  });

  it("該当するタブが無ければ空配列を返す", () => {
    expect(findOpenTabsForWorktree(tabs, { workspace: "no-such-ws" })).toEqual([]);
  });

  it("wt自体にworkspace/nameが無ければ空配列を返す", () => {
    expect(findOpenTabsForWorktree(tabs, { path: "/tmp/wt" })).toEqual([]);
  });
});

describe("workspaceDisplayName", () => {
  it("formats a worktree as 'base | branch'", () => {
    const ws = { name: "proj-feature-x", worktree: true, worktree_base: "proj", worktree_branch: "feature/x" };
    expect(workspaceDisplayName(ws)).toBe("proj | feature/x");
  });

  it("falls back to the branch name only when base is missing", () => {
    const ws = { name: "x", worktree: true, worktree_branch: "feature/x" };
    expect(workspaceDisplayName(ws)).toBe("feature/x");
  });

  it("returns the plain name for non-worktree workspaces", () => {
    expect(workspaceDisplayName({ name: "proj" })).toBe("proj");
  });

  it("returns empty string for nullish input", () => {
    expect(workspaceDisplayName(undefined)).toBe("");
  });
});

describe("baseWorkspaceName", () => {
  it("worktree名（\"base:branch\"形式）からベース名を取り出す", () => {
    expect(baseWorkspaceName("app:feature/x")).toBe("app");
  });

  it("スラッシュを含むブランチ名でも取り出せる", () => {
    expect(baseWorkspaceName("dw-joy-frontend:feature/DW_JOY_DEV-975")).toBe("dw-joy-frontend");
  });

  it("worktreeでなければそのまま返す", () => {
    expect(baseWorkspaceName("app")).toBe("app");
  });

  it("コロンの前後どちらかが空ならworktree形式とみなさずそのまま返す", () => {
    expect(baseWorkspaceName(":no-base")).toBe(":no-base");
    expect(baseWorkspaceName("no-branch:")).toBe("no-branch:");
  });

  it("空/未指定は空文字", () => {
    expect(baseWorkspaceName("")).toBe("");
    expect(baseWorkspaceName(undefined)).toBe("");
    expect(baseWorkspaceName(null)).toBe("");
  });
});

describe("worktreeWorkspaceName", () => {
  it("ベース名とブランチ名から\"base:branch\"形式を組み立てる（baseWorkspaceNameの逆）", () => {
    expect(worktreeWorkspaceName("dw-joy-frontend", "feature/DW_JOY_DEV-975")).toBe("dw-joy-frontend:feature/DW_JOY_DEV-975");
    expect(baseWorkspaceName(worktreeWorkspaceName("app", "feat/x"))).toBe("app");
  });

  it("baseかbranchが無ければ空文字", () => {
    expect(worktreeWorkspaceName("", "feat/x")).toBe("");
    expect(worktreeWorkspaceName("app", "")).toBe("");
    expect(worktreeWorkspaceName(undefined, undefined)).toBe("");
  });
});

describe("tabInsertIndex", () => {
  const tabs = [{ workspace: "app" }, { workspace: "app:feat" }, { workspace: "other" }, { workspace: null }];

  it("worktreeのタブは同じベースの最後のタブの隣に入れる", () => {
    expect(tabInsertIndex(tabs, "app:fix")).toBe(2);
  });

  it("同じベースのタブが無ければ末尾にする", () => {
    expect(tabInsertIndex(tabs, "none:fix")).toBe(4);
  });

  it("ワークスペースのタブは同じワークスペースの最後のタブの隣に入れる", () => {
    expect(tabInsertIndex(tabs, "app")).toBe(1);
  });

  it("ワークスペースのタブは、worktreeのタブだけがあればその先頭の左に入れる", () => {
    const onlyWorktrees = [{ workspace: "other" }, { workspace: "app:a" }, { workspace: "app:b" }];
    expect(tabInsertIndex(onlyWorktrees, "app")).toBe(1);
  });

  it("同じベースが無いワークスペースのタブとworktreeでないタブは末尾にする", () => {
    expect(tabInsertIndex(tabs, "none")).toBe(4);
    expect(tabInsertIndex(tabs, null)).toBe(4);
  });
});

describe("groupTabsByBaseWorkspace", () => {
  const item = (id, workspace) => ({ tab: { id, workspace } });

  it("同じベースが連続するタブを1グループにする", () => {
    const groups = groupTabsByBaseWorkspace([item(1, "app"), item(2, "app:feat"), item(3, "other"), item(4, null)]);
    expect(groups.map((g) => g.items.map((i) => i.tab.id))).toEqual([[1, 2], [3], [4]]);
  });

  it("離れた同じベースは別グループのままにする", () => {
    const groups = groupTabsByBaseWorkspace([item(1, "app"), item(2, "other"), item(3, "app:feat")]);
    expect(groups).toHaveLength(3);
  });

  it("ワークスペース未紐付けのタブは連続していても結合しない", () => {
    expect(groupTabsByBaseWorkspace([item(1, null), item(2, null)])).toHaveLength(2);
  });
});
