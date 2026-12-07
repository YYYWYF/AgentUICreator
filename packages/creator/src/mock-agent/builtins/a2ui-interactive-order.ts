import { defineScenario, type MockScenarioStep } from "../scenario.js";

// Standard v0.9 operations, matching the pinned Agent UI A2UI documentation.
// Every snapshot is self-contained because replace:true rebuilds its message state.
export function a2uiOrderSnapshot(status: "review" | "confirmed" | "cancelled" = "review"): MockScenarioStep {
  const interactive = status === "review";
  return {
    type: "activity-snapshot", messageId: "a2ui-order-message",
    activityType: "a2ui-surface", replace: true,
    content: { a2ui_operations: [
      { version: "v0.9", createSurface: { surfaceId: "order" } },
      { version: "v0.9", updateComponents: { surfaceId: "order", components: [
        ...(interactive ? [
          { id: "root", component: "Card", title: "确认订单", children: ["details", "divider", "total", "actions"] },
          { id: "details", component: "Column", gap: 2, children: ["product", "seats"] },
          { id: "product", component: "Row", align: "center", justify: "between", children: ["product-label", "product-value"] },
          { id: "product-label", component: "Text", variant: "caption", text: "产品" },
          { id: "product-value", component: "Text", text: { path: "/product" } },
          { id: "seats", component: "Row", align: "center", justify: "between", children: ["seats-label", "seats-value"] },
          { id: "seats-label", component: "Text", variant: "caption", text: "席位数" },
          { id: "seats-value", component: "Text", text: { path: "/seats" } },
          { id: "divider", component: "Divider" },
          { id: "total", component: "Row", align: "center", justify: "between", children: ["total-label", "total-value"] },
          { id: "total-label", component: "Text", variant: "caption", text: "总价" },
          { id: "total-value", component: "Text", text: { path: "/total" } },
          { id: "actions", component: "Row", justify: "end", children: ["cancel", "confirm"] },
          { id: "cancel", component: "Button", label: "取消", buttonStyle: "outline", action: { name: "cancel_order" } },
          { id: "confirm", component: "Button", label: "确认", variant: "primary", action: { name: "confirm_order" } },
        ] : [
          { id: "root", component: "Card", title: "订单状态", children: ["summary"] },
          { id: "summary", component: "Text", text: { path: "/summary" } },
        ]),
      ] } },
      { version: "v0.9", updateDataModel: { surfaceId: "order", path: "/", contents: interactive
        ? { product: "开发者套餐", seats: "5", total: "**50 美元** / 月" }
        : { summary: status === "confirmed" ? "订单已确认 ✓" : "订单已取消" },
      } },
    ] },
  };
}

export const a2uiInteractiveOrderScenario = defineScenario({
  id: "a2ui-interactive-order", title: "A2UI · Interactive Order Card",
  description: "A declarative Basic Catalog surface with native A2UI action continuation.",
  category: "presentation", capabilities: ["a2ui"],
  resources: ["a2ui"],
  reference: {
    audience: "frontend", protocol: "AG-UI 1.0 + A2UI v0.9",
    pattern: "ACTIVITY_SNAPSHOT → native conversion → present renderer → user action → forwardedProps.a2uiAction → continuation Run",
    presentation: "Interactive A2UI Surface", level: "advanced",
    eventFlow: ["RUN_STARTED", "ACTIVITY_SNAPSHOT", "RUN_FINISHED"],
    notes: ["Enable the a2ui UI Plugin. Confirmation and cancellation continue the same Thread. Historical cards remain read-only.", "Live and in-memory revisit only; persisted cold A2UI history requires a separate backend contract."],
  },
  steps: [a2uiOrderSnapshot()],
  a2uiActions: {
    branches: {
      confirm_order: [a2uiOrderSnapshot("confirmed")],
      cancel_order: [a2uiOrderSnapshot("cancelled")],
    },
    fallback: [{ type: "message", text: "未知的订单操作。" }],
  },
});
