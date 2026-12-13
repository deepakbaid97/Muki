import pkg from '../../../package.json';

export const APP_NAME = 'Muki';
export const APP_VERSION: string = typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.0.0';
export const PRIVACY_POLICY_URL = 'https://deepakbaid97.github.io/Muki/privacy-policy.html';
export const SUPPORT_URL = 'https://github.com/deepakbaid97/Muki/issues';
