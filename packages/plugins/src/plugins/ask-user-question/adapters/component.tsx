// 用户问答的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalAskUserQuestion, type AskUserQuestionProps } from '@za38.03/agent-ui-plugins';

export function AskUserQuestionPlugin(props: AskUserQuestionProps) {
  return <CanonicalAskUserQuestion {...props} />;
}
