import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentUILocaleProvider } from '../src/locale';
import { messageGroupBy, taskAwareGroupBy } from '../src/plugins/conversation-surface/adapters/presentation/thread/assistant-message-groups';
import { a2uiSchema, defineA2uiComponent, createA2uiReadOnlyRenderer, createA2uiRenderer, hasA2uiControls, hasA2uiMixedInputs } from '../src/plugins/a2ui/adapters/presentation/renderer';
import { CanonicalA2ui } from '../src/plugins/a2ui/adapters/presentation/a2ui';
import { artifactToolUI, projectToolTimeline } from '../src/internal/tool-timeline-projection';

function surface(component = 'OrderBadge', status: unknown = 'paid') {
  return { toolCallId: 'a2ui:order', args: {}, artifact: { a2ui: [
    { version: 'v0.9', createSurface: { surfaceId: 'order' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'order', components: [
      { id: 'root', component: 'Card', children: ['status', 'button'] },
      { id: 'status', component, status, text: 'Order ready' },
      { id: 'button', component: 'Button', label: 'Confirm', action: { name: 'confirm' } },
    ] } },
  ] } };
}
const badge = defineA2uiComponent({
  description: 'Order payment status',
  properties: a2uiSchema.object({ status: a2uiSchema.enum(['paid', 'pending']) }),
  render: ({ status }) => <output>{status}</output>,
});

it.each([messageGroupBy, taskAwareGroupBy])('displays only the A2UI present card outside the inline Host tool group', groupBy => {
  const present = { type: 'tool-call', toolName: 'present', toolCallId: 'host-card', args: {}, argsText: '', status: { type: 'complete' } } as const;
  const context = { toolUIs: { present: [{ standalone: false, render: () => null }],
    'artifact:present:a2ui': [{ standalone: true, render: () => null }] } };
  const card = { ...present, ...surface() };
  expect(groupBy(present, context)).toEqual(['group-chainOfThought', 'group-tool']);
  expect(groupBy(card, context)).toEqual([]);
  expect(groupBy(card, { toolUIs: { present: context.toolUIs.present } })).toEqual(['group-chainOfThought', 'group-tool']);
  expect(groupBy({ ...card, artifact: {} }, context)).toEqual(['group-chainOfThought', 'group-tool']);
  expect(groupBy(card)).toEqual(['group-chainOfThought', 'group-tool']);
});

it('routes only matching artifacts without claiming the original tool or its fallback', () => {
  const card = { type: 'tool-call', toolName: 'present', ...surface() };
  const plain = { ...card, toolCallId: 'host', artifact: undefined };
  const tools = { 'artifact:present:a2ui': [CanonicalA2ui] };
  expect(artifactToolUI(card, tools)).toBe(CanonicalA2ui);
  expect(artifactToolUI(plain, tools)).toBeUndefined();
  expect(artifactToolUI({ ...card, toolName: 'other' }, tools)).toBeUndefined();
  expect(projectToolTimeline([card, plain], tools).summarized.map(call => call.toolCallId)).toEqual(['host']);
  expect(projectToolTimeline([card], {}).summarized).toHaveLength(1);
});

it.each([
  { locale: 'zh-CN', heading: '脚注', back: '返回引用', messages: undefined },
  { locale: 'en-US', heading: 'Footnotes', back: 'Back to reference', messages: undefined },
  { locale: 'zh-CN', heading: '说明', back: '回到正文', messages: { a2ui: { footnotes: '说明', backToReference: '回到正文 {reference}' } } },
] as const)('localizes native Markdown footnotes and preserves GFM and authored content ($heading)', ({ locale, heading, back, messages }) => {
  const input = surface('Text');
  input.artifact.a2ui[1]!.updateComponents!.components[1]!.text =
    '~~Original~~[^a] again[^a] and another[^b].\n\n[^a]: Footnotes\n\n[^b]: Back to reference';
  const markup = renderToStaticMarkup(
    <AgentUILocaleProvider locale={locale} messages={messages}>{createA2uiReadOnlyRenderer()(input)}</AgentUILocaleProvider>,
  );
  const html = new DOMParser().parseFromString(markup, 'text/html');
  expect(html.querySelector('[data-aui="markdown"] del')?.textContent).toBe('Original');
  expect(html.querySelector('[data-footnotes] h2')?.textContent).toBe(heading);
  expect(Array.from(html.querySelectorAll('[data-footnote-backref]'), link => link.getAttribute('aria-label')))
    .toEqual([`${back} 1`, `${back} 1-2`, `${back} 2`]);
  expect(html.querySelector('[data-footnotes] ol')?.textContent).toContain('Footnotes');
  expect(html.querySelector('[data-footnotes] ol')?.textContent).toContain('Back to reference');
});

it('forwards application appearance and accessibility props in read-only mode', () => {
  const html = renderToStaticMarkup(<CanonicalA2ui {...surface('Text')} readOnly toolName="present" status={{type:'complete'}}
    className="order" style={{ padding: 8 }} role="region" id="order-panel" aria-label="Order" />);
  expect(html).toContain('class="order"');
  expect(html).toContain('style="padding:8px"');
  expect(html).toContain('aria-label="Order"');
  expect(html).toContain('id="order-panel"');
});

it.each(['confirm', { name: 'confirm' }, { event: { name: 'confirm', context: { status: 'paid' }, userMessage: 'Continue', extra: true } }])(
  'renders strict custom props and submits only the supported fields for %j', async action => {
    const input = surface();
    const status = input.artifact.a2ui[1]!.updateComponents!.components[1]!;
    delete status.text;
    Object.assign(status, { action, $action: { type: 'a2ui:action', name: 'overridden', surfaceId: 'order', sourceComponentId: 'status' } });
    const send = vi.fn();
    const strict = defineA2uiComponent({ description: 'strict status', properties: a2uiSchema.strictObject({ status: a2uiSchema.string() }),
      render: ({ status }, { submit }) => <button onClick={submit}>{status}</button>,
    });
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(<>{createA2uiRenderer({ OrderBadge: strict }, send)(input)}</>); });
    try {
      const custom = tree.root.findAllByType('button').find(button => button.children[0] === 'paid');
      expect(custom?.props.onClick).toBeTypeOf('function');
      await act(async () => { custom?.props.onClick(); });
      expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'a2ui:action', name: 'confirm', surfaceId: 'order', sourceComponentId: 'status',
        ...(typeof action === 'object' && 'event' in action ? { context: { status: 'paid' }, userMessage: 'Continue' } : {}),
      });
    } finally { await act(async () => tree.unmount()); }
  },
);

it('allows tabs around custom content while disabling only actions and inputs', () => {
  const components = [
    { id: 'root', component: 'Card', children: ['section', 'button'] },
    { id: 'section', component: 'CustomSection', child: 'tabs' },
    { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Details', child: 'status' }, { title: 'Edit', child: 'text' }] },
    { id: 'status', component: 'OrderBadge', status: 'paid' },
    { id: 'text', component: 'TextField', label: 'Name', text: 'leo' },
    { id: 'button', component: 'Button', label: 'Confirm', action: { name: 'confirm' } },
  ];
  const input = { toolCallId: 'a2ui:order', args: {}, artifact: { a2ui: [
    { version: 'v0.9', createSurface: { surfaceId: 'order' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'order', components } },
  ] } };
  const section = defineA2uiComponent({ description: 'Section', properties: a2uiSchema.strictObject({}),
    render: ({ children }) => <section><button type='button'>Local details</button>{children}</section>,
  });
  const render = createA2uiReadOnlyRenderer({ OrderBadge: badge, CustomSection: section });
  // A JavaScript caller supplying a second argument must still get a read-only surface.
  expect(render.length).toBe(1);
  const markup = renderToStaticMarkup(Reflect.apply(render, undefined, [input, true]));
  const html = new DOMParser().parseFromString(markup, 'text/html');
  expect(html.querySelector('output')?.textContent).toBe('paid');
  expect(html.querySelectorAll('button[role="tab"]:not(:disabled)')).toHaveLength(2);
  expect(Array.from(html.querySelectorAll('button:not(:disabled)')).some(button => button.textContent === 'Local details')).toBe(true);
  expect(html.querySelector('[data-aui="button"]:disabled')?.textContent).toBe('Confirm');
  expect(html.querySelector('input:disabled')).not.toBeNull();
});

it('uses present args for a valid surface without a converted root and keeps deleted surfaces hidden', () => {
  const input = { toolCallId: 'a2ui:order', args: { $type: 'Text', value: 'Fallback content' }, artifact: { a2ui: [
    { version: 'v0.9', createSurface: { surfaceId: 'order' } },
  ] } };
  const render = createA2uiRenderer({}, vi.fn());
  expect(renderToStaticMarkup(render(input))).toContain('Fallback content');
  expect(render({ ...input, artifact: { a2ui: [...input.artifact.a2ui, { version: 'v0.9', deleteSurface: { surfaceId: 'order' } }] } })).toBeNull();
});

it('keeps unsupported actions and ordinary present outside the custom action context', () => {
  const input = surface();
  Object.assign(input.artifact.a2ui[1]!.updateComponents!.components[1]!, { action: { event: 'confirm' } });
  const observed = vi.fn();
  const send = vi.fn();
  const registered = defineA2uiComponent({ description: 'status', properties: a2uiSchema.object({ status: a2uiSchema.string() }),
    render: ({ status }, context) => { observed(context); return <output>{status}</output>; },
  });
  const render = createA2uiRenderer({ OrderBadge: registered }, send);
  expect(renderToStaticMarkup(render(input))).toContain('<output>paid</output>');
  expect(observed).toHaveBeenCalledExactlyOnceWith({ action: undefined, submit: undefined });
  observed.mockClear();
  const unknownComponent = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    renderToStaticMarkup(render({ toolCallId: 'ordinary-present', args: {
      $type: 'OrderBadge', status: 'paid', action: 'confirm', __agentUIA2uiComponent: { surfaceId: 'order', sourceComponentId: 'status' },
    } }));
    expect(observed).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  } finally { unknownComponent.mockRestore(); }
});

it('keeps read-only status off display-only cards', () => {
  const input = surface('Text');
  const definition = input.artifact.a2ui[1]!.updateComponents!;
  definition.components = definition.components.filter(node => node.component !== 'Button');
  expect(hasA2uiControls(input)).toBe(false);
});

describe('read-only A2UI snapshots', () => {
  it('renders standard nodes and preserves action button presentation', () => {
    const html = renderToStaticMarkup(createA2uiReadOnlyRenderer()(surface('Text')));
    expect(html).toContain('Order ready');
    expect(html).toContain('Confirm');
  });
  it('renders registered custom nodes and updates from a new snapshot', () => {
    const render = createA2uiReadOnlyRenderer({ OrderBadge: badge, Badge: badge });
    expect(renderToStaticMarkup(render(surface()))).toContain('<output>paid</output>');
    expect(renderToStaticMarkup(render(surface('OrderBadge', 'pending')))).toContain('<output>pending</output>');
    expect(renderToStaticMarkup(render(surface('Badge')))).toContain('<output>paid</output>');
  });
  it.each([123, null, { value: 'paid' }, 'invalid'])('rejects invalid business props %j locally', status => {
    const html = renderToStaticMarkup(createA2uiReadOnlyRenderer({ OrderBadge: badge })(surface('OrderBadge', status)));
    expect(html).not.toContain('<output>');
    expect(html).toContain('Confirm');
  });
  it('applies schema transforms once before calling the business component', () => {
    const entry = defineA2uiComponent({ description: 'status',
      properties: a2uiSchema.object({ status: a2uiSchema.string().transform(value => value.length) }),
      render: ({ status }) => <output>{status}</output>,
    });
    expect(renderToStaticMarkup(createA2uiReadOnlyRenderer({ OrderBadge: entry })(surface()))).toContain('<output>4</output>');
  });
  it('does not implicitly enable unknown vocabulary components', () => {
    const html = renderToStaticMarkup(createA2uiReadOnlyRenderer()(surface('Badge')));
    expect(html).not.toContain('data-aui="badge"');
    expect(html).toContain('Confirm');
  });
  it('keeps component registries isolated and respects deleted surfaces', () => {
    const input = surface();
    expect(renderToStaticMarkup(createA2uiReadOnlyRenderer()(input))).not.toContain('<output>');
    expect(renderToStaticMarkup(createA2uiReadOnlyRenderer({ OrderBadge: badge })(input))).toContain('<output>');
    input.artifact.a2ui = [];
    expect(createA2uiReadOnlyRenderer()(input)).toBeNull();
  });
  it('validates direct entries as well as helper registrations', () => {
    const render = createA2uiReadOnlyRenderer({ OrderBadge: {
      description: 'status', properties: a2uiSchema.object({ status: a2uiSchema.string() }),
      render: props => createElement('output', null, String(props.status)),
    } });
    expect(renderToStaticMarkup(render(surface('OrderBadge', 123)))).not.toContain('<output>');
  });
});

it('submits only the custom node action through a Surface-scoped context', async () => {
  const send = vi.fn();
  const input = surface();
  Object.assign(input.artifact.a2ui[1]!.updateComponents!.components[1]!, { action: { name: 'continue', context: { selection: 'current' } } });
  const entry = defineA2uiComponent({ description: 'status', properties: a2uiSchema.object({ status: a2uiSchema.string().transform(value => value.length) }),
    render: ({ status }, { submit }) => <button onClick={submit}>{status}</button>,
  });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<>{createA2uiRenderer({ OrderBadge: entry }, send)(input)}</>); });
  const button = tree.root.findAllByType('button')[0]!;
  expect(button.children).toEqual(['4']);
  await act(async () => { button.props.onClick(); });
  expect(send).toHaveBeenCalledWith({ type: 'a2ui:action', name: 'continue', context: { selection: 'current' }, surfaceId: 'order', sourceComponentId: 'status' });
  await act(async () => tree.unmount());
});

it('detects mixed custom/input surfaces and keeps ordinary present actions disconnected', async () => {
  const input = surface();
  Object.assign(input.artifact.a2ui[1]!.updateComponents!.components[2]!, { component: 'TextField' });
  expect(hasA2uiMixedInputs(input, { OrderBadge: badge })).toBe(true);
  const send = vi.fn();
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<>{createA2uiRenderer({}, send)({ toolCallId: 'ordinary', artifact: undefined,
    args: { $type: 'Button', label: 'Continue', $action: { type: 'a2ui:action', name: 'continue', surfaceId: 'order', sourceComponentId: 'root' } } })}</>); });
  expect(tree.toJSON()).toBeNull();
  expect(send).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});

it('preserves the native form and uses the latest action callback after rerendering', async () => {
  const input = { toolCallId: 'a2ui:trip', args: {}, artifact: { a2ui: [
    { version: 'v0.9', createSurface: { surfaceId: 'trip' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'trip', components: [
      { id: 'root', component: 'Card', children: ['name', 'save'] },
      { id: 'name', component: 'TextField', label: 'Name', text: { path: '/name' } },
      { id: 'save', component: 'Button', label: 'Save', action: { name: 'save', context: { name: { path: '/name' } } } },
    ] } },
    { version: 'v0.9', updateDataModel: { surfaceId: 'trip', path: '/', contents: { name: '' } } },
  ] } };
  const initialSend = vi.fn();
  const currentSend = vi.fn();
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<>{createA2uiRenderer({ OrderBadge: badge }, initialSend)(input)}</>); });
  try {
    await act(async () => { tree.root.findByType('input').props.onChange({ currentTarget: { value: 'unsaved' } }); });
    await act(async () => { tree.update(<>{createA2uiRenderer({ OrderBadge: badge }, currentSend)(input)}</>); });
    expect(tree.root.findByType('input').props.value).toBe('unsaved');
    await act(async () => { tree.root.findByType('button').props.onClick({ preventDefault() {} }); });
    expect(initialSend).not.toHaveBeenCalled();
    expect(currentSend).toHaveBeenCalledWith(expect.objectContaining({ name: 'save', context: { name: 'unsaved' } }));
  } finally { await act(async () => tree.unmount()); }
});

it('keeps renderer metadata out of strict business schemas', () => {
  const strict = defineA2uiComponent({ description: 'strict status',
    properties: a2uiSchema.strictObject({ status: a2uiSchema.string() }),
    render: ({ status }) => <output>{status}</output>,
  });
  const input = surface();
  delete input.artifact.a2ui[1]!.updateComponents!.components[1]!.text;
  expect(renderToStaticMarkup(createA2uiReadOnlyRenderer({ OrderBadge: strict })(input)))
    .toContain('<output>paid</output>');
});

it('ignores custom registrations that collide with standard A2UI or mapped IR types', () => {
  const broken = defineA2uiComponent({
    description: 'Conflicting registration',
    properties: a2uiSchema.strictObject({ impossible: a2uiSchema.string() }),
    render: () => <p>Should never override standard nodes</p>,
  });
  const input = { toolCallId: 'a2ui:order', args: {}, artifact: { a2ui: [
    { version: 'v0.9', createSurface: { surfaceId: 'order' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'order', components: [
      { id: 'root', component: 'Card', child: 'layout' },
      { id: 'layout', component: 'Column', children: ['title', 'status', 'button'] },
      { id: 'title', component: 'Text', text: 'Order summary' },
      { id: 'status', component: 'OrderBadge', status: 'paid' },
      { id: 'button', component: 'Button', label: 'Confirm', action: { name: 'confirm' } },
    ] } },
  ] } };
  const html = renderToStaticMarkup(createA2uiReadOnlyRenderer({
    OrderBadge: badge, Card: broken, Col: broken, Markdown: broken, Button: broken,
  })(input));
  expect(html).toContain('Order summary');
  expect(html).toContain('<output>paid</output>');
  expect(html).toContain('Confirm');
  expect(html).not.toContain('Should never override standard nodes');
});
