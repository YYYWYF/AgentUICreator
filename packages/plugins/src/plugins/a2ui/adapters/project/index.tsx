import { A2uiPlugin as Implementation } from '@za38.03/agent-ui-plugins/a2ui';
import type { ComponentProps } from 'react';

export const A2uiPlugin = (props: ComponentProps<typeof Implementation>) => {
  return <Implementation {...props} />;
};
