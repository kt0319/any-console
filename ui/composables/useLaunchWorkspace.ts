import { emit } from "../app-bridge.ts";
import { useDefaultJob } from "./useDefaultJob.ts";
import { useRunJob } from "./useRunJob.ts";

// Open Session とセッションサイドバーで共通の「ワークスペースをタップして起動」。デフォルトジョブが無ければ素のターミナルを開く。
export function useLaunchWorkspace() {
  const { defaultJob, loadDefaultJob } = useDefaultJob();
  const { runJobInWorkspace } = useRunJob();

  async function launchWorkspace(ws: Record<string, any>) {
    if (!defaultJob.value) {
      emit("terminal:launch", { workspace: ws.name, icon: ws.icon, iconColor: ws.icon_color });
      return;
    }
    await runJobInWorkspace(ws, defaultJob.value);
  }

  return { launchWorkspace, loadDefaultJob };
}
