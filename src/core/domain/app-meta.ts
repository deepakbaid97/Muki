import pkg from '../../../package.json';

export const APP_NAME = 'Muki';
export const APP_VERSION: string = typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.0.0';
