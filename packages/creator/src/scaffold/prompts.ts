import { createInterface } from "node:readline/promises";
import * as clack from "@clack/prompts";
import type { zhCN } from "../ui/i18n/zh-CN.js";

export type Ask = (prompt: string, initial?: string) => Promise<string>;
type Messages = typeof zhCN.scaffold;

export interface PromptOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

export interface TextPromptRequest {
  message: string;
  defaultValue?: string | undefined;
  initialValue?: string | undefined;
  placeholder?: string | undefined;
  fallbackPrompt?: string | undefined;
  validate?: ((value: string) => string | undefined) | undefined;
}

export interface ConfirmPromptRequest {
  message: string;
  initialValue?: boolean | undefined;
  fallbackPrompt?: string | undefined;
  fallbackDefault?: string | undefined;
}

export interface SelectPromptRequest<T extends string> {
  message: string;
  options: readonly PromptOption<T>[];
  initialValue?: T | undefined;
  fallbackPrompt: string;
  fallbackDefault?: string | undefined;
  printFallback?: (() => void) | undefined;
  parseFallback: (answer: string) => T;
}

export interface MultiSelectPromptRequest<T extends string> {
  message: string;
  options: readonly PromptOption<T>[];
  initialValues?: readonly T[] | undefined;
  required?: boolean | undefined;
  fallbackPrompt: string;
  fallbackDefault?: string | undefined;
  printFallback?: (() => void) | undefined;
  parseFallback: (answer: string) => T[];
}

export interface PromptSpinner {
  stop(message?: string): void;
  error(message?: string): void;
}

export interface ScaffoldPrompter {
  readonly isInteractive: boolean;
  text(options: TextPromptRequest): Promise<string>;
  confirm(options: ConfirmPromptRequest): Promise<boolean>;
  select<T extends string>(options: SelectPromptRequest<T>): Promise<T>;
  multiselect<T extends string>(options: MultiSelectPromptRequest<T>): Promise<T[]>;
  intro(title: string): void;
  outro(message: string): void;
  info(message: string): void;
  success(message: string): void;
  warn(message: string): void;
  note(message: string, title?: string): void;
  spinner(message: string): PromptSpinner;
  ask: Ask;
  close(): void;
}

export interface ClackAdapter {
  text: typeof clack.text;
  confirm: typeof clack.confirm;
  select: typeof clack.select;
  multiselect: typeof clack.multiselect;
  isCancel: typeof clack.isCancel;
  intro?: ((title?: string) => void) | undefined;
  outro?: ((message?: string) => void) | undefined;
  info?: ((message: string) => void) | undefined;
  success?: ((message: string) => void) | undefined;
  warn?: ((message: string) => void) | undefined;
  note?: ((message?: string, title?: string) => void) | undefined;
  spinner?: ((opts?: { signal?: AbortSignal }) => { start(msg?: string): void; stop(msg?: string): void; error(msg?: string): void }) | undefined;
}

export interface CreateScaffoldPrompterOptions {
  signal?: AbortSignal;
  messages: Pick<Messages, "pluginOperationCancelled" | "promptYes" | "promptNo">;
  cancelMessage?: string;
  interactive?: boolean;
  adapter?: ClackAdapter;
}

const defaultAdapter: ClackAdapter = {
  text: clack.text,
  confirm: clack.confirm,
  select: clack.select,
  multiselect: clack.multiselect,
  isCancel: clack.isCancel,
  intro: title => clack.intro(title),
  outro: message => clack.outro(message),
  info: message => clack.log.info(message),
  success: message => clack.log.success(message),
  warn: message => clack.log.warn(message),
  note: (message, title) => clack.note(message, title),
  spinner: opts => clack.spinner(opts),
};

const noopSpinner: PromptSpinner = {
  stop() {},
  error() {},
};

function stripConfirmSuffix(message: string): string {
  return message.replace(/\s*\[[yYnN]\/[yYnN]\]\s*$/u, "").trim();
}

function toClackOption(option: PromptOption<string>): clack.Option<string> {
  const item: clack.Option<string> = { value: option.value, label: option.label };
  if (option.hint !== undefined) item.hint = option.hint;
  if (option.disabled) item.disabled = true;
  return item;
}

/**
 * Scope each `@clack/prompts` call to a short-lived child `AbortController`.
 * `@clack/core@1.4.3` attaches an anonymous `abort` listener to the passed signal
 * and never removes it on submit, which leaks listeners and triggers Node's
 * `MaxListenersExceededWarning` after 10 prompts sharing one parent `AbortSignal`.
 */
async function withScopedSignal<T>(
  parent: AbortSignal | undefined,
  run: (signal: AbortSignal | undefined) => Promise<T>,
): Promise<T> {
  if (!parent) return run(undefined);
  parent.throwIfAborted();
  const child = new AbortController();
  const onAbort = () => child.abort(parent.reason);
  parent.addEventListener("abort", onAbort, { once: true });
  try {
    return await run(child.signal);
  } finally {
    parent.removeEventListener("abort", onAbort);
  }
}

export function isInteractiveTerminal(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** Wrap a plain line-input `Ask` function (e.g. from unit tests) as a non-interactive prompter. */
export function wrapAskPrompter(ask: Ask): ScaffoldPrompter {
  return {
    isInteractive: false,
    ask,
    async text(options) {
      return ask(options.fallbackPrompt ?? options.message, options.defaultValue);
    },
    async confirm(options) {
      const answer = await ask(options.fallbackPrompt ?? options.message, options.fallbackDefault);
      return /^y(es)?$/iu.test(answer);
    },
    async select(options) {
      options.printFallback?.();
      const answer = await ask(options.fallbackPrompt, options.fallbackDefault);
      return options.parseFallback(answer);
    },
    async multiselect(options) {
      options.printFallback?.();
      const answer = await ask(options.fallbackPrompt, options.fallbackDefault);
      return options.parseFallback(answer);
    },
    intro() {},
    outro() {},
    info(message) {
      process.stdout.write(message + "\n");
    },
    success(message) {
      process.stdout.write(message + "\n");
    },
    warn(message) {
      process.stdout.write(message + "\n");
    },
    note(message, title) {
      if (title) process.stdout.write(title + "\n");
      process.stdout.write(message + "\n");
    },
    spinner() {
      return noopSpinner;
    },
    close() {},
  };
}

export function resolvePrompter(input: Ask | ScaffoldPrompter): ScaffoldPrompter {
  return typeof input === "function" ? wrapAskPrompter(input) : input;
}

/**
 * Create a unified CLI prompter:
 * - In interactive TTY terminals, renders `@clack/prompts` select/multiselect/confirm/text widgets.
 * - In non-TTY/piped environments, falls back to a single `node:readline/promises` line iterator.
 */
export function createScaffoldPrompter(options: CreateScaffoldPrompterOptions): ScaffoldPrompter {
  const { signal, messages } = options;
  const cancelMessage = options.cancelMessage ?? messages.pluginOperationCancelled;
  const interactive = options.interactive ?? isInteractiveTerminal();
  const adapter = options.adapter ?? defaultAdapter;

  let reader: ReturnType<typeof createInterface> | undefined;
  let lines: AsyncIterator<string> | undefined;

  const ask: Ask = async (question, initial) => {
    signal?.throwIfAborted();
    if (!reader) {
      reader = createInterface({ input: process.stdin, output: process.stdout, ...(signal && { signal }) });
      lines = reader[Symbol.asyncIterator]();
    }
    process.stdout.write(question + (initial ? ` [${initial}]` : "") + " ");
    const answer = await lines!.next();
    if (answer.done) throw new Error(cancelMessage);
    return answer.value.trim() || initial || "";
  };

  if (!interactive) {
    return {
      ...wrapAskPrompter(ask),
      close: () => reader?.close(),
    };
  }

  return {
    isInteractive: true,
    ask,
    async text(request) {
      const placeholder = request.placeholder ?? request.defaultValue;
      const validate = request.validate
        ? (value: string | undefined) => request.validate!((value ?? "").trim() || request.defaultValue || "")
        : undefined;
      const result = await withScopedSignal(signal, promptSignal => adapter.text({
        message: request.message,
        ...(request.defaultValue !== undefined && { defaultValue: request.defaultValue }),
        ...(placeholder !== undefined && { placeholder }),
        ...(request.initialValue !== undefined && { initialValue: request.initialValue }),
        ...(validate && { validate }),
        ...(promptSignal && { signal: promptSignal }),
      }));
      if (adapter.isCancel(result)) throw new Error(cancelMessage);
      return result.trim() || request.defaultValue || "";
    },
    async confirm(request) {
      const result = await withScopedSignal(signal, promptSignal => adapter.confirm({
        message: stripConfirmSuffix(request.message),
        active: messages.promptYes,
        inactive: messages.promptNo,
        initialValue: request.initialValue ?? false,
        ...(promptSignal && { signal: promptSignal }),
      }));
      if (adapter.isCancel(result)) throw new Error(cancelMessage);
      return result;
    },
    async select<T extends string>(request: SelectPromptRequest<T>): Promise<T> {
      const validInitial = request.initialValue !== undefined
        && request.options.some(option => option.value === request.initialValue && !option.disabled)
        ? request.initialValue
        : undefined;
      const result = await withScopedSignal(signal, promptSignal => adapter.select<string>({
        message: request.message,
        options: request.options.map(toClackOption),
        ...(validInitial !== undefined && { initialValue: validInitial }),
        ...(promptSignal && { signal: promptSignal }),
      }));
      if (adapter.isCancel(result)) throw new Error(cancelMessage);
      const matched = request.options.find(option => option.value === result);
      if (!matched) throw new Error(cancelMessage);
      return matched.value;
    },
    async multiselect<T extends string>(request: MultiSelectPromptRequest<T>): Promise<T[]> {
      const validInitialValues = request.initialValues?.filter(
        value => request.options.some(option => option.value === value && !option.disabled),
      );
      const result = await withScopedSignal(signal, promptSignal => adapter.multiselect<string>({
        message: request.message,
        options: request.options.map(toClackOption),
        ...(validInitialValues?.length && { initialValues: validInitialValues }),
        required: request.required ?? false,
        ...(promptSignal && { signal: promptSignal }),
      }));
      if (adapter.isCancel(result)) throw new Error(cancelMessage);
      const byValue = new Map<string, T>(request.options.map(option => [option.value, option.value]));
      return result.flatMap(value => {
        const matched = byValue.get(value);
        return matched !== undefined ? [matched] : [];
      });
    },
    intro(title) {
      adapter.intro?.(title);
    },
    outro(message) {
      adapter.outro?.(message);
    },
    info(message) {
      if (adapter.info) adapter.info(message);
      else process.stdout.write(message + "\n");
    },
    success(message) {
      if (adapter.success) adapter.success(message);
      else process.stdout.write(message + "\n");
    },
    warn(message) {
      if (adapter.warn) adapter.warn(message);
      else process.stdout.write(message + "\n");
    },
    note(message, title) {
      if (adapter.note) adapter.note(message, title);
      else {
        if (title) process.stdout.write(title + "\n");
        process.stdout.write(message + "\n");
      }
    },
    spinner(message) {
      if (!adapter.spinner) return noopSpinner;
      let detach: (() => void) | undefined;
      let spinnerSignal: AbortSignal | undefined;
      if (signal) {
        signal.throwIfAborted();
        const child = new AbortController();
        const onAbort = () => child.abort(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        detach = () => signal.removeEventListener("abort", onAbort);
        spinnerSignal = child.signal;
      }
      let instance: ReturnType<NonNullable<ClackAdapter["spinner"]>>;
      try {
        instance = adapter.spinner(spinnerSignal ? { signal: spinnerSignal } : undefined);
        instance.start(message);
      } catch (error) {
        detach?.();
        throw error;
      }
      return {
        stop(doneMessage) {
          detach?.();
          instance.stop(doneMessage);
        },
        error(errorMessage) {
          detach?.();
          instance.error(errorMessage);
        },
      };
    },
    close: () => reader?.close(),
  };
}
