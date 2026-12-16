import pkg from '../../../package.json';

export const APP_NAME = 'Muki';
export const APP_VERSION: string = typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.0.0';
export const PRIVACY_POLICY_URL =
  'https://fork-saw-6c6.notion.site/Muki-Privacy-Policy-435d06446f6480998d65c41fc81cc5a3';
export const SUPPORT_URL = 'https://github.com/deepakbaid97/Muki/issues';
