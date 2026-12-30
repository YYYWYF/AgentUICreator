import { z } from "zod";
import { applyYstLogin, planYstLogin } from "@za38.03/agent-ui-creator/project/commands";
import { type CreatorFileState, readCreatorFileState } from "./files/creatorFileState.js";
import { cancelExecution } from "./execution-decision.js";
import { defaultAgentMessages } from "./messages.js";
import type { AddCreatorTool, ConfirmCreatorTool, ToolContext } from "./tool-handlers.js";

export { planYstHost } from "@za38.03/agent-ui-creator/project/commands";
const name = "connect_yst_login";

/** Re-evaluate the real Host, application files and instance before a no-op receipt. */
export async function ystLoginStillCurrent(root: string, identity: string): Promise<boolean> {
  for (const account of [false, true]) {
    const current = await planYstLogin(root, { account });
    if (current.hash === identity && current.status === "already_current") return true;
  }
  return false;
}

/** Keep confirmation, cancellation and undo in the Agent. The project API owns all file edits. */
export function registerYstLogin(add: AddCreatorTool, context: ToolContext, confirm: ConfirmCreatorTool) {
  add(name, "一事通登录 / YST SSO for standalone apps. Preview first with preview=true. Ask about the sidebar account if unspecified. Set account=true to include it. preview=false requests approval. Frontend only.",
    z.object({ preview: z.boolean(), account: z.boolean().optional() }).strict(), async ({ preview, account = false }) => {
      if (context.readOnly && !preview) throw new Error("TOOL_PERMISSION_DENIED");
      const proposed = await planYstLogin(context.root, { account });
      const { hash, status, ...summary } = proposed;
      if (preview) return { ...summary, status, template: "platform", checked: ["index.html", "src/main.tsx", "src/AgentMount.tsx", "vite.config.ts"] };
      if (status === "already_current") {
        context.noChangeOutcome = { toolName: name, status, identity: hash };
        return { changed: false, ...summary };
      }
      const messages = context.messages ?? defaultAgentMessages;
      const key = "yst-" + hash;
      return confirm(name, [{ id: key, question: messages.ystQuestion, description: JSON.stringify(summary, null, 2),
        options: [{ id: "approve", label: messages.ystApply }, { id: "decline", label: messages.cancel }],
        selectionMode: "single", minSelections: 1, maxSelections: 1 }], async answers => {
        if (answers[key]?.[0] !== "approve") return cancelExecution(context, name);
        context.signal.throwIfAborted();
        await context.validation?.ensureBaseline();
        const { activity, root } = context;
        const before = new Map<string, CreatorFileState>();
        try {
          await applyYstLogin(root, proposed, { signal: context.signal, observer: {
            async before(files) {
              for (const file of files) {
                await activity.capture(file);
                before.set(file, await readCreatorFileState(root, file));
              }
            },
            async host(file, written) {
              activity.recordAfter(file, written);
              activity.revision++;
              await activity.observations.observe(file);
            },
            async after(files) {
              await activity.observeOperatorChanges(before, { changedPaths: files });
              for (const file of files) await activity.observations.observe(file);
            },
            async restored(file, state) {
              activity.recordAfter(file, state);
              await activity.observations.observe(file);
            },
            conflict(file, expected) {
              activity.recordAfter(file, expected);
              activity.unrecoverablePaths.add(file);
            },
            removedDirectory(dir) { activity.createdDirectories.delete(dir); },
          } });
        } catch (error) {
          if (error instanceof Error && "conflicts" in error && Array.isArray(error.conflicts)) {
            throw Object.assign(new Error(messages.ystRollbackConflict + " " + error.conflicts.join(", "), { cause: error }),
              { code: "CREATOR_RUN_FILE_CHANGED_EXTERNALLY" });
          }
          throw error;
        }
        return { status: "applied", ...summary };
      }, hash);
    });
}
