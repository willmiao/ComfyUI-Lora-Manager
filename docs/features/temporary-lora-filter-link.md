# Temporary Base Model filter links

Third-party frontends can open the LoRA library with an initial Base Model filter by adding one or more `base_model` query parameters to the `/loras` URL:

```text
/loras?base_model=Flux.1%20D
/loras?base_model=Krea%202
/loras?base_model=SDXL&base_model=Pony
```

Repeated parameters select multiple Base Models, using the same OR semantics as the filter panel. Values must be URL-encoded and exactly match the Base Model values stored in the library's model metadata. The integration does not define aliases such as `ILL` or `FLUX`.

A frontend can discover the values currently present in the library through the existing endpoint:

```text
GET /api/lm/loras/base-models?limit=0
```

Each returned entry has a `name` suitable for the `base_model` query parameter and a `count` of matching LoRAs. An unknown value, or a value with no matching LoRAs, produces an empty result; it does not silently remove the filter.

## Temporary launch behavior

When at least one non-empty `base_model` parameter is present, LoRA Manager:

- replaces the initial Base Model selection with the values from the URL;
- temporarily suspends the saved folder filter so matching LoRAs in every folder are visible;
- leaves other preferences, including sorting and the other filter categories, intact;
- suppresses Recipe and View Local Versions session filters for the temporary view;
- does not write the initial Base Model or folder overrides to `localStorage`.

Opening `/loras` without `base_model` retains the normal behavior and restores the saved browsing preferences. Reloading a URL that still contains `base_model` reapplies the temporary view. If the user subsequently changes filters or selects a folder, those deliberate actions follow the normal preference-saving behavior.

This is only an initial-view integration. It does not select a LoRA, copy syntax, or change the calling workflow. The existing `/loras#model=<file_path>` detail link is independent and remains supported.
