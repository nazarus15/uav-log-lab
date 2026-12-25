import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'private-logs', '.loglab', 'tools/gate.mjs', 'test-results', 'playwright-report'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-console': 'error',
      eqeqeq: 'error',
    },
  },
  {
    // Парсери не знають про інтерфейс; правила працюють лише зі спільною моделлю.
    files: ['src/parsers/**', 'src/rules/**', 'src/dsp/**', 'src/model/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['*/ui/*', 'react', 'react-dom', '*/storage/*'] }] },
  },
  {
    files: ['src/rules/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['*/ui/*', 'react', '*/parsers/*', '*/storage/*'] }] },
  },
);
