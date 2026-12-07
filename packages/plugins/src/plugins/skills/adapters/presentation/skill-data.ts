// 校验并读取技能数据，只保留提交消息所需的技能标识和名称。
import type {
  ComposerData,
  ComposerDataSource,
  ComposerMessageDataAdapter,
} from '@za38.03/agent-ui-plugins/composer-support';

export interface ConversationSkillData {
  readonly id: string;
  readonly label: string;
}

export function readConversationSkillData(value: unknown): ConversationSkillData | null {
  return typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    'label' in value &&
    typeof value.label === 'string' &&
    value.label.trim().length > 0
    ? (value as ConversationSkillData)
    : null;
}

/** 通过来源信息识别能力，不依赖插件实例名称。 */
export function readSubmittedSkill(
  data: Readonly<Record<string, ComposerData>>,
  sources: Readonly<Record<string, ComposerDataSource>>,
): ConversationSkillData | null {
  for (const [owner, source] of Object.entries(sources)) {
    if (source.pluginId === 'skills') {
      const skill = readConversationSkillData(data[owner]);
      if (skill) return skill;
    }
  }
  return null;
}

/** 消息中技能数据的持久化由技能能力负责。 */
export const skillsMessageDataAdapter: ComposerMessageDataAdapter = {
  metadataKeys: ['skill'],
  fromMetadata(metadata): Readonly<Record<string, ComposerData>> {
    const skill = readConversationSkillData(metadata.skill);
    return skill ? { skills: { id: skill.id, label: skill.label } } : {};
  },
  toMetadata(data, sources): Readonly<Record<string, ComposerData>> {
    const skill = readSubmittedSkill(data, sources);
    return skill ? { skill: { id: skill.id, label: skill.label } } : {};
  },
};
