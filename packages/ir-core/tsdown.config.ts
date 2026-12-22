import type { UserConfig } from 'tsdown';

const config: UserConfig = {
  entry: ['src/index.ts', 'src/view.ts'],
  platform: 'neutral',
  dts: true
};

export default config;
