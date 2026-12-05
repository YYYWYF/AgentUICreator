import type { Plugin } from "postcss";

export const browserCssTarget: "chrome108";
export function compileBrowserCss(source: string, filename?: string): string;
export function browserCssPlugin(): Plugin;
