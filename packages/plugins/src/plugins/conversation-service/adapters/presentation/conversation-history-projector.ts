// 把已保存的会话详情转换为 Runtime 可导入的历史消息。
import {
  projectLangChainHistory,
  type ConversationMessage,
} from "@za38.03/agent-ui-runtime";

import type { ConversationDetail } from "./contract.js";

function normalizeHistoryMessage(message: unknown): unknown {
  if (
    typeof message !== "object" || message === null ||
    !("type" in message) || message.type !== "ai" ||
    !("content" in message) || typeof message.content !== "string"
  ) return message;

  const content = message.content.trimStart();
  // 只拆分模型回答开头的 <think>...</think> 思考标签；用户消息、代码示例或正文中间出现的标签保持原样。
  if (!content.startsWith("<think>")) return message;

  const end = content.indexOf("</think>", "<think>".length);
  const reasoning = content.slice("<think>".length, end < 0 ? undefined : end).trim();
  const text = end < 0 ? "" : content.slice(end + "</think>".length).trimStart();
  return {
    ...message,
    content: [
      ...(reasoning ? [{ type: "reasoning", reasoning }] : []),
      ...(text ? [{ type: "text", text }] : []),
    ],
  };
}

/** 将后端返回的历史记录转换成界面可渲染的消息列表；如果后端历史格式有特殊字段，在这里预处理。 */
export function projectConversationDetail(
  detail: ConversationDetail,
): ConversationMessage[] {
  switch (detail.history.format) {
    case "langchain":
      return projectLangChainHistory(detail.history.messages.map(normalizeHistoryMessage))
        .filter(message => message.role !== "assistant" || message.content.length > 0);
  }
}
