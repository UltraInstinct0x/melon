/**
 * The Cursor model catalog as Melon's model list, and a Melon model + effort back as the SDK's selection.
 * Ported from T3 Code's sdkModel.ts and status.ts (MIT, Copyright (c) 2026 T3 Tools Inc.).
 */
import type { ModelListItem, ModelSelection } from "@cursor/sdk";
import type { ModelInfo } from "@melon/types";

/** Melon model ids carry this: the catalog's own ids ("gpt-5", "claude-…") belong to other platforms too. */
export const GROK_PREFIX = "cursor:";
export const GROK_AUTO = `${GROK_PREFIX}auto`;

const EFFORT_IDS = ["effort", "reasoning"];
const effortParam = (m: ModelListItem) => m.parameters?.find((p) => EFFORT_IDS.includes(p.id));
const defaultParams = (m: ModelListItem) => m.variants?.find((v) => v.isDefault)?.params ?? [];

export function grokModels(catalog: ModelListItem[]): ModelInfo[] {
  const models = catalog.map((m): ModelInfo => {
    const effort = effortParam(m);
    const def = effort ? defaultParams(m).find((p) => p.id === effort.id)?.value : undefined;
    return {
      id: GROK_PREFIX + (m.id === "default" ? "auto" : m.id),
      label: m.displayName || m.id,
      harness: "cursor",
      available: true,
      ...(m.description ? { description: m.description } : {}),
      ...(effort ? { efforts: effort.values.map((v) => v.value) } : {}),
      ...(def ? { defaultEffort: def } : {}),
    };
  });
  if (!models.some((m) => m.id === GROK_AUTO)) models.unshift({ id: GROK_AUTO, label: "Auto", harness: "cursor", available: true });
  return models;
}

/**
 * Every catalog parameter is sent (some plans refuse a run that leaves one unset), at its default except the effort the
 * person picked, with Fast off. Max Mode comes from the catalog, since the SDK's own list is never refreshed.
 */
export function grokSelection(modelId: string | undefined, effort: string | undefined, catalog: ModelListItem[] = []): ModelSelection {
  const raw = (modelId || "auto").replace(GROK_PREFIX, "");
  const id = raw === "auto" ? "default" : raw;
  const model = catalog.find((m) => m.id === id || m.aliases?.includes(id));
  const params = (model?.parameters ?? []).flatMap((p) => {
    const value =
      EFFORT_IDS.includes(p.id) && effort && p.values.some((v) => v.value === effort)
        ? effort
        : p.id === "fast"
          ? "false"
          : defaultParams(model!).find((d) => d.id === p.id)?.value;
    return value === undefined ? [] : [{ id: p.id, value }];
  });
  const variants = params.length ? (model?.variants ?? []).filter((v) => params.every((p) => v.params.some((c) => c.id === p.id && c.value === p.value))) : [];
  const maxMode = variants.length > 0 && variants.every((v) => (v as { isMaxMode?: boolean }).isMaxMode === true);
  return { id, ...(params.length ? { params } : {}), ...(maxMode ? { maxMode: true } : {}) } as ModelSelection;
}
