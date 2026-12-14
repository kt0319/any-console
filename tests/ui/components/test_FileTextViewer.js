// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import FileTextViewer from "../../../ui/components/FileTextViewer.vue";

const imageContent = { image: true, data_url: "data:image/png;base64,AAAA", size: 4 };
const touch = (x, y) => ({ clientX: x, clientY: y });

function mountImage() {
  return mount(FileTextViewer, { props: { fileContent: imageContent, fileName: "a.png" } });
}

describe("FileTextViewer 画像の拡大", () => {
  it("2本指のピンチアウトで拡大し、ピンチインで縮小する", async () => {
    const wrapper = mountImage();
    const wrap = wrapper.find(".file-content-image-wrap");
    const img = wrapper.find(".file-content-image");
    expect(img.attributes("style") ?? "").not.toContain("width");

    await wrap.trigger("touchstart", { touches: [touch(0, 0), touch(100, 0)] });
    await wrap.trigger("touchmove", { touches: [touch(0, 0), touch(200, 0)] });
    expect(img.attributes("style")).toContain("width: 200%");

    await wrap.trigger("touchmove", { touches: [touch(0, 0), touch(50, 0)] });
    expect(img.attributes("style")).toContain("width: 50%");
  });

  it("1本指の操作では拡大率を変えない", async () => {
    const wrapper = mountImage();
    const wrap = wrapper.find(".file-content-image-wrap");
    await wrap.trigger("touchstart", { touches: [touch(0, 0)] });
    await wrap.trigger("touchmove", { touches: [touch(50, 50)] });
    expect(wrapper.find(".file-content-image").attributes("style") ?? "").not.toContain("width");
  });

  it("ctrl+ホイール（トラックパッドのピンチ）で拡大する", async () => {
    const wrapper = mountImage();
    await wrapper.find(".file-content-image-wrap").trigger("wheel", { ctrlKey: true, deltaY: -50 });
    expect(wrapper.find(".file-content-image").attributes("style")).toContain("width:");
  });

  it("画像タップで125%から400%まで段階的に拡大し、最後のタップでフィットに戻る", async () => {
    const wrapper = mountImage();
    const img = wrapper.find(".file-content-image");
    for (const width of ["125%", "150%", "175%", "200%", "250%", "300%", "400%"]) {
      await img.trigger("click");
      expect(img.attributes("style")).toContain(`width: ${width}`);
    }
    await img.trigger("click");
    expect(img.attributes("style") ?? "").not.toContain("width");
  });

  it("拡大率が変わるたびに update:zoom イベントで通知する", async () => {
    const wrapper = mountImage();
    await wrapper.find(".file-content-image").trigger("click");
    expect(wrapper.emitted("update:zoom")?.map((args) => args[0])).toEqual([1.25]);
  });

  it("別の画像に切り替わると拡大率をフィットへ戻す", async () => {
    const wrapper = mountImage();
    await wrapper.find(".file-content-image").trigger("click");
    await wrapper.setProps({ fileContent: { ...imageContent, data_url: "data:image/png;base64,BBBB" } });
    expect(wrapper.find(".file-content-image").attributes("style") ?? "").not.toContain("width");
  });
});

describe("FileTextViewer 音声の再生", () => {
  it("audio の data_url を controls 付きの audio 要素で表示する", () => {
    const fileContent = { audio: true, data_url: "data:audio/mpeg;base64,AAAA", size: 3 };
    const wrapper = mount(FileTextViewer, { props: { fileContent, fileName: "a.mp3" } });
    const audio = wrapper.find("audio");
    expect(audio.attributes("src")).toBe(fileContent.data_url);
    expect(audio.attributes("controls")).toBeDefined();
    expect(wrapper.find(".file-content-image-box").exists()).toBe(false);
  });

  it("サイズ超過の音声は再生せず File too large を表示する", () => {
    const fileContent = { audio: true, too_large: true, size: 30 * 1024 * 1024 };
    const wrapper = mount(FileTextViewer, { props: { fileContent, fileName: "big.mp3" } });
    expect(wrapper.find("audio").exists()).toBe(false);
    expect(wrapper.text()).toContain("File too large");
  });
});

describe("FileTextViewer CSV の表示", () => {
  const csv = { content: "id,name\n1,a\n2,b\n", size: 16 };
  const mountCsv = (props) => mount(FileTextViewer, { props: { fileContent: csv, fileName: "data.csv", ...props } });

  it("allowTable のときは表で表示し、Raw に切り替えられる", async () => {
    const wrapper = mountCsv({ allowTable: true });
    expect(wrapper.findAll(".csv-table thead th").map((th) => th.text())).toEqual(["id", "name"]);
    expect(wrapper.findAll(".csv-table tbody tr")).toHaveLength(2);
    expect(wrapper.find(".csv-table td.csv-num").exists()).toBe(true);

    await wrapper.findAll(".csv-mode-btn")[1].trigger("click");
    expect(wrapper.find(".csv-table").exists()).toBe(false);
    expect(wrapper.find(".file-content-viewer").exists()).toBe(true);
  });

  it("allowTable でなければ（差分表示など）従来のテキスト表示のまま", () => {
    const wrapper = mountCsv();
    expect(wrapper.find(".csv-viewer").exists()).toBe(false);
    expect(wrapper.find(".file-content-viewer").exists()).toBe(true);
  });

  it("CSV 以外のファイルは表にしない", () => {
    const wrapper = mountCsv({ allowTable: true, fileName: "data.txt" });
    expect(wrapper.find(".csv-viewer").exists()).toBe(false);
  });
});
