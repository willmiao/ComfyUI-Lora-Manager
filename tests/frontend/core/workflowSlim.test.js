import { describe, it, expect, vi } from 'vitest';

const { API_MODULE, APP_MODULE, SETTINGS_MODULE, SLIM_MODULE, queuePromptMock } = vi.hoisted(() => ({
    API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
    APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
    SETTINGS_MODULE: new URL('../../../web/comfyui/settings.js', import.meta.url).pathname,
    SLIM_MODULE: new URL('../../../web/comfyui/workflow_slim.js', import.meta.url).pathname,
    queuePromptMock: vi.fn(async () => 'queued'),
}));

vi.mock(API_MODULE, () => ({
    api: { queuePrompt: queuePromptMock },
}));

vi.mock(APP_MODULE, () => ({
    app: {
        extensionManager: { setting: { get: vi.fn() } },
        registerExtension: vi.fn(),
    },
}));

vi.mock(SETTINGS_MODULE, () => ({
    getSlimWorkflowPreference: vi.fn(() => false),
}));

const { api } = await import(API_MODULE);
const { getSlimWorkflowPreference } = await import(SETTINGS_MODULE);
const {
    slimEmbeddedWorkflow,
    createSlimQueuePrompt,
    installWorkflowSlimHook,
} = await import(SLIM_MODULE);

function makeNode(overrides = {}) {
    return {
        id: 1,
        type: 'Prompt (LoraManager)',
        widgets_values: ['a long system prompt'],
        widgets_values_named: { text: 'a long system prompt' },
        ...overrides,
    };
}

describe('slimEmbeddedWorkflow', () => {
    it('drops widgets_values_named and keeps the rest of the node', () => {
        const workflow = { nodes: [makeNode()], links: [] };

        const slimmed = slimEmbeddedWorkflow(workflow);

        expect(slimmed.nodes[0]).toEqual({
            id: 1,
            type: 'Prompt (LoraManager)',
            widgets_values: ['a long system prompt'],
        });
        expect('widgets_values_named' in slimmed.nodes[0]).toBe(false);
        expect(slimmed.links).toEqual([]);
    });

    it('leaves the input workflow untouched', () => {
        const workflow = { nodes: [makeNode()] };

        slimEmbeddedWorkflow(workflow);

        expect(workflow.nodes[0].widgets_values_named).toEqual({
            text: 'a long system prompt',
        });
    });

    it('keeps node identity when there is nothing to strip', () => {
        const node = { id: 2, type: 'KSampler', widgets_values: [20] };
        const slimmed = slimEmbeddedWorkflow({ nodes: [node] });

        expect(slimmed.nodes[0]).toBe(node);
    });

    it('strips subgraph definition nodes too', () => {
        const subgraphNode = makeNode({ id: 7 });
        const workflow = {
            nodes: [],
            definitions: {
                subgraphs: [
                    {
                        id: 'subgraph-1',
                        nodes: [subgraphNode],
                        links: [],
                    },
                ],
            },
        };

        const slimmed = slimEmbeddedWorkflow(workflow);

        expect('widgets_values_named' in slimmed.definitions.subgraphs[0].nodes[0]).toBe(false);
        expect(slimmed.definitions.subgraphs[0].nodes[0].widgets_values).toEqual([
            'a long system prompt',
        ]);
        expect(slimmed.definitions.subgraphs[0].links).toEqual([]);
        expect(subgraphNode.widgets_values_named).toBeDefined();
    });

    it('returns non-workflow values unchanged', () => {
        expect(slimEmbeddedWorkflow(null)).toBe(null);
        expect(slimEmbeddedWorkflow(undefined)).toBe(undefined);
        expect(slimEmbeddedWorkflow('workflow')).toBe('workflow');
        expect(slimEmbeddedWorkflow([makeNode()])).toEqual([makeNode()]);
    });
});

describe('createSlimQueuePrompt', () => {
    it('passes the prompt through untouched when the setting is off', async () => {
        const original = vi.fn(async () => 'queued');
        const data = { output: { 1: {} }, workflow: { nodes: [makeNode()] } };
        const options = { previewMethod: 'default' };

        const queued = createSlimQueuePrompt(original, () => false);
        const result = await queued(3, data, options);

        expect(result).toBe('queued');
        expect(original).toHaveBeenCalledWith(3, data, options);
        expect(original.mock.calls[0][1]).toBe(data);
    });

    it('slims the workflow copy when the setting is on', async () => {
        const original = vi.fn(async () => 'queued');
        const data = { output: { 1: {} }, workflow: { nodes: [makeNode()] } };
        const options = { previewMethod: 'default' };

        const queued = createSlimQueuePrompt(original, () => true);
        await queued(0, data, options);

        const submitted = original.mock.calls[0][1];
        expect(submitted).not.toBe(data);
        expect(submitted.output).toBe(data.output);
        expect('widgets_values_named' in submitted.workflow.nodes[0]).toBe(false);
        expect(data.workflow.nodes[0].widgets_values_named).toBeDefined();
        expect(original.mock.calls[0][2]).toBe(options);
    });

    it('keeps the this binding of the wrapped queuePrompt', async () => {
        const host = {
            queuePrompt: createSlimQueuePrompt(function () {
                return this;
            }, () => false),
        };

        expect(await host.queuePrompt(0, { workflow: { nodes: [] } }, {})).toBe(host);
    });
});

describe('installWorkflowSlimHook', () => {
    it('wraps api.queuePrompt exactly once', () => {
        const installed = api.queuePrompt;

        expect(installed).not.toBe(queuePromptMock);

        installWorkflowSlimHook();
        expect(api.queuePrompt).toBe(installed);
    });

    it('strips the workflow handed to the real queuePrompt when enabled', async () => {
        queuePromptMock.mockClear();
        getSlimWorkflowPreference.mockReturnValue(true);

        await api.queuePrompt(0, { output: {}, workflow: { nodes: [makeNode()] } }, {});

        const submitted = queuePromptMock.mock.calls[0][1];
        expect('widgets_values_named' in submitted.workflow.nodes[0]).toBe(false);
    });
});
