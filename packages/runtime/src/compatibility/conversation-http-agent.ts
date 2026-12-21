import { HttpAgent, runHttpRequest, transformHttpEventStream } from "@ag-ui/client";
import { tap } from "rxjs";
import type { ConversationLoadedThread } from "../threads/types.js";
import { normalizeSseResponse } from "./sse-line-endings.js";

export class ConversationHttpAgent extends HttpAgent {
  /** Expose connect only when this history load identified a running turn.
   * assistant-ui feature-detects it to distinguish detach from cancellation. */
  prepareConnection(open: NonNullable<ConversationLoadedThread["connect"]>) {
    const threadId = this.threadId;
    const controller = new AbortController();
    this.abortController = controller;
    this.connect = () => {
      const request = runHttpRequest(async () => {
        const response = await open({ signal: controller.signal });
        if (response.ok && (!response.body ||
          response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/event-stream")) {
          throw new Error("AGENT_UI_RESUME_SSE_REQUIRED");
        }
        return normalizeSseResponse(response);
      });
      return transformHttpEventStream(request).pipe(
        tap({
          next(event) {
            if (event.type === "RUN_STARTED" && (!("threadId" in event) || event.threadId !== threadId)) {
              throw new Error("AGENT_UI_RESUME_THREAD_MISMATCH");
            }
          },
          // Detach can happen before fetch has even returned its headers.
          unsubscribe: () => controller.abort(),
        }),
      );
    };
  }
}
