/// <reference lib="es2023.array" />

declare module "core-js-pure/stable/array/virtual/find-last.js" {
  const findLast: ReadonlyArray<unknown>["findLast"];
  export default findLast;
}

declare module "core-js-pure/stable/array/virtual/find-last-index.js" {
  const findLastIndex: ReadonlyArray<unknown>["findLastIndex"];
  export default findLastIndex;
}

declare module "core-js-pure/stable/structured-clone.js" {
  const clone: typeof globalThis.structuredClone;
  export default clone;
}
