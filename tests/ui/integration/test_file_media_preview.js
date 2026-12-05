// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: FileTextViewer の動画・大きいGIFのストリーミング表示 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import FileTextViewer from "../../../ui/components/FileTextViewer.vue";
import { withMediaUrl } from "../../../ui/utils/media-preview.ts";

const URL = "/workspaces/app/download?path=a";
const view = (fileContent) => mount(FileTextViewer, { props: { fileContent, fileName: "a" } });

describe("FileTextViewer: ストリーミング表示", () => {
  it("再生可の動画は video で表示する", () => {
    const video = view(withMediaUrl({ binary: true, video: true, streamable: true, size: 10 }, URL)).find("video");
    expect(video.attributes("src")).toBe(URL);
    expect(video.attributes()).toHaveProperty("controls");
    expect(video.attributes()).toHaveProperty("playsinline");
  });

  it("サイズ超過のGIFは img でダウンロードURLを表示する", () => {
    const wrapper = view(withMediaUrl({ image: true, too_large: true, streamable: true, size: 10 }, URL));
    expect(wrapper.find("img").attributes("src")).toBe(URL);
  });

  it("再生可でない内容にはURLを持たせず、従来どおりの表示にする", () => {
    const wrapper = view(withMediaUrl({ binary: true, size: 10 }, URL));
    expect(wrapper.find("video").exists()).toBe(false);
    expect(wrapper.text()).toContain("Binary file");
  });
});
