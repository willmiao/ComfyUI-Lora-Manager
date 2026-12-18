import { state } from '../state/index.js';

export function getExampleImageModelTypes() {
    const modelTypes = ['lora', 'checkpoint', 'embedding'];
    if (state.global.settings.enable_other_models) {
        modelTypes.push('other');
    }
    return modelTypes;
}
