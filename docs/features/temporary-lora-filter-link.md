# Temporary model library links

Third-party frontends can open the LoRA or Checkpoint library with an initial Base Model filter or folder by adding query parameters to the `/loras` or `/checkpoints` URL. Use one or more `base_model` parameters to set the Base Model filter:

```text
/loras?base_model=Flux.1%20D
/loras?base_model=Krea%202
/loras?base_model=SDXL&base_model=Pony
/checkpoints?base_model=Flux.1%20D
/checkpoints?base_model=SDXL&base_model=Pony
```

Repeated parameters select multiple Base Models, using the same OR semantics as the filter panel. Values must be URL-encoded and exactly match the Base Model values stored in the library's model metadata. The integration does not define aliases such as `ILL` or `FLUX`.

A frontend can discover the values currently present in the library through the existing endpoint:

```text
GET /api/lm/loras/base-models?limit=0
GET /api/lm/checkpoints/base-models?limit=0
```

Each returned entry has a `name` suitable for the `base_model` query parameter and a `count` of matching models. An unknown value, or a value with no matching models, produces an empty result; it does not silently remove the filter.

## Folder links

Use `folder` to open a specific folder, either alone or together with `base_model`:

```text
/loras?folder=Styles%2FCharacters%2FAnime
/loras?base_model=Flux.1%20D&folder=Styles%2FCharacters%2FAnime
/checkpoints?base_model=Flux.1%20D&folder=Flux%2FRealistic
```

The value is the folder-relative path shown in the LoRA Manager sidebar, not an absolute filesystem path. Encode nested `/` separators as `%2F`. The folder must already exist; an unknown folder produces an empty result rather than silently opening another folder. Use `folder=` to select the library root explicitly.

A Base-Model-only link remains library-wide. When `folder` is present, it replaces that library-wide behavior for the temporary view.

## Temporary launch behavior

When at least one non-empty `base_model` parameter or a `folder` parameter is present, LoRA Manager:

- replaces the initial Base Model selection when `base_model` values are provided;
- temporarily suspends the saved folder filter for a Base-Model-only link, or selects the folder specified by `folder`;
- leaves other preferences, including sorting and the other filter categories, intact;
- suppresses Recipe and View Local Versions session filters for the temporary view;
- does not write the initial Base Model or folder overrides to `localStorage`.

Opening `/loras` or `/checkpoints` without either parameter retains the normal behavior and restores the saved browsing preferences. Reloading a URL that still contains launch parameters reapplies the temporary view. If the user subsequently changes filters or selects a folder, those deliberate actions follow the normal preference-saving behavior.

This is only an initial-view integration. It does not select a model, copy syntax, or change the calling workflow. The existing `/loras#model=<file_path>` detail link is independent and remains supported.
