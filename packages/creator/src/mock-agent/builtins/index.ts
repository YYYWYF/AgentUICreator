import { a2uiFormControlsScenario } from "./a2ui-form-controls.js";
import { a2uiInteractiveOrderScenario } from "./a2ui-interactive-order.js";
import { toolTimelineThinkingScenario, thinkingPlaceholderScenario } from "./tool-timeline-thinking.js";
import { composerMentionContextScenario } from "./composer-mention-context.js";
import { webSearchScenario } from "./web-search.js";
import { retrievalChunksScenario } from "./retrieval-chunks.js";
import { composerMentionScenario } from "./composer-mention.js";
import { composerSlashScenario } from "./composer-slash.js";
import { quoteReplyScenario } from "./quote-reply.js";
import { sourceCitationsScenario } from "./source-citations.js";
import { multimodalInputScenario } from "./multimodal-input.js";
import { fileOutputScenario } from "./file-output.js";
import { toolResultContentArrayScenario } from './tool-result-content-array.js';
import { frontendToolFillFormScenario } from "./frontend-tool-fill-form.js";
import { askUserQuestionScenario } from "./ask-user-question.js";
import { frontendToolOpenDialogScenario } from "./frontend-tool-open-dialog.js";
import { concurrentConversationsScenario } from "./concurrent-conversations.js";
import { multiMessageResponseScenario } from "./multi-message-response.js";
import { cancelBeforeFirstOutputScenario } from "./cancel-before-first-output.js";
import { agentPlanScenario } from "./agent-plan.js";
import { agentStatusScenario } from "./agent-status.js";
import { dataMessageChartScenario } from "./data-message-chart.js";
import { contextRetrievalScenario } from "./context-retrieval.js";
import { agentStateSyncScenario } from "./agent-state-sync.js";
import { approvalLegacyScenario, approvalResumeScenario } from "./approval-resume.js";
import { multiToolScenario } from "./multi-tool.js";
import { nestedSubagentConversationScenario } from "./nested-subagent-conversation.js";
import { nestedSubagentErrorScenario } from "./nested-subagent-error.js";
import { nestedSubagentRecursiveScenario } from "./nested-subagent-recursive.js";
import { nestedSubagentTaskGroupScenario } from "./nested-subagent-task-group.js";
import { parallelToolsScenario } from "./parallel-tools.js";
import { reasoningChatScenario } from "./reasoning-chat.js";
import { reasoningLongPreviewScenario } from "./reasoning-long-preview.js";
import { reasoningToolSuccessScenario } from "./reasoning-tool-success.js";
import { simpleChatScenario } from "./simple-chat.js";
import { messageSpeakerScenario } from "./message-speaker.js";
import { resumableAgentPlanScenario } from "./resumable-agent-plan.js";
import { resumableLongRunScenario } from "./resumable-long-run.js";
import { markdownShowcaseScenario } from "./markdown-showcase.js";
import { subagentLifecycleScenario } from "./subagent-lifecycle.js";
import { toolErrorScenario } from "./tool-error.js";
import { toolLongRunningScenario } from "./tool-long-running.js";
import { toolResultStreamScenario } from './tool-result-stream.js';
import type { MockScenario } from "../scenario.js";

export {
  a2uiFormControlsScenario, a2uiInteractiveOrderScenario,
  toolTimelineThinkingScenario, thinkingPlaceholderScenario,
  composerMentionContextScenario,
  webSearchScenario,
  retrievalChunksScenario,
  composerMentionScenario,
  composerSlashScenario,
  quoteReplyScenario,
  sourceCitationsScenario,
  cancelBeforeFirstOutputScenario,
  fileOutputScenario,
  toolResultContentArrayScenario,
  multimodalInputScenario,
  frontendToolOpenDialogScenario,
  frontendToolFillFormScenario,
  askUserQuestionScenario,
  concurrentConversationsScenario,
  multiMessageResponseScenario,
  agentPlanScenario,
  agentStatusScenario,
  dataMessageChartScenario,
  contextRetrievalScenario,
  agentStateSyncScenario,
  approvalResumeScenario,
  approvalLegacyScenario,
  multiToolScenario,
  nestedSubagentConversationScenario,
  nestedSubagentErrorScenario,
  nestedSubagentRecursiveScenario,
  nestedSubagentTaskGroupScenario,
  parallelToolsScenario,
  reasoningChatScenario,
  reasoningLongPreviewScenario,
  reasoningToolSuccessScenario,
  simpleChatScenario,
  messageSpeakerScenario,
  resumableAgentPlanScenario,
  resumableLongRunScenario,
  markdownShowcaseScenario,
  subagentLifecycleScenario,
  toolErrorScenario,
  toolLongRunningScenario,
  toolResultStreamScenario,
};

export const backendReferenceMockScenarios: MockScenario[] = [
  toolResultContentArrayScenario,
  composerMentionContextScenario,
  webSearchScenario,
  retrievalChunksScenario,
  sourceCitationsScenario,
  multimodalInputScenario,
  concurrentConversationsScenario,
  simpleChatScenario,
  messageSpeakerScenario,
  markdownShowcaseScenario,
  reasoningChatScenario,
  reasoningToolSuccessScenario,
  parallelToolsScenario,
  toolResultStreamScenario,
  toolErrorScenario,
  approvalResumeScenario,
  approvalLegacyScenario,
  agentStateSyncScenario,
  nestedSubagentConversationScenario,
];

export const frontendPresentationMockScenarios: MockScenario[] = [
  a2uiFormControlsScenario, a2uiInteractiveOrderScenario,
  toolTimelineThinkingScenario, thinkingPlaceholderScenario,
  cancelBeforeFirstOutputScenario,
  fileOutputScenario,
  frontendToolOpenDialogScenario,
  frontendToolFillFormScenario,
  askUserQuestionScenario,
  multiMessageResponseScenario,
  dataMessageChartScenario,
  contextRetrievalScenario,
  nestedSubagentTaskGroupScenario,
  agentPlanScenario,
  agentStatusScenario,
  nestedSubagentRecursiveScenario,
  nestedSubagentErrorScenario,
];

export const showcaseMockScenarios: MockScenario[] = [
  // Public demos teach Agent conversation flows. Pure Composer/Quote UI
  // fixtures stay individually exported for component development only.
  ...backendReferenceMockScenarios,
  ...frontendPresentationMockScenarios,
];

export const mockRegressionScenarios: MockScenario[] = [
  // Run recovery demos are temporarily internal-only.
  resumableLongRunScenario,
  resumableAgentPlanScenario,
  reasoningLongPreviewScenario,
  multiToolScenario,
  toolLongRunningScenario,
  subagentLifecycleScenario,
];

export const builtinMockScenarios: MockScenario[] = [
  ...showcaseMockScenarios,
  ...mockRegressionScenarios,
];
