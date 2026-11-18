// =============================================================================
// Image input detection shared by the workflow registry, the send-image target
// picker, and the "Mark as" menu.
//
// Kept free of ComfyUI imports so it can be unit tested in isolation.
// =============================================================================

/**
 * Read the node definition input specs. ComfyUI core's uploadImage extension
 * adds a synthetic ``upload`` input whose options carry the real image widget
 * name (``imageInputName``), so this is the reliable capability signal.
 *
 * @param {Object} node - LiteGraph node instance
 * @returns {Array<{name: string, options: Object}>}
 */
export function getNodeInputSpecs(node) {
    const nodeDef = node?.nodeData ?? node?.constructor?.nodeData;
    const input = nodeDef?.input;
    if (!input || typeof input !== "object") {
        return [];
    }

    const specs = [];
    for (const section of ["required", "optional"]) {
        const entries = input[section];
        if (!entries || typeof entries !== "object") {
            continue;
        }
        for (const [name, spec] of Object.entries(entries)) {
            if (!Array.isArray(spec)) {
                continue;
            }
            const options = spec[1];
            if (!options || typeof options !== "object") {
                continue;
            }
            specs.push({ name, options });
        }
    }
    return specs;
}

const IMAGE_FILE_EXTENSION_RE = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;

/**
 * Resolve a node's image input, if it has one.
 *
 * @param {Object} node - LiteGraph node instance
 * @returns {{widgetName: string, folder: string, fallback?: boolean}|null}
 */
export function resolveImageInput(node) {
    for (const { name, options } of getNodeInputSpecs(node)) {
        const hasImageUpload =
            options.image_upload === true || options.animated_image_upload === true;
        if (!hasImageUpload || options.video_upload === true) {
            continue;
        }

        const widgetName =
            typeof options.imageInputName === "string" && options.imageInputName
                ? options.imageInputName
                : name;
        return {
            widgetName,
            folder:
                typeof options.image_folder === "string" && options.image_folder
                    ? options.image_folder
                    : "input",
        };
    }

    // Fallback for node definitions that do not expose the synthetic upload
    // input (older frontends / custom nodes).
    if (node?.comfyClass === "LoadImageOutput") {
        return { widgetName: "image", folder: "output", fallback: true };
    }

    const widgets = Array.isArray(node?.widgets) ? node.widgets : [];
    for (const name of ["image", "image_path"]) {
        const widget = widgets.find((candidate) => candidate?.name === name);
        if (widget) {
            return { widgetName: name, folder: "input", fallback: true };
        }
    }

    const fileWidget = widgets.find((candidate) => {
        if (!["filename", "file"].includes(candidate?.name)) {
            return false;
        }
        const values = candidate?.options?.values;
        return Array.isArray(values)
            && values.some((value) => IMAGE_FILE_EXTENSION_RE.test(String(value)));
    });
    return fileWidget
        ? { widgetName: fileWidget.name, folder: "input", fallback: true }
        : null;
}
