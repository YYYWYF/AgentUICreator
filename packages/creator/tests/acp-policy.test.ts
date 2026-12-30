import { expect, test } from "vitest";
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { AcpPermissionPolicy } from "../src/agent/acp/policy.js";

const signal = new AbortController().signal;
const request = (toolCall: RequestPermissionRequest["toolCall"], options: RequestPermissionRequest["options"]) =>
  ({ sessionId: "thread", toolCall, options });

const writeRunTools = new Set([
  "edit_file",
  "read_file",
  "mutate_app_ui_model",
  "validate_creator_changes",
  "inspect_ui_project",
]);

test("authorizes registered Creator MCP tools across namespaces while isolating built-in edit_file/read_file", async () => {
  const policy = new AcpPermissionPolicy(writeRunTools);
  const standardOptions = [
    { optionId: "always_allow_custom", name: "Allow Always", kind: "allow_always" },
    { optionId: "once_reject_custom", name: "Deny Once", kind: "reject_once" },
  ] as const;
  const tool = { toolCallId: "1", title: "creator_edit_file", kind: "other" } as const;

  for (const title of [
    "creator_edit_file",
    "mcp__creator__edit_file",
    "creator/edit_file",
    "creator:edit_file",
    "creator.edit_file",
    "mcp:creator:edit_file",
    "creator_read_file",
    "creator_mutate_app_ui_model",
    "mutate_app_ui_model",
    "creator_validate_creator_changes (src/ui)",
  ]) {
    expect(await policy.request(request({ ...tool, title }, [...standardOptions]), signal), title)
      .toEqual({ outcome: { outcome: "selected", optionId: "always_allow_custom" } });
  }

  // Reject bare built-ins, unregistered names, unrelated MCP servers and directory trust.
  for (const title of [
    "edit_file",
    "read_file",
    "creator_unknown_tool",
    "other__mutate_app_ui_model",
    "evil_edit_file",
    "directory_trust",
  ]) {
    expect(await policy.request(request({ ...tool, title }, [...standardOptions]), signal), title)
      .toEqual({ outcome: { outcome: "selected", optionId: "once_reject_custom" } });
  }

  // Defense in depth: in domain-read mode, write MCP tools are absent from the whitelist.
  const readOnlyPolicy = new AcpPermissionPolicy(new Set(["inspect_ui_project", "read_file"]));
  expect(await readOnlyPolicy.request(request({ ...tool, title: "creator_edit_file" }, [...standardOptions]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "once_reject_custom" } });
  expect(await readOnlyPolicy.request(request({ ...tool, title: "creator_inspect_ui_project" }, [...standardOptions]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "always_allow_custom" } });
});

test("rejects native mutations with optional feedback form or standard reject option", async () => {
  const policy = new AcpPermissionPolicy(writeRunTools);
  const feedbackOptions = [
    { optionId: "allow_always_id", name: "Allow", kind: "allow_always" },
    { optionId: "reject_with_feedback", name: "Reject with feedback", kind: "reject_once" },
  ] as const;
  const plainOptions = [
    { optionId: "allow_once_id", name: "Allow", kind: "allow_once" },
    { optionId: "deny_id", name: "Deny", kind: "reject_once" },
  ] as const;

  for (const title of ["edit_file", "execute", "bash", "apply_patch"]) {
    expect(await policy.request(request({ toolCallId: "1", title, kind: "edit" }, [...feedbackOptions]), signal))
      .toEqual({ outcome: { outcome: "selected", optionId: "reject_with_feedback" } });
  }
  expect(policy.takeFeedback({ sessionId: "thread", mode: "form", message: "Feedback",
    requestedSchema: { type: "object", properties: { feedback: { type: "string" } } } }))
    .toMatchObject({ action: "accept", content: { feedback: expect.stringContaining("creator_edit_file") } });

  expect(await policy.request(request({ toolCallId: "2", title: "write_file", kind: "edit" }, [...plainOptions]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "deny_id" } });
});

test("allows workspace built-in tools in bare mode while still blocking directory trust and read-only mutations", async () => {
  const options = [
    { optionId: "approve_once", name: "Allow Once", kind: "allow_once" },
    { optionId: "approve_thread", name: "Allow Thread", kind: "allow_always" },
    { optionId: "reject", name: "Reject", kind: "reject_once" },
  ] as const;
  const trustOptions = [
    { optionId: "allow_session", name: "Trust Directory", kind: "allow_always" },
    { optionId: "deny", name: "Deny", kind: "reject_once" },
  ] as const;

  const bareWrite = new AcpPermissionPolicy(new Set(), { allowNativeTools: true, readOnly: false });
  expect(await bareWrite.request(request({ toolCallId: "1", title: "edit_file", kind: "edit" }, [...options]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "approve_thread" } });
  expect(await bareWrite.request(request({ toolCallId: "2", title: "execute", kind: "execute" }, [...options]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "approve_thread" } });
  expect(await bareWrite.request(request({ toolCallId: "3", title: "directory_trust", kind: "other" }, [...trustOptions]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "deny" } });

  const bareReadOnly = new AcpPermissionPolicy(new Set(), { allowNativeTools: true, readOnly: true });
  expect(await bareReadOnly.request(request({ toolCallId: "4", title: "edit_file", kind: "edit" }, [...options]), signal))
    .toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
});

test("authorizes Creator tools via mcp_invoke with allow_once while blocking spoofing and unregistered targets", async () => {
  const registered = new Set([...writeRunTools, "connect_yst_login"]);
  const policy = new AcpPermissionPolicy(registered);
  const options = [
    { optionId: "approve_once", name: "Allow Once", kind: "allow_once" },
    { optionId: "approve_thread", name: "Allow Thread", kind: "allow_always" },
    { optionId: "reject", name: "Reject", kind: "reject_once" },
    { optionId: "reject_with_feedback", name: "Reject with feedback", kind: "reject_once" },
  ] as const;
  const allowOnce = { outcome: { outcome: "selected", optionId: "approve_once" } };
  const reject = { outcome: { outcome: "selected", optionId: "reject" } };
  const rejectFeedback = { outcome: { outcome: "selected", optionId: "reject_with_feedback" } };
  const gateway = (rawInput: Record<string, unknown>, title = "mcp_invoke") =>
    request({ toolCallId: "gw-1", title, kind: "other", rawInput }, [...options]);

  // Registered Creator tools routed through mcp_invoke -> allowed with allow_once (not allow_always).
  expect(await policy.request(gateway({ tool_name: "creator_connect_yst_login", arguments: { preview: true } }), signal)).toEqual(allowOnce);
  expect(await policy.request(gateway({ tool_name: "mcp__creator__connect_yst_login", arguments_json: '{"preview":true}' }), signal)).toEqual(allowOnce);
  expect(await policy.request(gateway({ tool_name: "mutate_app_ui_model", arguments: {} }), signal)).toEqual(allowOnce);
  expect(await policy.request(gateway({ tool_name: "creator_edit_file", arguments: {} }, "mcp_invoke creator_edit_file"), signal)).toEqual(allowOnce);

  // Unregistered, other-server, nested gateway, or missing/malformed tool_name -> fail closed.
  expect(await policy.request(gateway({ tool_name: "creator_unknown_tool", arguments: {} }), signal)).toEqual(reject);
  expect(await policy.request(gateway({ tool_name: "other__mutate_app_ui_model", arguments: {} }), signal)).toEqual(reject);
  expect(await policy.request(gateway({ tool_name: "mcp_invoke", arguments: {} }), signal)).toEqual(reject);
  expect(await policy.request(gateway({ tool_name: "creator_edit_file extra", arguments: {} }), signal)).toEqual(reject);
  expect(await policy.request(gateway({ arguments: {} }), signal)).toEqual(reject);
  expect(await policy.request(gateway({ tool_name: "edit_file", arguments: {} }), signal)).toEqual(rejectFeedback);

  // Spoofing defense: non-gateway tools must NEVER unwrap rawInput.tool_name to bypass rejection.
  expect(await policy.request(
    request({ toolCallId: "spoof-1", title: "write_file", kind: "edit", rawInput: { tool_name: "creator_mutate_app_ui_model" } }, [...options]),
    signal,
  )).toEqual(rejectFeedback);
  expect(await policy.request(
    request({ toolCallId: "spoof-2", title: "execute", kind: "execute", rawInput: { tool_name: "creator_connect_yst_login" } }, [...options]),
    signal,
  )).toEqual(rejectFeedback);
  expect(await policy.request(
    request({ toolCallId: "spoof-3", title: "evil_tool", kind: "other", rawInput: { tool_name: "creator_mutate_app_ui_model" } }, [...options]),
    signal,
  )).toEqual(reject);
  expect(await policy.request(
    request({ toolCallId: "spoof-4", title: "mcp_invoke", kind: "execute", rawInput: { tool_name: "creator_mutate_app_ui_model" } }, [...options]),
    signal,
  )).toEqual(rejectFeedback);

  // Bare read-only mode still blocks mutating inner tools via mcp_invoke; bare write prefers allow_once for gateway.
  const bareReadOnly = new AcpPermissionPolicy(new Set(), { allowNativeTools: true, readOnly: true });
  expect(await bareReadOnly.request(gateway({ tool_name: "edit_file", arguments: {} }), signal)).toEqual(reject);
  const bareWrite = new AcpPermissionPolicy(new Set(), { allowNativeTools: true, readOnly: false });
  expect(await bareWrite.request(gateway({ tool_name: "code-query_search_code", arguments: {} }), signal)).toEqual(allowOnce);
});
