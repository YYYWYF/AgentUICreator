import { readFileSync } from 'node:fs';
import { ContentPartSchema } from '@ag-ui/core/schemas';
import { defineScenario } from '../scenario.js';

// Synthetic inline media keeps installed Mock demos independent of repository files and external URLs.
const content: unknown = JSON.parse(readFileSync(
  new URL('./tool-result-content-array-sample.json', import.meta.url), 'utf8',
));
ContentPartSchema.array().parse(content);

export const toolResultContentArrayScenario = defineScenario({
  id: 'tool-result-content-array',
  title: 'Tool Result Content Array',
  description: 'TOOL_CALL_RESULT.content 直接返回标准内容块数组，由现有工具结果组件依次展示文字、图片、音频、视频和文件。',
  category: 'presentation',
  capabilities: ['tool'],
  resources: ['tool-group', 'tool-approval'],
  reference: {
    audience: 'backend',
    protocol: 'AG-UI',
    pattern: 'TOOL_CALL_RESULT.content → ContentPart[]',
    presentation: 'Agent UI Tool Result',
    eventFlow: ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT (ContentPart[])'],
    notes: [
      'content is a standard ContentPart array on the wire, not a JSON string.',
      'The existing tool-result fallback renders text, image, audio, video and document parts in order; no named Tool UI is required.',
      'Media and the downloadable document are synthetic inline data shipped with Creator; no external service is required.',
      'Expand the tool group and tool result to inspect the media players and file download.',
    ],
  },
  steps: [
    { type: 'message', text: '下面是同一次工具调用返回的文字、图片、音频、视频和文件。展开工具组查看结果。', intervalMs: 20 },
    {
      type: 'tool', name: 'preview_content_parts', args: { output: 'content-parts' },
      result: content, prepareDurationMs: 250, durationMs: 700,
    },
  ],
});
