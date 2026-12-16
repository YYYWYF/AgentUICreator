function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** True when forwardedProps carries a valid A2UI userAction continuation envelope. */
export function isA2uiActionContinuation(forwardedProps: unknown): boolean {
  const action = asRecord(asRecord(forwardedProps)?.a2uiAction);
  return asRecord(action?.userAction) !== undefined;
}
