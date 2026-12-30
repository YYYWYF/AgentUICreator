import { applyYstLogin, planYstLogin, verifyYstLogin } from "@za38.03/agent-ui-creator/project/commands";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import type { ScaffoldPrompter } from "./prompts.js";

type Messages = typeof zhCN.scaffold;

export const accountOptions = {
  "with-account": { type: "boolean" }, "no-account": { type: "boolean" },
} as const;

export function accountPreference(values: { "with-account"?: boolean; "no-account"?: boolean }, messages: Messages) {
  if (values["with-account"] && values["no-account"]) throw new Error(messages.ystOptions);
  return values["with-account"] ? true : values["no-account"] ? false : undefined;
}

export async function askAccount(prompt: ScaffoldPrompter, messages: Messages) {
  return prompt.confirm({ message: messages.ystAccount, initialValue: true, fallbackDefault: "y" });
}

/** Apply only a freshly confirmed frontend plan. No model or backend tool is started. */
export async function addYstLogin(root: string, prompt: ScaffoldPrompter, messages: Messages,
  options: { account: boolean | undefined; preview: boolean; yes: boolean }, signal: AbortSignal) {
  const write = (line: string) => process.stdout.write(line + "\n");
  try {
    let account = options.account;
    let plan: Awaited<ReturnType<typeof planYstLogin>>;
    if (account !== undefined) {
      plan = await planYstLogin(root, { account });
    } else {
      const inspection = await planYstLogin(root);
      if (inspection.account === "review") throw new Error("YST_ACCOUNT_REVIEW_REQUIRED");
      if (inspection.account === "existing") {
        account = false;
        plan = inspection;
      } else if (!inspection.sidebarAvailable) {
        if (options.preview || options.yes || !prompt.isInteractive) throw new Error("YST_ACCOUNT_PLACEMENT_REQUIRED");
        write(messages.ystPlacementLoginOnly);
        account = false;
        plan = inspection;
      } else {
        account = !options.preview && !options.yes && prompt.isInteractive ? await askAccount(prompt, messages) : true;
        plan = account ? await planYstLogin(root, { account }) : inspection;
      }
    }
    if (plan.status === "already_current") {
      if (!(await verifyYstLogin(root, { account })).verified) throw new Error(messages.ystVerifyFailed);
      write(messages.ystCurrent);
      return;
    }
    write(root);
    write(messages.ystPlan);
    for (const file of plan.create) write("+ " + file);
    for (const { file, diff } of plan.edits) write(["~ " + file, ...diff].join("\n"));
    if (plan.applicationPlugins.length) write("+ applicationPlugins / yst-login");
    if (plan.account === "add") write("+ auth-account · " + messages.ystSidebar);
    if (plan.account === "existing") write(messages.ystExistingAccount);
    if (options.preview) return;
    if (!options.yes) {
      if (!prompt.isInteractive) throw new Error(messages.ystConfirmation);
      if (!await prompt.confirm({ message: messages.ystApply, initialValue: false, fallbackDefault: "n" })) {
        write(messages.pluginCancelled);
        return;
      }
    }
    await applyYstLogin(root, plan, { signal });
    if (!(await verifyYstLogin(root, { account })).verified) throw new Error(messages.ystVerifyFailed);
    write(messages.ystBackendHint);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = error.message.split(":")[0];
    const hint = code === "YST_STANDALONE_ONLY" ? messages.ystStandalone
      : code === "YST_ACCOUNT_PLACEMENT_REQUIRED" ? messages.ystPlacement
      : code === "YST_ACCOUNT_REVIEW_REQUIRED" ? messages.ystAccountReview
      : code === "PLUGIN_UNAVAILABLE" || code === "PLUGIN_ENABLEMENT_DEPENDENCIES_REQUIRED" ? messages.ystDependencies
      : code?.startsWith("YST_") ? messages.ystConflict : undefined;
    if (!hint) throw error;
    throw new Error(hint + " [" + error.message + "]", { cause: error });
  }
}
