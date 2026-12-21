import { createContext, createElement, useContext, useState, type ComponentType, type ReactNode } from 'react';
import {
  a2uiMarkdown,
  styledGenerativeUILibrary,
  useA2uiField,
  type GenerativeUILibrary,
} from '@za38.03/agent-ui-plugins/generative-ui';

import type { A2uiComponent, A2uiComponentContext } from './renderer.js';

type Content = { children?: ReactNode; defaultElement: ReactNode };
type Field<T> = { name?: string; label?: string; disabled: boolean; value: T; onChange(value: T): void };
type Choice = { label: string; value: string };
type StandardProps = {
  Text: { text: string; variant: 'heading' | 'caption' | 'body' };
  Image: { src?: string; alt?: string; size?: string | number; round?: boolean };
  Icon: { name: string; size?: string };
  Row: { align?: string; gap?: number; justify?: string };
  Column: { align?: string; gap?: number };
  List: { direction: 'horizontal' | 'vertical'; align?: string };
  Card: { title?: string; padding?: number; background?: string };
  Divider: { flush?: boolean };
  Button: { label: string; buttonStyle?: string; block?: boolean; disabled: boolean; onClick?: () => void };
  TextField: Field<string> & { placeholder?: string; inputType?: string; multiline?: boolean };
  CheckBox: Field<boolean> & { checked: boolean };
  ChoicePicker: { options: Choice[] } & (
    | (Field<string> & { multiple: false })
    | (Field<string[]> & { multiple: true })
  );
  DateTimeInput: Field<string> & { inputType: 'date' | 'time' | 'datetime'; min?: string; max?: string };
  Slider: Field<number> & { min: number; max: number; step?: number };
  Tabs: { tabs: { title?: string; child?: string }[] };
};

export type A2uiStandardProps = { [K in keyof StandardProps]: StandardProps[K] & Content };
export type StandardComponents = { [K in keyof StandardProps]?: ComponentType<A2uiStandardProps[K]> | A2uiComponent };

const names = {
  Markdown: 'Text',
  Header: 'Text',
  Caption: 'Text',
  Image: 'Image',
  Icon: 'Icon',
  Row: 'Row',
  Col: 'Column',
  ListView: 'List',
  Card: 'Card',
  Divider: 'Divider',
  Button: 'Button',
  Input: 'TextField',
  Checkbox: 'CheckBox',
  RadioGroup: 'ChoicePicker',
  CheckboxGroup: 'ChoicePicker',
  DatePicker: 'DateTimeInput',
  Slider: 'Slider',
  Tabs: 'Tabs',
} as const satisfies Record<string, keyof StandardProps>;
export const standardA2uiComponents = new Set<string>(Object.values(names));
export const isReservedA2uiName = (name: string) =>
  standardA2uiComponents.has(name) || Object.hasOwn(names, name) || name === 'ListViewItem';

export const StandardContext = createContext<{ components: StandardComponents; enabled: boolean }>({
  components: {},
  enabled: false,
});
const controls = new Set(['Button', 'Input', 'Checkbox', 'RadioGroup', 'CheckboxGroup', 'DatePicker', 'Slider']);
type RenderProps = Record<string, unknown> & { children?: ReactNode };
type Type = keyof typeof names;

// The converter maps a horizontal List to Row. Mark this case before conversion
// so a Row override never changes the presentation of a sibling List.
export const horizontalList = '__agentUiHorizontalList';

function StandardOverride({
  type,
  props,
  Component,
  enabled,
  children,
}: {
  type: Type;
  props: RenderProps;
  Component: NonNullable<StandardComponents[keyof StandardComponents]>;
  enabled: boolean;
  children: ReactNode;
}) {
  const name = typeof props.name === 'string' ? props.name : undefined;
  const update = useA2uiField(name);
  const [local, setLocal] = useState<unknown>();
  const { $action, $dispatch, children: content, ...rest } = props;
  const context: A2uiComponentContext = { defaultElement: children };
  const values = Object.fromEntries(Object.entries(rest).filter(([key]) => !key.startsWith('$')));
  if (type === 'Button') {
    const active = enabled && typeof $dispatch === 'function' && $action !== undefined;
    values.label ??= '';
    context.disabled = !active;
    // The live converter resolves bound field fallbacks on every edit.
    if (active) context.submit = () => $dispatch($action);
  } else if (controls.has(type)) {
    const initial = props.checked ?? props.defaultChecked ?? props.value ?? props.defaultValue;
    const fallback = type === 'Checkbox' ? false : type === 'CheckboxGroup' ? [] : type === 'Slider' ? props.min : '';
    values.value = (update ? initial : (local ?? initial)) ?? fallback;
    context.disabled = !enabled;
    context.onChange = (next) => {
      if (!enabled) return;
      if (update) update(next);
      else setLocal(next);
    };
    delete values.defaultValue;
    delete values.defaultChecked;
    if (type === 'Checkbox') values.checked = values.value;
    if (type === 'RadioGroup' || type === 'CheckboxGroup') values.multiple = type === 'CheckboxGroup';
  } else if (names[type] === 'Text') {
    values.text = props.text ?? props.value ?? '';
    values.variant = type === 'Header' ? 'heading' : type === 'Caption' ? 'caption' : 'body';
  } else if (type === 'ListView' || (type === 'Row' && props.justify === horizontalList)) {
    values.direction = type === 'Row' ? 'horizontal' : 'vertical';
    delete values.justify;
  }
  if (typeof Component === 'object' && 'properties' in Component) {
    const parsed = Component.properties.safeParse(values);
    return parsed.success ? Component.render({ ...parsed.data, children: content }, context) : children;
  }
  const overrideProps = {
    ...values,
    children: content,
    defaultElement: children,
    ...(context.disabled !== undefined ? { disabled: context.disabled } : {}),
    ...(context.onChange ? { onChange: context.onChange } : {}),
    ...(context.submit ? { onClick: context.submit } : {}),
  };
  // The mapped type correlates each key with its own props at the registration boundary.
  return createElement(
    Component as ComponentType<A2uiStandardProps[keyof StandardProps]>,
    overrideProps as A2uiStandardProps[keyof StandardProps],
  );
}

// Both the live and snapshot paths use the same stable entries. Keep upstream
// hooks on their own fibers when the host wraps, replaces or restores a control.
function standardEntry(type: Type, entry: GenerativeUILibrary[string]) {
  function Original({ props }: { props: RenderProps }) {
    return entry.render(props);
  }
  function Standard({ props }: { props: RenderProps }) {
    const { components, enabled } = useContext(StandardContext);
    const list = type === 'Row' && props.justify === horizontalList;
    const name = list ? 'List' : names[type];
    const Component = Object.hasOwn(components, name) ? components[name] : undefined;
    const original = <Original props={list ? { ...props, justify: undefined } : props} />;
    const content = Component ? (
      <StandardOverride type={type} props={props} Component={Component} enabled={enabled}>
        {original}
      </StandardOverride>
    ) : (
      original
    );
    return controls.has(type) ? (
      <fieldset className='agent-ui-a2ui-control' disabled={!enabled}>
        {content}
      </fieldset>
    ) : (
      content
    );
  }
  return { ...entry, render: (props: RenderProps) => <Standard props={props} /> };
}

export const a2uiLibrary: GenerativeUILibrary = { ...styledGenerativeUILibrary, Markdown: a2uiMarkdown };
for (const type of Object.keys(names) as Type[]) {
  a2uiLibrary[type] = standardEntry(type, a2uiLibrary[type]!);
}
