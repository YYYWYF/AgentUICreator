import type { CreateElicitationRequest, CreateElicitationResponse, ElicitationPropertySchema } from "@agentclientprotocol/sdk";
import {
  extractCreatorQuestionOtherAnswer,
  parseCreatorQuestion,
  type CreatorQuestionStep,
} from "../creatorInterruptTypes.js";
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

function isFreeTextStringField(field: ElicitationPropertySchema | undefined): boolean {
  return Boolean(field && field.type === "string" && options(field).length === 0);
}

export function translateElicitation(request: CreateElicitationRequest) {
  if (request.mode !== "form") return;
  const { properties = {}, required = [] } = request.requestedSchema;
  const entries = Object.entries(properties);
  const consumedOtherIds = new Set<string>();
  const otherFieldByStep = new Map<string, string>();
  const steps: CreatorQuestionStep[] = [];

  for (const [id, field] of entries) {
    if (consumedOtherIds.has(id)) continue;
    const items = options(field);
    if (!items.length) {
      if (required?.includes(id) && field.type === "string") {
        otherFieldByStep.set(id, id);
        steps.push({
          id,
          question: field.title || request.message,
          options: [],
          selectionMode: "single",
          minSelections: 1,
          maxSelections: 1,
          allowOther: true,
          ...(field.description ? { description: field.description } : {}),
        });
      }
      continue;
    }

    const companionId = `${id}_other`;
    const companionField = properties[companionId];
    const hasCompanionOther = isFreeTextStringField(companionField);
    if (hasCompanionOther) {
      consumedOtherIds.add(companionId);
      otherFieldByStep.set(id, companionId);
    }

    const multiple = field.type === "array";
    const maxSelections = multiple
      ? (field.maxItems ?? items.length + (hasCompanionOther ? 1 : 0))
      : 1;
    steps.push({
      id,
      question: field.title || request.message,
      options: items,
      selectionMode: multiple ? "multiple" : "single",
      minSelections: multiple ? field.minItems ?? (required?.includes(id) ? 1 : 0) : 1,
      maxSelections,
      ...(field.description ? { description: field.description } : {}),
      ...(hasCompanionOther ? { allowOther: true } : {}),
      ...(hasCompanionOther && companionField?.title ? { otherLabel: companionField.title } : {}),
    });
  }

  const question = parseCreatorQuestion({ kind: "question", id: "validation", interruptId: "validation", status: "pending", steps });
  if (!question) return;
  return {
    steps: question.steps,
    answer(answers: Answers): CreateElicitationResponse {
      const content: Record<string, string | string[]> = {};
      for (const step of question.steps) {
        const selected = answers[step.id] ?? [];
        const presets: string[] = [];
        let customText = "";
        for (const entry of selected) {
          const other = extractCreatorQuestionOtherAnswer(entry);
          if (other !== undefined) customText = other.trim();
          else presets.push(entry);
        }
        const otherFieldId = otherFieldByStep.get(step.id);
        if (step.options.length === 0) {
          if (customText) content[step.id] = customText;
          continue;
        }
        if (presets.length > 0) {
          content[step.id] = step.selectionMode === "single" ? presets[0]! : presets;
        }
        if (customText && otherFieldId) {
          content[otherFieldId] = customText;
        }
      }
      return { action: "accept", content };
    },
  };
}
