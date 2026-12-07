import { defineScenario, type MockScenarioStep } from "../scenario.js";

const tripTypes = [{ label: "商务", value: "business" }, { label: "个人", value: "personal" }];
const destinations = [{ label: "东京", value: "tokyo" }, { label: "首尔", value: "seoul" }];
const receiptSurfaceId = "trip-receipt";

/** Only components supported by the pinned official A2UI Basic Catalog. */
export function a2uiFormControlsSnapshot(): MockScenarioStep {
  const labels = { name: "姓名", departure: "出发日期", type: "出行类型", destination: "目的地" };
  return {
    type: "activity-snapshot", messageId: "a2ui-form-controls-message",
    activityType: "a2ui-surface", replace: true,
    content: { a2ui_operations: [
      { version: "v0.9", createSurface: { surfaceId: "trip" } },
      { version: "v0.9", updateComponents: { surfaceId: "trip", components: [
        { id: "root", component: "Card", title: "行程偏好", children: ["details", "details-divider", "preferences", "save-divider", "save"] },
        { id: "details", component: "Column", gap: 3, children: ["name-field", "departure-field"] },
        { id: "name-field", component: "Column", gap: 1, children: ["name-label", "name"] },
        { id: "name-label", component: "Text", variant: "caption", text: labels.name },
        { id: "name", component: "TextField", label: labels.name, text: { path: "/name" }, placeholder: "张三" },
        { id: "departure-field", component: "Column", gap: 1, children: ["departure-label", "departure"] },
        { id: "departure-label", component: "Text", variant: "caption", text: labels.departure },
        { id: "departure", component: "DateTimeInput", label: labels.departure, value: { path: "/departure" } },
        { id: "details-divider", component: "Divider" },
        { id: "preferences", component: "Column", gap: 3, children: ["type-field", "destination-field", "extras"] },
        { id: "type-field", component: "Column", gap: 1, children: ["type-label", "type"] },
        { id: "type-label", component: "Text", variant: "caption", text: labels.type },
        { id: "type", component: "ChoicePicker", label: labels.type, variant: "mutuallyExclusive", value: { path: "/tripType" }, options: tripTypes },
        { id: "destination-field", component: "Column", gap: 1, children: ["destination-label", "destination"] },
        { id: "destination-label", component: "Text", variant: "caption", text: labels.destination },
        { id: "destination", component: "ChoicePicker", label: labels.destination, variant: "mutuallyExclusive", value: { path: "/destination" }, options: destinations },
        { id: "extras", component: "CheckBox", label: "机场接送", value: { path: "/transfer" } },
        { id: "save-divider", component: "Divider" },
        { id: "save", component: "Button", label: "保存", variant: "primary", block: true, action: { name: "save_trip", context: { preferences: { path: "/" } } } },
      ] } },
      { version: "v0.9", updateDataModel: { surfaceId: "trip", path: "/", contents: {
        name: "", tripType: "business", destination: "tokyo", departure: "2026-12-02", transfer: true,
      } } },
    ] },
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function tripReceipt(context: Record<string, unknown>, preferences: Record<string, unknown>): MockScenarioStep {
  const { name, tripType, destination, departure, transfer } = preferences;
  const typeLabel = tripTypes.find(option => option.value === tripType)?.label;
  const destinationLabel = destinations.find(option => option.value === destination)?.label;
  const date = typeof departure === "string" && /^\d{4}-\d{2}-\d{2}$/.test(departure) ? departure : undefined;
  // Keep user-entered names literal in the Markdown summary.
  const traveler = typeof name === "string" ? name.trim().replace(/\s+/g, " ").replace(/[!-/:-@\[-`{-~]/g, "\\$&") : "";
  const itinerary = [typeLabel && `${typeLabel}出行`, destinationLabel].filter(Boolean).join(" · ");
  const details = [
    date && `${date} 出发`,
    typeof transfer === "boolean" && (transfer ? "已选机场接送" : "未选机场接送"),
  ].filter(Boolean).join(" · ");
  const summary = [
    itinerary && `**${itinerary}**`,
    details,
    traveler && `出行人：${traveler}`,
  ].filter(Boolean).join("\n\n");
  const raw = `\`\`\`json\n${JSON.stringify(context, null, 2)}\n\`\`\``;
  return {
    type: "activity-snapshot", messageId: "a2ui-form-controls-receipt",
    activityType: "a2ui-surface", replace: true,
    content: { a2ui_operations: [
      { version: "v0.9", createSurface: { surfaceId: receiptSurfaceId } },
      { version: "v0.9", updateComponents: { surfaceId: receiptSurfaceId, components: [
        { id: "root", component: "Card", title: "行程偏好已保存", child: "receipt-tabs" },
        { id: "receipt-tabs", component: "Tabs", tabs: [
          { title: "保存摘要", child: "summary" },
          { title: "查看原始提交数据", child: "raw" },
        ] },
        { id: "summary", component: "Text", text: { path: "/summary" } },
        { id: "raw", component: "Text", text: { path: "/raw" } },
      ] } },
      { version: "v0.9", updateDataModel: { surfaceId: receiptSurfaceId, path: "/", contents: {
        summary: summary || "已收到行程偏好。",
        raw,
      } } },
    ] },
  };
}

export const a2uiFormControlsScenario = defineScenario({
  id: "a2ui-form-controls", title: "A2UI · Form Controls",
  description: "Official Basic Catalog controls, using native surface conversion and action continuation.",
  category: "presentation", capabilities: ["a2ui"],
  resources: ["a2ui"],
  reference: {
    audience: "frontend", protocol: "AG-UI 1.0 + A2UI v0.9",
    pattern: "ACTIVITY_SNAPSHOT → official converter → styled Generative UI → native A2UI action",
    presentation: "A2UI Form Controls", level: "advanced",
    eventFlow: ["RUN_STARTED", "ACTIVITY_SNAPSHOT", "RUN_FINISHED"],
    notes: [
      "Enable the a2ui UI Plugin. Save sends the edited form values in forwardedProps.a2uiAction.userAction.context.",
      "ChoicePicker uses the installed vocabulary presentation. Form bindings and action context use the same Surface data model.",
      "Cold history Activity persistence is outside the current application history contract.",
    ],
  },
  steps: [a2uiFormControlsSnapshot()],
  async prepareRun(input) {
    const action = asRecord(asRecord(input.forwardedProps?.a2uiAction)?.userAction);
    if (action?.name !== "save_trip") return {};
    const context = asRecord(action.context);
    const preferences = asRecord(context?.preferences);
    if (!context || !preferences) return { steps: [{ type: "message", text: "未收到行程偏好，请重新提交。" }] };
    return { steps: [tripReceipt(context, preferences)] };
  },
});
