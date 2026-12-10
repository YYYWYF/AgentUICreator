import { interrupt } from "@langchain/langgraph";
import { z } from "zod";
import { prepareDevelopmentWithConfirmation, type PrepareDevelopmentInput } from "./development-handler.js";
import type { ConfirmCreatorTool, ToolContext } from "./tool-handlers.js";

const answerSchema = z.object({ answers: z.record(z.string(), z.array(z.string())).optional() });

export const confirmBuiltinTool: ConfirmCreatorTool = async (name, steps, apply) => {
  const reply: unknown = interrupt({ kind: "ask_user_question", steps });
  if (name === "ask_user_question") return reply;
  return apply(answerSchema.parse(reply).answers ?? {});
};

export async function prepareDevelopment(context: ToolContext, input: PrepareDevelopmentInput) {
  const result = await prepareDevelopmentWithConfirmation(context, input, confirmBuiltinTool);
  return result as { status: "authorized" | "declined"; targetPluginId?: string };
}
