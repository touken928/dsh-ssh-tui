import js from '@eslint/js'
import globals from 'globals'

export default [
  js.configs.recommended,
  {
    files: ['src/ssh/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['../ui/*', '../harness/*', '@opentui/*', '@deepseek-ai/*'],
        },
      ],
    },
  },
  {
    files: ['src/ui/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['../harness/*', '@deepseek-ai/*'] },
      ],
    },
  },

  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: {
      // Terminal input is intentionally matched against ASCII control ranges.
      'no-control-regex': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-duplicate-imports': 'error',
      'prefer-const': 'error',
      eqeqeq: 'error',
    },
  },
]
