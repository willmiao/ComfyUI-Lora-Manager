/** Port of classic `BaseModelPicker.js` filename inference rules (priority order, first-seen dedupe). */
export const BASE_MODEL_FILENAME_RULES: Array<{ pattern: RegExp; models: string[] }> = [
  { pattern: /flux\.?\s*2\s*klein/i, models: ['Flux.2 Klein 9B', 'Flux.2 Klein 9B-base', 'Flux.2 Klein 4B', 'Flux.2 Klein 4B-base'] },
  { pattern: /flux\.?\s*2/i, models: ['Flux.2 D', 'Flux.2 Klein 9B', 'Flux.2 Klein 4B'] },
  { pattern: /flux\.?\s*1\s*(dev|d)\b/i, models: ['Flux.1 D'] },
  { pattern: /flux\.?\s*1\s*(schnell|s)\b/i, models: ['Flux.1 S'] },
  { pattern: /flux/i, models: ['Flux.1 D', 'Flux.1 S', 'Flux.2 D'] },
  { pattern: /sdxl/i, models: ['SDXL 1.0', 'SDXL Lightning', 'SDXL Hyper'] },
  { pattern: /sd\s*1[._-\s]?5/i, models: ['SD 1.5'] },
  { pattern: /sd\s*1[._-\s]?4/i, models: ['SD 1.4'] },
  { pattern: /sd\s*1/i, models: ['SD 1.5', 'SD 1.4', 'SD 1.5 LCM', 'SD 1.5 Hyper'] },
  { pattern: /sd\s*3[._-\s]?5/i, models: ['SD 3.5', 'SD 3.5 Medium', 'SD 3.5 Large', 'SD 3.5 Large Turbo'] },
  { pattern: /sd\s*3/i, models: ['SD 3', 'SD 3.5'] },
  { pattern: /wan\s*\.?\s*video/i, models: ['Wan Video', 'Wan Video 1.3B t2v', 'Wan Video 14B t2v', 'Wan Video 14B i2v 480p', 'Wan Video 14B i2v 720p'] },
  { pattern: /hunyuan\s*\.?\s*video/i, models: ['Hunyuan Video'] },
  { pattern: /ltxv/i, models: ['LTXV', 'LTXV2', 'LTXV 2.3'] },
  { pattern: /cogvideo/i, models: ['CogVideoX'] },
  { pattern: /pony/i, models: ['Pony', 'Pony V7'] },
  { pattern: /illustrious/i, models: ['Illustrious'] },
  { pattern: /noobai/i, models: ['NoobAI'] },
  { pattern: /pixart/i, models: ['PixArt a', 'PixArt E'] },
  { pattern: /aura\s*\.?\s*flow/i, models: ['AuraFlow'] },
  { pattern: /kolors/i, models: ['Kolors'] },
  { pattern: /hunyuan\s*1/i, models: ['Hunyuan 1'] },
  { pattern: /lumina/i, models: ['Lumina'] },
  { pattern: /hidream/i, models: ['HiDream'] },
  { pattern: /qwen/i, models: ['Qwen'] },
  { pattern: /chroma/i, models: ['Chroma'] },
  { pattern: /anima/i, models: ['Anima'] },
  { pattern: /sd\s*2[._-\s]?[01]/i, models: ['SD 2.0', 'SD 2.1'] },
  { pattern: /mochi/i, models: ['Mochi'] },
  { pattern: /svd/i, models: ['SVD'] },
  { pattern: /zimage/i, models: ['ZImageTurbo', 'ZImageBase'] },
  { pattern: /nucleus/i, models: ['Nucleus'] },
  { pattern: /krea/i, models: ['Flux.1 Krea', 'Krea 2'] },
  { pattern: /ernie/i, models: ['Ernie', 'Ernie Turbo'] },
]

export function inferBaseModelsFromFilename(text: string): string[] {
  if (!text || typeof text !== 'string') return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const rule of BASE_MODEL_FILENAME_RULES) {
    if (!rule.pattern.test(text)) continue
    for (const model of rule.models) {
      if (seen.has(model)) continue
      seen.add(model)
      out.push(model)
    }
  }
  return out
}
