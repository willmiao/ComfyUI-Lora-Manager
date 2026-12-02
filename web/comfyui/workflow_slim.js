// Temporary workaround for oversized image metadata.
//
// Since ComfyUI frontend 1.49.2 every serialized node carries widget values
// twice: the positional `widgets_values` array and the `widgets_values_named`
// map (Comfy-Org/ComfyUI_frontend#10392). Text-heavy workflows (long prompts,
// Markdown notes) therefore store their text twice, which can push an image
// past the metadata limits of sites like CivitAI.
//
// When the "Slim workflow in saved images" setting is enabled, the workflow
// submitted with a prompt drops `widgets_values_named`, so any node that
// embeds the workflow into a saved image writes the smaller copy. Restoring
// such an image falls back to ComfyUI's positional widget restoration, which
// is what frontends before 1.49.2 did.
//
// The hook sits on api.queuePrompt rather than app.graphToPrompt on purpose:
// graphToPrompt also feeds workflow export/export-API, and exported workflow
// files must keep the field.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { getSlimWorkflowPreference } from "./settings.js";

const NAMED_VALUES_KEY = "widgets_values_named";

function stripNamedValues(node) {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
        return node;
    }
    if (!Object.prototype.hasOwnProperty.call(node, NAMED_VALUES_KEY)) {
        return node;
    }
    const { [NAMED_VALUES_KEY]: _removed, ...rest } = node;
    return rest;
}

function stripNamedValuesFromNodes(nodes) {
    if (!Array.isArray(nodes)) {
        return nodes;
    }
    return nodes.map(stripNamedValues);
}

/**
 * Return a copy of a serialized workflow without the redundant
 * `widgets_values_named` map on its nodes and subgraph definitions.
 * The input object is left untouched; nodes without the field keep their
 * identity.
 *
 * @param {*} workflow - Serialized ComfyUI workflow
 * @returns {*} Slimmed copy, or the input when it is not a workflow object
 */
export function slimEmbeddedWorkflow(workflow) {
    if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) {
        return workflow;
    }

    const slimmed = { ...workflow };
    if (Array.isArray(workflow.nodes)) {
        slimmed.nodes = stripNamedValuesFromNodes(workflow.nodes);
    }

    const subgraphs = workflow.definitions?.subgraphs;
    if (Array.isArray(subgraphs)) {
        slimmed.definitions = {
            ...workflow.definitions,
            subgraphs: subgraphs.map((subgraph) => {
                if (!subgraph || typeof subgraph !== "object") {
                    return subgraph;
                }
                return {
                    ...subgraph,
                    nodes: stripNamedValuesFromNodes(subgraph.nodes),
                };
            }),
        };
    }

    return slimmed;
}

/**
 * Wrap a queuePrompt implementation so an enabled slim setting strips the
 * workflow before the prompt is submitted. Exported for tests.
 *
 * @param {Function} originalQueuePrompt - The queuePrompt being wrapped
 * @param {Function} isEnabled - Returns whether slimming is on
 * @returns {Function} Wrapper with the same signature
 */
export function createSlimQueuePrompt(originalQueuePrompt, isEnabled) {
    return async function queuePromptWithSlimWorkflow(number, data, options) {
        if (data && typeof data === "object" && data.workflow && isEnabled()) {
            data = { ...data, workflow: slimEmbeddedWorkflow(data.workflow) };
        }
        return originalQueuePrompt.call(this, number, data, options);
    };
}

let hookInstalled = false;
let slimNoticeLogged = false;

/**
 * Replace api.queuePrompt with the slimming wrapper. Idempotent, so a second
 * extension load does not stack wrappers. It is installed at module load and
 * again from setup() in case queuePrompt was not ready on the first pass.
 */
export function installWorkflowSlimHook() {
    if (hookInstalled || typeof api?.queuePrompt !== "function") {
        return;
    }
    api.queuePrompt = createSlimQueuePrompt(api.queuePrompt, () => {
        const enabled = getSlimWorkflowPreference();
        if (enabled && !slimNoticeLogged) {
            slimNoticeLogged = true;
            console.info(
                "LoRA Manager: slim workflow is on. Images saved from this run drop widgets_values_named from their embedded workflow."
            );
        }
        return enabled;
    });
    hookInstalled = true;
}

installWorkflowSlimHook();

app.registerExtension({
    name: "LoraManager.WorkflowSlim",
    setup() {
        installWorkflowSlimHook();
    },
});
