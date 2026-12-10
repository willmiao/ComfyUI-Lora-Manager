import { appCore } from './core.js';
import { initWorkflowLoras } from './components/WorkflowLoras.js';

document.addEventListener('DOMContentLoaded', async () => {
    await appCore.initialize();
    initWorkflowLoras(document.getElementById('workflowLoras'));
});
