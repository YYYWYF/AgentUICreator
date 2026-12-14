/// <reference path="./core-js-pure.d.ts" />

import { randomUUID } from "@ag-ui/client";
import findLast from "core-js-pure/stable/array/virtual/find-last.js";
import findLastIndex from "core-js-pure/stable/array/virtual/find-last-index.js";
import clone from "core-js-pure/stable/structured-clone.js";

// The AG-UI and Markdown adapters call these APIs directly. Install only
// missing browser methods, leaving native implementations and Node alone.
function provide(target: object, name: string, value: unknown): void {
  if (!(name in target)) {
    Object.defineProperty(target, name, { value, writable: true, configurable: true });
  }
}

if (typeof window !== "undefined") {
  provide(window, "structuredClone", clone);
  provide(window.crypto, "randomUUID", randomUUID);
  provide(Array.prototype, "findLast", findLast);
  provide(Array.prototype, "findLastIndex", findLastIndex);
}
