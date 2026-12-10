import type { CreateElicitationRequest, CreateElicitationResponse, ElicitationPropertySchema } from "@agentclientprotocol/sdk";
import { parseCreatorQuestion, type CreatorQuestionStep } from "../creatorInterruptTypes.js";
import { isRecord } from "../runtimeContract.js";
import { acpError } from "./client.js";

type Answers = Record<string, string[]>;
export async function validateAnswers(steps: CreatorQuestionStep[], value: unknown): Promise<Answers> {
  if (!isRecord(value) || Object.values(value).some(choice =>
    !Array.isArray(choice) || choice.some(id => typeof id !== "string"))) {
    throw acpError("CREATOR_INTERRUPT_ANSWER_INVALID");
  }
  const answers = value as Answers;
  // Keep the existing Creator answer rules for both engines. Load the
  // built-in module only when an explicit resume needs its validator.
  const { validateAnswers: validateCreatorAnswers } = await import("../runner.js");
  try { validateCreatorAnswers(steps, answers); }
  catch { throw acpError("CREATOR_INTERRUPT_ANSWER_INVALID"); }
  return answers;
}

function options(field: ElicitationPropertySchema) {
  const choices = field.type === "string" ? field
    : field.type === "array" ? field.items : undefined;
  if (!choices) return [];
  const titled = "oneOf" in choices ? choices.oneOf : "anyOf" in choices ? choices.anyOf : undefined;
  if (titled?.length) return titled.map(({ const: id, title }) => ({ id, label: title }));
  return ("enum" in choices && choices.enum ? choices.enum : []).map(id => ({ id, label: id }));
}

export function translateElicitation(request: CreateElicitationRequest) {
  if (request.mode !== "form") return;
  const { properties = {}, required = [] } = request.requestedSchema;
  const steps: CreatorQuestionStep[] = [];
  for (const [id, field] of Object.entries(properties)) {
    const items = options(field);
    // Some ACP Agents include an optional free-text companion for allow_other. The
    // existing Creator question UI can still submit the supported selections.
    if (!items.length && !required?.includes(id)) continue;
    const multiple = field.type === "array";
    steps.push({ id, question: field.title || request.message, options: items,
      selectionMode: multiple ? "multiple" : "single",
      minSelections: multiple ? field.minItems ?? (required?.includes(id) ? 1 : 0) : 1,
      maxSelections: multiple ? field.maxItems ?? items.length : 1,
      ...(field.description ? { description: field.description } : {}),
    });
  }
  const question = parseCreatorQuestion({ kind: "question", id: "validation", interruptId: "validation", status: "pending", steps });
  if (!question) return;
  return {
    steps: question.steps,
    answer(answers: Answers): CreateElicitationResponse {
      return { action: "accept", content: Object.fromEntries(question.steps.map(step => [step.id,
        step.selectionMode === "single" ? answers[step.id]![0]! : answers[step.id]!])) };
    },
  };
}
