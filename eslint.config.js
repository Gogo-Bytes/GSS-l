import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import unicorn from 'eslint-plugin-unicorn';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', 'artifacts/**', '**/node_modules/**']
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['compiler/src/application/**/*.ts', 'compiler/src/infrastructure/**/*.ts'],
    ignores: ['**/*.d.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['@csstools/css-tokenizer', 'postcss-value-parser'].map((name) => ({
            name,
            message: 'Use the Compiler CSS syntax reader in domain/css-syntax.ts.'
          }))
        }
      ]
    }
  },
  {
    files: ['compiler/src/domain/**/*.ts'],
    ignores: ['compiler/src/domain/css-syntax.ts', '**/*.d.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../application/**', '../infrastructure/**', 'node:*'],
              message:
                'Domain layer must remain pure and independent of application/infrastructure/Node APIs.'
            }
          ],
          paths: [
            ...['@csstools/css-tokenizer', 'postcss-value-parser'].map((name) => ({
              name,
              message: 'Use the Compiler CSS syntax reader in domain/css-syntax.ts.'
            })),
            ...['postcss', 'lightningcss', 'react'].map((name) => ({
              name,
              message: 'Domain layer must remain framework- and parser-agnostic.'
            }))
          ]
        }
      ]
    }
  },
  {
    files: ['compiler/src/domain/css-syntax.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../application/**', '../infrastructure/**', 'node:*'],
              message:
                'Domain layer must remain pure and independent of application/infrastructure/Node APIs.'
            }
          ],
          paths: ['postcss', 'lightningcss', 'react'].map((name) => ({
            name,
            message: 'Domain layer must remain framework- and parser-agnostic.'
          }))
        }
      ]
    }
  },
  {
    files: ['compiler/src/**/*.ts', 'adapters/*/src/**/*.ts', 'integrations/*/src/**/*.ts'],
    ignores: ['**/*.d.ts'],
    rules: {
      'no-console': 'error'
    }
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs'],
    plugins: { unicorn },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-else-return': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'object-shorthand': 'error',
      'unicorn/filename-case': ['error', { case: 'kebabCase' }],
      'unicorn/prefer-node-protocol': 'error'
    }
  },
  {
    files: [
      'compiler/src/**/*.ts',
      'adapters/*/src/**/*.ts',
      'integrations/*/src/**/*.ts',
      'types/src/**/*.ts'
    ],
    rules: {
      'max-depth': ['error', 4],
      'max-lines': ['error', { max: 550, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 100, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 18]
    }
  },
  {
    files: ['**/*.tsx'],
    rules: {
      'unicorn/filename-case': 'off'
    }
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_'
        }
      ]
    }
  },
  eslintConfigPrettier,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs'],
    rules: {
      curly: ['error', 'all']
    }
  }
);
