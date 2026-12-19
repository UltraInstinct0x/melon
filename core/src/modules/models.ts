/**
 * Models module: the Studio's speech and text recognition files, downloaded on first use (core/src/models). The page asks
 * `models.status` / `models.ensure`, then reads the files from the Core's `/models/<id>/<path>` route.
 */
import { join } from "node:path";
import type { CoreContext } from "../ctx.js";
import { MODEL_BUNDLES } from "../models/manifest.js";
import { ModelStore } from "../models/store.js";
import type { CoreModule, ModuleFactory } from "./module.js";

export const modelsModule: ModuleFactory = (ctx: CoreContext): CoreModule => {
  const store = (ctx.runtime.models ??= new ModelStore({
    dir: join(ctx.config.home, "models"),
    bundles: MODEL_BUNDLES,
    base: process.env.MELON_MODELS_BASE || undefined,
  }));
  const id = (v: unknown): string => {
    if (typeof v !== "string" || !MODEL_BUNDLES.some((b) => b.id === v)) throw new Error("Unknown model.");
    return v;
  };
  return {
    name: "models",
    handlers: {
      "models.status": ({ id: m }) => store.status(id(m)),
      "models.ensure": ({ id: m }) => store.ensure(id(m)),
      "models.cancel": ({ id: m }) => {
        store.cancel(id(m));
      },
      "models.remove": ({ id: m }) => {
        store.remove(id(m));
      },
    },
  };
};
