import { tool } from "@langchain/core/tools";
import { isGraphInterrupt } from "@langchain/langgraph";
import { createCreatorToolHandlers, type ToolContext } from "./tool-handlers.js";
import { confirmBuiltinTool } from "./development-tools.js";

export { TOOL_GROUPS, visibleTool, verificationToolDisabled, type ToolContext } from "./tool-handlers.js";

// LangChain wraps ToolCall envelopes in ToolMessage. Direct structured args
// keep the string result produced by the shared handlers.
type CreatorLangChainTool = { invoke(input: Record<string, unknown>): Promise<string> } & ReturnType<typeof tool>;

export async function createTools(context: ToolContext) {
  const handlers = await createCreatorToolHandlers(context, {
    confirm: confirmBuiltinTool,
    rethrowError: isGraphInterrupt,
  });
  return [...handlers.values()].map(handler => tool((input: unknown) => handler.run(input), {
    name: handler.name, description: handler.description, schema: handler.schema,
  }) as CreatorLangChainTool);
}
