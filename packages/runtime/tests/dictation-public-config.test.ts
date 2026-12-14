import { expectTypeOf, it } from "vitest";
import type { ConversationRuntimeProviderProps, DictationConfig } from "../src/public.js";
import type { AgentProps } from "../src/ui/application/Agent.js";
import type { AgentUIProjectOptions } from "../src/ui/project-context.js";

it("exposes only the streaming endpoint without an adapter override", () => {
  expectTypeOf<keyof DictationConfig>().toEqualTypeOf<"websocketUrl">();
  expectTypeOf<Extract<keyof ConversationRuntimeProviderProps, "dictationAdapter">>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof AgentProps, "dictationAdapter">>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof AgentUIProjectOptions["conversationServices"], "dictationAdapter">>().toEqualTypeOf<never>();
});
