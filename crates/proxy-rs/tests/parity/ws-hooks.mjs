// Module resolve hook (registered by fetch-redirect.mjs): every `import … from "ws"` in the Node
// proxy and server/ resolves to ws-shim.mjs, whose WebSocket client sends the Dhan feed and Kite
// ticker connections to the parity mocks. The shim itself gets the real package.
const SHIM = new URL("./ws-shim.mjs", import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (specifier === "ws" && context.parentURL !== SHIM) return { url: SHIM, shortCircuit: true };
  return next(specifier, context);
}
