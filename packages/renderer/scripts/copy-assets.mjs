import { readFile, writeFile, mkdir } from "node:fs/promises";
import { compileBrowserCss } from "../../../scripts/browser-css-compat.mjs";

await mkdir(new URL("../dist/layout/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../dist/layout/layout.css", import.meta.url),
  compileBrowserCss(await readFile(new URL("../src/layout/layout.css", import.meta.url), "utf8")),
);
