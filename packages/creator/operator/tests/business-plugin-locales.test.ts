// @vitest-environment node
import { expect, it } from "vitest";
import { businessPluginFiles } from "../src/project/business-plugin-create";
import { inspectBusinessResources, inspectSharedLocales } from "../src/project/business-plugin-locales";
import { sourcePlacements } from "../src/project/business-plugin-placement";
import { collectAppUIPluginLocations, parseAppUIModel } from "../src/framework/contracts/app-ui-model";

it("reports language coverage, fallback keys, broken references and mismatched placeholders", () => {
  const plain = businessPluginFiles({ pluginId: "card", template: "view" });
  expect(inspectBusinessResources("card", plain).localization).toBeUndefined();
  const files = businessPluginFiles({ pluginId: "card", template: "view", withLocales: true });
  const inspect = () => inspectBusinessResources("card", files);
  expect(inspect().localization).toEqual({ defaultLocale: "zh-CN", supportedLocales: ["zh-CN", "en-US"] });
  files.set("locales/zh-CN.json", Buffer.from('{"label":"姓名 {name}", "title":"页面"}'));
  expect(inspect).toThrow("LOCALE_INVALID");
  files.set("locales/en-US.json", Buffer.from('{"label":"Name {name}"}'));
  expect(inspect().missing).toEqual(["title"]);
  files.set("locales/en-US.json", Buffer.from('{"unknown":"bad"}'));
  expect(inspect).toThrow("LOCALE_INVALID");
  files.set("locales/en-US.json", Buffer.from('invalid'));
  expect(inspect).toThrow("LOCALE_INVALID");
  files.delete("locales/en-US.json");
  expect(inspect).toThrow("LOCALE_INVALID");
  files.set("locales/messages.ts", Buffer.from('import zh from "./zh-CN.json"; export function messages() { return zh; }'));
  expect(inspect().localization).toEqual({ defaultLocale: "zh-CN", supportedLocales: ["zh-CN"] });
  files.set("locales/zh-CN.json", Buffer.from('{"title":"页面"}'));
  expect(inspect).toThrow("LOCALE_INVALID");
  files.delete("locales/zh-CN.json");
  files.set("locales/messages.ts", Buffer.from('import en from "./en-US.json"; export function messages() { return en; }'));
  files.set("locales/en-US.json", Buffer.from('{"label":"Name"}'));
  expect(inspect().localization).toEqual({ defaultLocale: "en-US", supportedLocales: ["en-US"] });
});

it("reports the npm dependency and skips services without copy", () => {
  const npm = businessPluginFiles({ pluginId: "card", template: "view", npm: "@team/components/card", member: "Card" });
  expect(inspectBusinessResources("card", npm).dependencies).toEqual([{ name: "@team/components" }]);
  const dotted = businessPluginFiles({ pluginId: "chart", template: "view" });
  dotted.set("index.tsx", Buffer.from('import Chart from "chart.js/auto"; import merge from "lodash.merge"; export const x = [Chart, merge];'));
  expect(inspectBusinessResources("chart", dotted).dependencies).toEqual([{ name: "chart.js" }, { name: "lodash.merge" }]);
  const service = businessPluginFiles({ pluginId: "data", template: "service" });
  expect(inspectBusinessResources("data", service).localization).toBeUndefined();
});

it("extracts slot and sibling candidates, including disabled instances, without copying source IDs", () => {
  const locations = collectAppUIPluginLocations(parseAppUIModel({
    root: { type: "slot", plugins: [
      { pluginId: "parent", slots: { actions: [{ pluginId: "item", enabled: false }] } },
      { pluginId: "item" },
    ] },
  }));
  expect(sourcePlacements("item", locations)).toEqual([
    { type: "plugin_slot", parentPluginId: "parent", slot: "actions" },
    { type: "sibling", anchorPluginId: "parent", relation: "after" },
  ]);
});

it("validates shared bundle locale folders and reports missing fallback keys", () => {
  const shared = new Map<string, Uint8Array>([
    ["locales/zh-CN.json", Buffer.from('{"title":"专家","hint":"你好 {user}"}')],
    ["locales/en-US.json", Buffer.from('{"title":"Expert"}')],
  ]);
  expect(inspectSharedLocales("card", shared)).toEqual({
    localization: { defaultLocale: "zh-CN", supportedLocales: ["zh-CN", "en-US"] },
    missing: ["hint"],
  });
  shared.set("locales/en-US.json", Buffer.from('{"title":"Expert","hint":"Hi {other}"}'));
  expect(() => inspectSharedLocales("card", shared)).toThrow("LOCALE_INVALID");
});

it("reports only common languages across shared folders and local dictionaries", () => {
  const en = Buffer.from('{"label":"Title"}');
  const zh = Buffer.from('{"label":"标题"}');
  const shared = new Map([
    ["locales/a/zh-CN.json", zh], ["locales/a/en-US.json", en], ["shared/locales/b/en-US.json", en],
  ]);
  const english = { defaultLocale: "en-US", supportedLocales: ["en-US"] };
  expect(inspectSharedLocales("card", shared).localization).toEqual(english);
  const local = businessPluginFiles({ pluginId: "card", template: "view", withLocales: true });
  const inspect = () => inspectSharedLocales("card", shared, inspectBusinessResources("card", local));
  expect(inspect().localization).toEqual(english);
  shared.delete("locales/a/en-US.json");
  expect(inspect()).toMatchObject({ localization: undefined, noCommonLocale: true });
  shared.delete("shared/locales/b/en-US.json");
  local.delete("locales/zh-CN.json");
  local.set("locales/messages.ts", Buffer.from('import en from "./en-US.json"; export function messages() { return en; }'));
  expect(inspect().localization).toBeUndefined();
});
