import { describe, expect, it } from "vitest";

import { resolveImageInput } from "../../../web/comfyui/image_targets.js";

function nodeWithInputs(input, widgets = []) {
  return { nodeData: { input }, widgets };
}

describe("resolveImageInput", () => {
  it("prefers the synthetic upload input metadata", () => {
    const node = nodeWithInputs(
      {
        required: {
          image: ["COMBO", { image_upload: true, imageInputName: "image" }],
        },
      },
      [{ name: "image" }],
    );

    expect(resolveImageInput(node)).toEqual({
      widgetName: "image",
      folder: "input",
    });
  });

  it("ignores video upload inputs", () => {
    const node = nodeWithInputs({
      required: {
        video: ["COMBO", {
          image_upload: true,
          video_upload: true,
          imageInputName: "video",
        }],
      },
    });

    expect(resolveImageInput(node)).toBeNull();
  });

  it("falls back to a widget named image on older/custom nodes", () => {
    const node = { comfyClass: "CustomImageLoader", widgets: [{ name: "image" }] };

    expect(resolveImageInput(node)).toEqual({
      widgetName: "image",
      folder: "input",
      fallback: true,
    });
  });

  it("detects LoadImageOutput as an output-folder image node", () => {
    expect(resolveImageInput({ comfyClass: "LoadImageOutput", widgets: [] })).toEqual({
      widgetName: "image",
      folder: "output",
      fallback: true,
    });
  });

  it("returns null for a node without an image input", () => {
    const node = nodeWithInputs(
      {
        required: {
          text: ["AUTOCOMPLETE_TEXT_LORAS", {}],
          loras: ["LORAS", {}],
        },
        optional: { any_input: ["*", {}] },
      },
      [{ name: "text" }, { name: "loras" }],
    );

    expect(resolveImageInput(node)).toBeNull();
  });
});
