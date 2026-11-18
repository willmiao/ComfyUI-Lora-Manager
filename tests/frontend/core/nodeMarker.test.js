import { beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE, UTILS_MODULE, MARKER_MODULE, appMock, toastMock, registeredExtensions } =
  vi.hoisted(() => {
    const registeredExtensions = [];
    const appMock = {
      registerExtension: (ext) => registeredExtensions.push(ext),
    };
    const toastMock = vi.fn();
    return {
      APP_MODULE: new URL("../../../scripts/app.js", import.meta.url).pathname,
      UTILS_MODULE: new URL("../../../web/comfyui/utils.js", import.meta.url).pathname,
      MARKER_MODULE: new URL("../../../web/comfyui/node_marker.js", import.meta.url).pathname,
      appMock,
      toastMock,
      registeredExtensions,
    };
  });

vi.mock(APP_MODULE, () => ({ app: appMock }));
vi.mock(UTILS_MODULE, () => ({ showToast: toastMock }));

function createLoadImageNode() {
  return {
    id: 1,
    comfyClass: "LoadImage",
    title: "Load Image",
    properties: {},
    mode: 0,
    widgets: [{ name: "image" }, { name: "upload" }],
    inputs: [],
    nodeData: {
      input: {
        required: {
          image: ["COMBO", { image_upload: true, imageInputName: "image" }],
        },
      },
    },
    setDirtyCanvas: vi.fn(),
  };
}

function createStackerNode() {
  return {
    id: 2,
    comfyClass: "Lora Stacker (LoraManager)",
    title: "Lora Stacker (LoraManager)",
    properties: {},
    mode: 0,
    widgets: [{ name: "text" }, { name: "loras" }],
    inputs: [{ name: "any_input", type: "*", link: null }],
    nodeData: {
      input: {
        required: {
          text: ["AUTOCOMPLETE_TEXT_LORAS", {}],
          loras: ["LORAS", {}],
        },
        optional: { any_input: ["*", {}] },
      },
    },
    setDirtyCanvas: vi.fn(),
  };
}

async function loadMarkerExtension() {
  await import(MARKER_MODULE);
  return registeredExtensions[0];
}

function imageRoleOption(extension, node) {
  const menuItems = extension.getNodeMenuItems(node);
  const markAs = menuItems.find(
    (item) => item && String(item.content).includes("Mark as"),
  );
  return markAs.submenu.options.find(
    (item) => item && String(item.content).includes("Send Image Target"),
  );
}

describe("node_marker Send Image Target validation", () => {
  beforeEach(() => {
    toastMock.mockClear();
  });

  it("marks a node with an image input", async () => {
    const extension = await loadMarkerExtension();
    const node = createLoadImageNode();

    imageRoleOption(extension, node).callback();

    expect(node.properties.lm_marker_role).toBe("send_image_target");
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("refuses the image role on a node without an image input", async () => {
    const extension = await loadMarkerExtension();
    const node = createStackerNode();

    imageRoleOption(extension, node).callback();

    expect(node.properties.lm_marker_role).toBeUndefined();
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock.mock.calls[0][0]).toMatchObject({ severity: "warn" });
  });
});
