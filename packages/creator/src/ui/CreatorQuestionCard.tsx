import { useState, type KeyboardEvent } from "react";
import { Check, CircleHelp } from "lucide-react";
import {
  CREATOR_QUESTION_OTHER_MAX_CHARS,
  encodeCreatorQuestionOtherAnswer,
  extractCreatorQuestionOtherAnswer,
  type CreatorQuestionActivity,
  type CreatorQuestionStep,
} from "../agent/creatorInterruptTypes.js";
import { Button } from "./components/button.js";
import { formatLocaleMessage, useCreatorLocale } from "./i18n/locale.js";
import { creatorDisplayText } from "./product-presentation.js";

function splitInitialAnswers(activity: CreatorQuestionActivity): {
  presets: Record<string, string[]>;
  otherSelected: Record<string, boolean>;
  otherText: Record<string, string>;
} {
  const presets: Record<string, string[]> = {};
  const otherSelected: Record<string, boolean> = {};
  const otherText: Record<string, string> = {};
  for (const step of activity.steps) {
    const raw = activity.answers?.[step.id] ?? [];
    const stepPresets: string[] = [];
    for (const entry of raw) {
      const custom = extractCreatorQuestionOtherAnswer(entry);
      if (custom !== undefined) {
        otherSelected[step.id] = true;
        otherText[step.id] = custom;
      } else {
        stepPresets.push(entry);
      }
    }
    presets[step.id] = stepPresets;
    if (step.allowOther && step.options.length === 0) {
      otherSelected[step.id] = true;
    }
  }
  return { presets, otherSelected, otherText };
}

function stepAnswers(
  step: CreatorQuestionStep,
  presets: readonly string[],
  otherSelected: boolean,
  otherText: string,
): { values: string[]; valid: boolean } {
  const trimmed = otherText.trim();
  const wantsOther = Boolean(step.allowOther && (step.options.length === 0 || otherSelected));
  if (wantsOther && (!trimmed || trimmed.length > CREATOR_QUESTION_OTHER_MAX_CHARS)) {
    return { values: [], valid: false };
  }
  const values = step.selectionMode === "single"
    ? (wantsOther ? [encodeCreatorQuestionOtherAnswer(trimmed)] : [...presets])
    : [...presets, ...(wantsOther ? [encodeCreatorQuestionOtherAnswer(trimmed)] : [])];
  const valid = values.length >= step.minSelections
    && values.length <= step.maxSelections
    && (step.selectionMode !== "single" || values.length === 1);
  return { values, valid };
}

export function CreatorQuestionCard({ activity, onAnswer, onAbandon }: {
  activity: CreatorQuestionActivity;
  onAnswer: (answers: Record<string, string[]>) => void;
  onAbandon: () => void;
}) {
  const localeMessages = useCreatorLocale();
  const initial = splitInitialAnswers(activity);
  const [presets, setPresets] = useState<Record<string, string[]>>(initial.presets);
  const [otherSelected, setOtherSelected] = useState<Record<string, boolean>>(initial.otherSelected);
  const [otherText, setOtherText] = useState<Record<string, string>>(initial.otherText);

  const computed = activity.steps.map(step => ({
    step,
    result: stepAnswers(step, presets[step.id] ?? [], Boolean(otherSelected[step.id]), otherText[step.id] ?? ""),
  }));
  const ready = computed.every(item => item.result.valid);
  const inactive = activity.status !== "pending";

  const submitAnswers = () => {
    if (!ready || inactive) return;
    onAnswer(Object.fromEntries(computed.map(item => [item.step.id, item.result.values])));
  };

  const handleOtherKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
    if (event.key === "Enter" && !event.shiftKey && !composing) {
      event.preventDefault();
      submitAnswers();
    }
  };

  const resolvedCustomText = (stepId: string): string | undefined => {
    for (const entry of activity.answers?.[stepId] ?? []) {
      const custom = extractCreatorQuestionOtherAnswer(entry);
      if (custom !== undefined) return custom;
    }
    return undefined;
  };

  return <article className="creator-question-card creator-ui-scope" aria-label={localeMessages.creatorQuestion.creatorQuestion} data-status={activity.status}>
    <header className="creator-question-header"><CircleHelp aria-hidden="true" /><span>{activity.status === "resolved" ? localeMessages.creatorQuestion.selectionConfirmed : activity.status === "stale" ? localeMessages.creatorQuestion.thisQuestionHasExpired : localeMessages.creatorQuestion.yourSelectionIsNeeded}</span></header>
    {activity.steps.map(step => {
      const isOtherChecked = Boolean(otherSelected[step.id]);
      const resolvedOther = activity.status === "resolved" ? resolvedCustomText(step.id) : undefined;
      const otherLabel = step.otherLabel || localeMessages.creatorQuestion.otherOption;
      const otherPlaceholder = step.otherPlaceholder || localeMessages.creatorQuestion.otherPlaceholder;
      const pureFreeText = Boolean(step.allowOther && step.options.length === 0);

      return <fieldset key={step.id} disabled={inactive}>
        <legend>{creatorDisplayText(step.question)}</legend>
        {step.description ? <p>{creatorDisplayText(step.description)}</p> : null}
        {activity.status === "pending" ? <small className="creator-question-selection-hint">
          {pureFreeText
            ? localeMessages.creatorQuestion.enterAnswer
            : step.selectionMode === "single"
              ? localeMessages.creatorQuestion.chooseOne
              : formatLocaleMessage(localeMessages.creatorQuestion.chooseItems, step.minSelections, step.maxSelections)}
        </small> : null}
        {step.options.map(option => {
          const checked = (presets[step.id] ?? []).includes(option.id);
          const shown = activity.status === "resolved" ? (activity.answers?.[step.id] ?? []).includes(option.id) : checked;
          if (activity.status === "resolved" && !shown) return null;
          return <label key={option.id} className="creator-question-option" data-selected={shown}>
            {activity.status === "resolved" ? <Check aria-hidden="true" className="cui:size-4 cui:text-primary" /> : activity.status === "stale" ? null : <input
              type={step.selectionMode === "single" ? "radio" : "checkbox"}
              name={`${activity.id}-${step.id}`}
              checked={checked}
              onChange={() => {
                setPresets(current => {
                  const prior = current[step.id] ?? [];
                  const selected = step.selectionMode === "single" ? [option.id]
                    : checked ? prior.filter(id => id !== option.id) : [...prior, option.id];
                  return { ...current, [step.id]: selected };
                });
                if (step.selectionMode === "single") {
                  setOtherSelected(current => ({ ...current, [step.id]: false }));
                }
              }}
            />}
            <span><strong>{creatorDisplayText(option.label)}</strong>{option.description ? <small>{creatorDisplayText(option.description)}</small> : null}</span>
          </label>;
        })}
        {step.allowOther && (activity.status !== "resolved" || resolvedOther !== undefined) ? (
          activity.status === "resolved" ? (
            <div className="creator-question-option creator-question-option--other" data-selected={true}>
              <Check aria-hidden="true" className="cui:size-4 cui:text-primary" />
              <span>
                <strong>{creatorDisplayText(otherLabel)}</strong>
                <small>{creatorDisplayText(resolvedOther ?? "")}</small>
              </span>
            </div>
          ) : (
            <div
              className="creator-question-option creator-question-option--other"
              data-selected={pureFreeText || isOtherChecked}
            >
              {!pureFreeText && activity.status !== "stale" ? (
                <label className="creator-question-other-toggle">
                  <input
                    type={step.selectionMode === "single" ? "radio" : "checkbox"}
                    name={`${activity.id}-${step.id}`}
                    checked={isOtherChecked}
                    onChange={() => {
                      const nextChecked = step.selectionMode === "single" ? true : !isOtherChecked;
                      setOtherSelected(current => ({ ...current, [step.id]: nextChecked }));
                      if (step.selectionMode === "single") {
                        setPresets(current => ({ ...current, [step.id]: [] }));
                      }
                    }}
                  />
                  <span><strong>{creatorDisplayText(otherLabel)}</strong></span>
                </label>
              ) : null}
              {activity.status !== "stale" ? (
                <textarea
                  className="creator-question-other-input"
                  aria-label={creatorDisplayText(otherLabel)}
                  placeholder={otherPlaceholder}
                  rows={2}
                  maxLength={CREATOR_QUESTION_OTHER_MAX_CHARS}
                  value={otherText[step.id] ?? ""}
                  onFocus={() => {
                    if (!pureFreeText && !isOtherChecked) {
                      setOtherSelected(current => ({ ...current, [step.id]: true }));
                      if (step.selectionMode === "single") {
                        setPresets(current => ({ ...current, [step.id]: [] }));
                      }
                    }
                  }}
                  onChange={event => {
                    const value = event.target.value;
                    setOtherText(current => ({ ...current, [step.id]: value }));
                    if (!pureFreeText && value.trim()) {
                      setOtherSelected(current => ({ ...current, [step.id]: true }));
                      if (step.selectionMode === "single") {
                        setPresets(current => ({ ...current, [step.id]: [] }));
                      }
                    }
                  }}
                  onKeyDown={handleOtherKeyDown}
                />
              ) : (
                <span><strong>{creatorDisplayText(otherLabel)}</strong></span>
              )}
            </div>
          )
        ) : null}
      </fieldset>;
    })}
    {activity.status === "pending" ? <div className="creator-question-actions"><Button size="sm" type="button" disabled={!ready}
      onClick={submitAnswers}>

      {localeMessages.creatorQuestion.confirmSelection}
    </Button><Button size="sm" variant="ghost" type="button" onClick={onAbandon}>{localeMessages.creatorQuestion.abandonThisTask}</Button></div> : null}
    {activity.status === "submitting" ? <p role="status">{localeMessages.creatorQuestion.continuingCreatorTask}</p> : null}
    {activity.status === "stale" ? <p role="alert">{localeMessages.creatorQuestion.thisQuestionSAgentExecutionHasExpiredStart}</p> : null}
  </article>;
}
