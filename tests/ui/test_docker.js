import { describe, it, expect } from "vitest";
import { dockerStatusLevel, formatDockerPublishedPorts, sortDockerContainers } from "../../ui/utils/docker.ts";

describe("dockerStatusLevel", () => {
  it("unhealthy と dead は error", () => {
    expect(dockerStatusLevel("running", "Up 2 days (unhealthy)")).toBe("error");
    expect(dockerStatusLevel("dead", "Dead")).toBe("error");
  });

  it("再起動中と異常終了は warning", () => {
    expect(dockerStatusLevel("restarting", "Restarting (1) 5 seconds ago")).toBe("warning");
    expect(dockerStatusLevel("exited", "Exited (137) 3 hours ago")).toBe("warning");
  });

  it("正常稼働と正常終了は normal", () => {
    expect(dockerStatusLevel("running", "Up 2 days (healthy)")).toBe("normal");
    expect(dockerStatusLevel("exited", "Exited (0) 3 hours ago")).toBe("normal");
  });
});

describe("formatDockerPublishedPorts", () => {
  it("IPv4/IPv6 の重複をまとめ、未公開ポートを除く", () => {
    expect(formatDockerPublishedPorts("0.0.0.0:5433->5432/tcp, [::]:5433->5432/tcp, 9000/tcp")).toBe("5433→5432");
  });

  it("tcp 以外はプロトコルを付け、範囲指定も扱う", () => {
    expect(formatDockerPublishedPorts("0.0.0.0:53->53/udp, 0.0.0.0:8000-8002->8000-8002/tcp")).toBe(
      "53→53/udp, 8000-8002→8000-8002",
    );
  });

  it("空文字は空文字", () => {
    expect(formatDockerPublishedPorts("")).toBe("");
  });
});

describe("sortDockerContainers", () => {
  it("稼働中・一時停止を先に、同じ区分は名前順にする", () => {
    const containers = [
      { name: "a", state: "exited" },
      { name: "c", state: "running" },
      { name: "b", state: "paused" },
    ];
    expect(sortDockerContainers(containers).map((c) => c.name)).toEqual(["b", "c", "a"]);
  });
});
