import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** A name that starts with _ is left out on purpose. */
const unused = ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }];

export default defineConfig(
  globalIgnores(['**/dist/', 'target/', 'site/.next/', 'site/out/', 'android-app/android/']),
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-unused-vars': unused,
      // a default in front of a try block says what holds when it fails
      'no-useless-assignment': 'off',
      // users read a sentence instead of the node's words, and there is no log that would show the cause
      'preserve-caught-error': 'off',
    },
  },
  {
    files: ['core/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.nodeBuiltin, ...globals.browser } },
  },
  {
    files: ['**/*.{ts,tsx,mts}'],
    extends: [tseslint.configs.recommended],
    rules: { '@typescript-eslint/no-unused-vars': unused },
  },
  {
    files: ['extension/src/**/*.tsx', 'site/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    // the rules that need to know the types
    files: ['extension/src/**/*.{ts,tsx}'],
    languageOptions: { parserOptions: { project: 'extension/tsconfig.json' } },
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
);
