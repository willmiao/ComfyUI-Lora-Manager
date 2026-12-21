# Priority Tags Configuration Guide

This guide explains how to tailor the tag priority order that powers folder naming and tag suggestions in the LoRA Manager. You only need to edit the comma-separated list of entries shown in the **Priority Tags** field for each model type.

## 1. Pick the Model Type

In the **Priority Tags** dialog you will find one tab per model type (LoRA, Checkpoint, Embedding). Select the tab you want to update; changes on one tab do not affect the others.

## 2. Edit the Entry List

Inside the textarea you will see a line similar to:

```
character, concept, style(toon|toon_style)
```

This entire line is the **entry list**. Replace it with your own ordered list.

### Entry Rules

Each entry is separated by a comma, in order from highest to lowest priority:

- **Canonical tag only:** `realistic`
- **Canonical tag with aliases:** `character(char|chars)`
- **Hierarchical canonical tag:** `style/toon(cartoon|toon|comic)`

Aliases live inside `()` and are separated with `|`. The canonical name is what appears in folder names and UI suggestions when any of the aliases are detected. Matching is case-insensitive.

## Use `{first_tag}` in Path Templates

When your path template contains `{first_tag}`, the app picks a folder name based on your priority list and the model’s own tags:

- It checks the priority list from top to bottom. If a canonical tag or any of its aliases appear in the model tags, that canonical name becomes the folder name.
- An explicitly matched canonical may contain `/` to create nested folders. For example, `style/toon(cartoon|toon)` produces `style/toon` when `{first_tag}` is used in a path template. Each folder segment is sanitized separately.
- If no priority tags are found but the model has tags, the first tag that can be used as a folder name is chosen.
- Fallback tags from Civitai always remain a single sanitized folder name; a `/` in an uploader-provided tag does not create nested folders.
- Tags that contain a comma, or that are longer than 50 characters, are treated as unusable and skipped: some uploaders pack their whole keyword list into a single tag. If every tag is unusable, the folder falls back to `no tags`.
- Civitai's structural labels, such as `base model`, describe the listing rather than the model, so the automatic fallback skips them too. Add one to your priority list if you really want it as a folder name.
- If the model has no tags at all, the folder falls back to `no tags`.

### Example

With a template like `/{model_type}/{first_tag}` and the priority entry list `character(char|chars), style(anime), style/toon(cartoon|toon)`:

| Model Tags | Folder Name | Why |
| --- | --- | --- |
| `["chars", "female"]` | `character` | `chars` matches the `character` alias, so the canonical wins. |
| `["anime", "portrait"]` | `style` | `anime` hits the `style` entry, so its canonical label is used. |
| `["cartoon", "portrait"]` with `style/toon(cartoon\|toon)` | `style/toon` | An explicit hierarchical canonical creates nested folders. |
| `["portrait", "bw"]` | `portrait` | No priority match, so the first model tag is used. |
| `["lora, character, rosie, ... face"]` | `no tags` | The only tag is a keyword dump, so it is skipped. |
| `["lora, character, ... face", "base model"]` | `no tags` | A keyword dump plus a Civitai label: nothing usable is left. |
| `[]` | `no tags` | Nothing to match, so the fallback is applied. |

## 3. Save the Settings

After editing the entry list, press **Enter** to save. Use **Shift+Enter** whenever you need a new line. Clicking outside the field also saves automatically. A success toast confirms the update.

## Examples

| Goal | Entry List |
| --- | --- |
| Prefer people over styles | `character, portraits, style(anime\|toon)` |
| Group sci-fi variants | `sci-fi(scifi\|science_fiction), cyberpunk(cyber\|punk)` |
| Alias shorthand tags | `realistic(real\|realisim), photorealistic(photo_real)` |

## Tips

- Keep canonical names short and meaningful—they become folder names.
- Place the most important categories first; the first match wins.
- Avoid duplicate canonical names within the same list; only the first instance is used.
- Folder names built from tags are sanitized for filesystem safety and truncated to 50 characters.

## Troubleshooting

- **Unexpected folder name?** Check that the canonical name you want is placed before other matches.
- **Folder named `no tags`?** Every model tag was either missing or unusable (a comma-separated keyword dump, or longer than 50 characters). Add the tags you care about to your priority list so they match by name instead.
- **Alias not working?** Ensure the alias is inside parentheses and separated with `|`, e.g. `character(char|chars)`.
- **Validation error?** Look for missing parentheses or stray commas. Each entry must follow the `canonical(alias|alias)` pattern or just `canonical`.

With these basics you can quickly adapt Priority Tags to match your library’s organization style.
