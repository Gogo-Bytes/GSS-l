import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      'artifacts/**',
      'integrations/{webpack,rspack,rsbuild,shared}/**'
    ]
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
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error'
    }
  }
);
