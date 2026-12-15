import type { Plugin } from "postcss";

export const minimumChrome: 94;
export const browserCssTarget: "chrome94";
export function compileLayerFallback(compiled: string): string;
export function compileBrowserCss(source: string, filename?: string): string;
export function compileThemeCss(source: string, filename?: string): string;
export function browserCssPlugin(): Plugin;
