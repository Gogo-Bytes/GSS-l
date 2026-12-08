import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', 'artifacts/**']
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['compiler/src/**/*.ts'],
    ignores: ['compiler/src/domain/css-syntax.ts', '**/*.d.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: ['css-tree/utils', 'css-tree/tokenizer', 'css-tree', '@csstools/css-tokenizer',
      'postcss-value-parser'].map(name => ({ name, message: 'Use the Compiler CSS syntax reader in domain/css-syntax.ts.' })) }] }
  },
  {
    files: ['compiler/src/{application,domain,infrastructure}/**/*.ts', 'tests/src/{index,keyframes}.ts'],
    ignores: ['**/module-identity.ts', '**/*.d.ts'],
    rules: { 'no-restricted-syntax': ['error', {
      selector: 'CallExpression[callee.type="MemberExpression"][callee.property.name=/^trim(Start|End)?$/]',
      message: 'Use parsed CSS boundaries or CSS whitespace, not JavaScript trim.'
    }] }
  },
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error'
    }
  }
);
