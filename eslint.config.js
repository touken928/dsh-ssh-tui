import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['lib/**', 'dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/types.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['*', '.*'] }],
    },
  },
  {
    files: ['src/ssh/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '../ui/*',
            '../harness/*',
            '@opentui/*',
            '@deepseek-ai/*',
            '@xterm/*',
            'node-pty',
          ],
        },
      ],
    },
  },
  {
    files: ['src/ui/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['../harness/*', '@deepseek-ai/*'] },
      ],
    },
  },
  {
    files: [
      'src/ui/{text,layout,composer,markdown,history,canvas,chat,tree,picker,review,menu}.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '../ssh/*',
            '../harness/*',
            '@deepseek-ai/*',
            '@xterm/*',
            'node-pty',
          ],
        },
      ],
    },
  },
  {
    files: ['src/harness/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['../ui/*', '@opentui/*', '@xterm/*', 'node-pty'] },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs,ts}'],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: {
      // Terminal input is intentionally matched against ASCII control ranges.
      'no-control-regex': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-duplicate-imports': 'error',
      'prefer-const': 'error',
      eqeqeq: 'error',
    },
  },
]
