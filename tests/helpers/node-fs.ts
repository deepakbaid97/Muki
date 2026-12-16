// Minimal typed wrappers around Node built-ins for Vitest tests (keeps tsconfig free of @types/node)

export interface NodeFsLike {
  existsSync(filePath: string): boolean;
  mkdirSync(dirPath: string, options?: { recursive?: boolean }): void;
  mkdtempSync(prefix: string): string;
  copyFileSync(src: string, dest: string): void;
  unlinkSync(filePath: string): void;
  readFileSync(filePath: string): Uint8Array;
  readFileSync(filePath: string, encoding: 'utf8'): string;
  writeFileSync(filePath: string, data: string | Uint8Array): void;
  rmSync(targetPath: string, options?: { recursive?: boolean; force?: boolean }): void;
}

export interface NodeOsLike {
  tmpdir(): string;
}

export interface NodePathLike {
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
}

export interface NodeUrlLike {
  pathToFileURL(filePath: string): { toString(): string };
  fileURLToPath(url: string): string;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
export const nodeFs = require('node:fs') as NodeFsLike;
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const nodeOs = require('node:os') as NodeOsLike;
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const nodePath = require('node:path') as NodePathLike;
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const nodeUrl = require('node:url') as NodeUrlLike;
