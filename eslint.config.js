import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', 'artifacts/**', '**/node_modules/**']
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['compiler/src/**/*.ts'],
    ignores: ['compiler/src/domain/css-syntax.ts', '**/*.d.ts'],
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
  eslintConfigPrettier
);
