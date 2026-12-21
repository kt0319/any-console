import { describe, it, expect } from "vitest";
import { processNameKey } from "../../ui/utils/process-name.ts";

describe("processNameKey", () => {
  it("大文字小文字、最初の空白・バックスラッシュ以降、末尾のバージョンを無視する", () => {
    expect(processNameKey("Python3.12")).toBe("python");
    expect(processNameKey(" node ")).toBe("node");
    expect(processNameKey("node \\012")).toBe("node");
    expect(processNameKey("next-server (v14.2.3)")).toBe("next-server");
    expect(processNameKey("com.docker.backend")).toBe("com.docker.backend");
    expect(processNameKey("")).toBe("");
  });
});
