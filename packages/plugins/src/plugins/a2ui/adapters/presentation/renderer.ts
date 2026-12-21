import { createElement, useMemo, useRef, useLayoutEffect, type ReactNode } from 'react';
import {
  z,
  JSONGenerativeUI,
  createActionRegistry,
  renderGenerativeUI,
  surfaceToOperations,
  applyA2uiOperations,
  convertSurfaceToUISpec,
  type GenerativeUILibrary,
} from '@za38.03/agent-ui-plugins/generative-ui';
import {
  a2uiLibrary,
  StandardContext,
  standardA2uiComponents,
  isReservedA2uiName,
  horizontalList,
  type StandardComponents,
} from './standard.js';
export { z as a2uiSchema };

/** A project-owned, validated presentation entry. */
export interface A2uiComponent {
  description: string;
  properties: z.ZodType<Record<string, unknown>>;
  render(props: Record<string, unknown>, context: A2uiComponentContext): ReactNode;
}
/** Action port scoped to this rendered component and surface. */
export interface A2uiComponentContext {
  action?: Readonly<Record<string, unknown>> | undefined;
  /** Business controls can use its availability for disabled state; local controls are independent. */
  submit?: (() => void) | undefined;
  /** Available when a schema-based entry overrides a standard component. */
  defaultElement?: ReactNode;
  disabled?: boolean;
  onChange?: (value: string | string[] | boolean | number) => void;
}
type RegisteredComponent = NonNullable<StandardComponents[keyof StandardComponents]>;
export type A2uiComponents = Readonly<StandardComponents & Record<string, RegisteredComponent>>;

function isBusinessEntry(item: [string, RegisteredComponent]): item is [string, A2uiComponent] {
  const [name, entry] = item;
  return !isReservedA2uiName(name) && typeof entry === 'object' && entry !== null && 'properties' in entry;
}

/** Infer business props from the schema used by the snapshot renderer. */
export function defineA2uiComponent<Shape extends z.ZodRawShape>(options: {
  description: string;
  properties: z.ZodObject<Shape>;
  render(props: z.output<z.ZodObject<Shape>> & { children?: ReactNode }, context: A2uiComponentContext): ReactNode;
}): A2uiComponent {
  function ProjectComponent({
    values,
    children,
    context,
  }: {
    values: Record<string, unknown>;
    children?: ReactNode;
    context: A2uiComponentContext;
  }) {
    // The snapshot renderer passes schema output, including defaults and transforms.
    return options.render({ ...values, children } as z.output<z.ZodObject<Shape>> & { children?: ReactNode }, context);
  }
  return {
    description: options.description,
    properties: options.properties,
    render: ({ children, ...values }, context) =>
      createElement(ProjectComponent, { values, context }, children as ReactNode),
  };
}

function isCustomA2uiComponent(name: unknown, components: A2uiComponents): name is string {
  return typeof name === 'string' && Object.hasOwn(components, name) && isBusinessEntry([name, components[name]!]);
}

const a2uiInputs = new Set(['TextField', 'CheckBox', 'ChoicePicker', 'DateTimeInput', 'Slider']);
const sourceKey = '__agentUIA2uiComponent';
const presentArgsSchema = z.record(z.string(), z.json());

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Read a replayable Surface belonging to this message part. */
function readSurface(input: A2uiRenderInput) {
  const operations = record(input.artifact)?.a2ui;
  return input.toolCallId.startsWith('a2ui:') && Array.isArray(operations)
    ? applyA2uiOperations(new Map(), operations).state.get(input.toolCallId.slice(5))
    : undefined;
}
export interface A2uiRenderInput {
  toolCallId: string;
  artifact?: unknown;
  args: unknown;
}

/** A mixed input surface stays read-only until the upstream live converter supports extensions. */
export function hasA2uiMixedInputs(input: A2uiRenderInput, components: A2uiComponents = {}): boolean {
  const nodes = [...(readSurface(input)?.components.values() ?? [])];
  return (
    nodes.some((node) => typeof node.component === 'string' && a2uiInputs.has(node.component)) &&
    nodes.some((node) => isCustomA2uiComponent(node.component, components))
  );
}

/** Local view navigation never counts as a business action. */
export function hasA2uiControls(input: A2uiRenderInput): boolean {
  const nodes = [...(readSurface(input)?.components.values() ?? [])];
  return nodes.some(
    (node) =>
      node.component === 'Button' ||
      (typeof node.component === 'string' && a2uiInputs.has(node.component)) ||
      readA2uiEvent(node.action) !== undefined,
  );
}

function readA2uiEvent(action: unknown): { name: string; context?: unknown; userMessage?: string } | undefined {
  const envelope = record(action);
  const event = record(envelope?.event) ?? envelope;
  const name = typeof action === 'string' ? action : event?.name;
  if (typeof name !== 'string' || name.length === 0) return undefined;
  return {
    name,
    ...(event?.context === undefined ? {} : { context: event.context }),
    ...(typeof event?.userMessage === 'string' ? { userMessage: event.userMessage } : {}),
  };
}

/** Build an isolated snapshot renderer with no action handlers or executors. */
export function createA2uiReadOnlyRenderer(components: A2uiComponents = {}) {
  const render = createA2uiRenderer(components);
  return (input: A2uiRenderInput): ReactNode => render(input, false);
}

/** Render through the installed upstream APIs, optionally with a scoped action port. */
export function createA2uiRenderer(
  components: A2uiComponents = {},
  sendAction?: (action: Readonly<Record<string, unknown>>) => void,
): (input: A2uiRenderInput, allowActions?: boolean) => ReactNode {
  // The dispatcher is passed through render props so a library never holds another Surface's identity.
  const checked = Object.fromEntries(
    Object.entries(components)
      .filter(isBusinessEntry)
      .map(([name, entry]) => [
        name,
        {
          ...entry,
          render: ({
            children,
            $dispatch,
            [sourceKey]: source,
            action: nodeAction,
            ...values
          }: Record<string, unknown>) => {
            const businessValues = Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('$')));
            const parsed = entry.properties.safeParse(businessValues);
            if (!parsed.success) return null;
            const event = readA2uiEvent(nodeAction);
            const origin = record(source);
            const action =
              event && typeof origin?.surfaceId === 'string' && typeof origin.sourceComponentId === 'string'
                ? {
                    ...event,
                    type: 'a2ui:action',
                    surfaceId: origin.surfaceId,
                    sourceComponentId: origin.sourceComponentId,
                  }
                : undefined;
            const context: A2uiComponentContext = {
              action,
              submit:
                action && typeof $dispatch === 'function'
                  ? () => {
                      $dispatch(action);
                    }
                  : undefined,
            };
            return entry.render({ ...parsed.data, children }, context);
          },
        },
      ]),
  );
  const library: GenerativeUILibrary = { ...a2uiLibrary, ...checked };
  const overrides: StandardComponents = Object.fromEntries(
    Object.entries(components).filter(([name]) => standardA2uiComponents.has(name)),
  );
  return (input, allowActions = sendAction !== undefined) => {
    const surface = readSurface(input);
    if (!surface) return null;
    const surfaceId = input.toolCallId.slice(5);
    const dispatch = (action: Readonly<Record<string, unknown>>) => {
      if (
        action.type !== 'a2ui:action' ||
        action.surfaceId !== surfaceId ||
        typeof action.name !== 'string' ||
        typeof action.sourceComponentId !== 'string' ||
        !surface.components.has(action.sourceComponentId)
      )
        return;
      sendAction?.(action);
    };
    let remapped = false;
    if (overrides.List || overrides.Row) {
      for (const [id, node] of surface.components) {
        if (node.component === 'List' && node.direction === 'horizontal') {
          surface.components.set(id, { ...node, component: 'Row', justify: horizontalList });
          remapped = true;
        }
      }
    }
    const value = { components: overrides, enabled: allowActions && sendAction !== undefined };
    const custom = [...surface.components.values()].some((node) => isCustomA2uiComponent(node.component, components));
    if (!custom)
      return createElement(
        StandardContext.Provider,
        { value },
        createElement(NativeA2uiSurface, {
          input: remapped ? { ...input, artifact: { a2ui: surfaceToOperations(surface, surfaceId) } } : input,
          sendAction,
          allowActions,
        }),
      );
    for (const [id, node] of surface.components) {
      if (
        typeof node.component !== 'string' ||
        (!standardA2uiComponents.has(node.component) && !isCustomA2uiComponent(node.component, components))
      )
        surface.components.delete(id);
      else if (isCustomA2uiComponent(node.component, components))
        surface.components.set(id, {
          ...node,
          [sourceKey]: { surfaceId, sourceComponentId: id },
        });
    }
    const { spec } = convertSurfaceToUISpec(surface, { keepUnknownComponents: true });
    return createElement(
      StandardContext.Provider,
      { value },
      createElement(
        'div',
        { 'data-aui': 'root' },
        renderGenerativeUI(spec, library, {
          status: 'done',
          ...(sendAction && allowActions ? { dispatch } : {}),
        }),
      ),
    );
  };
}

function NativeA2uiSurface({
  input,
  sendAction,
  allowActions,
}: {
  input: A2uiRenderInput;
  sendAction: ((action: Readonly<Record<string, unknown>>) => void) | undefined;
  allowActions: boolean;
}) {
  const latest = useRef({ input, sendAction, allowActions });
  useLayoutEffect(() => {
    latest.current = { input, sendAction, allowActions };
  }, [input, sendAction, allowActions]);
  const args = useMemo(() => presentArgsSchema.safeParse(input.args).data ?? {}, [input.args]);
  const native = useMemo(
    () =>
      new JSONGenerativeUI({
        library: a2uiLibrary,
        actions: createActionRegistry({
          'a2ui:action': ({ payload }) => {
            const { input: current, sendAction: send, allowActions: allowed } = latest.current;
            if (!allowed || !send) return;
            const surface = readSurface(current);
            if (
              payload.surfaceId === current.toolCallId.slice(5) &&
              typeof payload.sourceComponentId === 'string' &&
              surface?.components.has(payload.sourceComponentId) &&
              typeof payload.name === 'string'
            )
              send(payload);
          },
        }),
      }),
    [],
  );
  const Render = useMemo(() => native.present({ display: 'standalone' }).render!, [native]);
  return createElement(Render, {
    type: 'tool-call',
    toolCallId: input.toolCallId,
    toolName: 'present',
    args,
    argsText: '',
    artifact: input.artifact,
    result: {},
    status: { type: 'complete' },
    // Synthetic Surface parts are already completed; only the action port continues the conversation.
    addResult: () => {},
    resume: () => {},
    respondToApproval: async () => {},
  });
}
