import { createServer as createViteServer } from 'vite';
import { EventSchemas } from '@ag-ui/core/schemas';
import type { RunAgentInput } from '@ag-ui/core';
import { expect, it } from 'vitest';
import { createMockAgentVitePlugin, listOfficialMockScenarios } from '../../src/mock-agent/index.js';
import { runMockScenario } from '../../src/mock-agent/scenario-runner.js';
import { resolveOfficialResource } from '@za38.03/agent-ui-creator/project/resources';

const input: RunAgentInput = {
  threadId: 'content-array-thread', runId: 'content-array-run',
  messages: [], tools: [], context: [], state: {}, forwardedProps: {},
};

it('lists the built-in demo and serves actual standard content parts through its HTTP endpoint', async () => {
  const scene = listOfficialMockScenarios().find(scene => scene.id === 'tool-result-content-array');
  expect(scene).toMatchObject({ category: 'presentation', resources: ['tool-group', 'tool-approval'] });
  for (const resource of scene?.resources ?? []) expect(resolveOfficialResource(resource)).toBeDefined();
  const server = await createViteServer({ configFile: false,
    plugins: [createMockAgentVitePlugin({ endpoint: '/agent', defaultScenarioId: 'tool-result-content-array' })],
    server: { host: '127.0.0.1', port: 0, watch: null, ws: false },
  });
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0];
    if (!origin) throw new Error('MOCK_TEST_SERVER_URL_MISSING');
    const response = await fetch(new URL('/agent?speed=0', origin), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    expect(response.ok).toBe(true);
    const events = (await response.text()).split('\n').filter(line => line.startsWith('data: '))
      .map(line => EventSchemas.parse(JSON.parse(line.slice(6)) as unknown));
    const results = events.filter(event => event.type === 'TOOL_CALL_RESULT');
    expect(results).toHaveLength(1);
    const result = results[0];
    if (!result || typeof result.content === 'string') throw new Error('EXPECTED_CONTENT_PARTS_ARRAY');
    expect(result.content.map(part => part.type)).toEqual(['text', 'image', 'audio', 'video', 'document']);
    for (const part of result.content) {
      if (part.type === 'text') continue;
      expect(part.source.type).toBe('data');
      if (part.source.type !== 'data') throw new Error('EXPECTED_SELF_CONTAINED_MEDIA');
      const bytes = Buffer.from(part.source.value, 'base64');
      expect(bytes.length).toBeGreaterThan(0);
      if (part.type === 'audio') expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
      if (part.type === 'video') expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3');
      if (part.type === 'document') expect(bytes.toString('utf8')).toContain('ContentPart[]');
    }
    expect(events.find(event => event.type === 'TOOL_CALL_START')).toMatchObject({ toolCallId: result.toolCallId });
    expect(events.at(-1)).toMatchObject({ type: 'RUN_FINISHED', outcome: { type: 'success' } });
  } finally { await server.close(); }
});

it.each([{ result: { count: 3 } }, { result: ['first', 'second'] }])('keeps ordinary business JSON serialized: %j', async ({ result }) => {
  const events = [];
  for await (const event of runMockScenario(input, { id: 'business-json', title: 'Business JSON', steps: [
    { type: 'tool', name: 'business', args: {}, result },
  ] }, { timingScale: 0 })) events.push(event);
  expect(events.find(event => event.type === 'TOOL_CALL_RESULT')).toMatchObject({ content: JSON.stringify(result) });
});
