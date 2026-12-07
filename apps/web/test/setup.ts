// Next.js resolves "server-only" at build time; under node --test it maps to an empty module.
import { registerHooks } from "node:module";
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(spec, ctx);
  },
});
