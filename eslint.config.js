import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // Eval fixtures are a user's project as they wrote it, outside every tsconfig.
    ignores: ['**/dist/**', '**/node_modules/**', 'evals/**/fixture/**'],
  },

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
    rules: {
      // CLAUDE.md: no `as` casts that defeat the compiler, no non-null assertions.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',

      // The prototype deadlocked twice on a condition that could never be met once a
      // value hit its clamp. Every search in this repo is a bounded `for`.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'WhileStatement',
          message: 'Unbounded loop. Use a bounded `for` that returns its best effort.',
        },
        {
          selector: 'DoWhileStatement',
          message: 'Unbounded loop. Use a bounded `for` that returns its best effort.',
        },
      ],
    },
  },

  {
    // Invariant 2: the audit re-derives every constraint from the emitted values and
    // must not share code with the solver, or it proves nothing. Types carry no maths,
    // so those may cross; values may not.
    files: ['packages/solver/src/audit/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*', '../../*'],
              allowTypeImports: true,
              message:
                'The audit carries its own colour maths on purpose. Import types only; see audit/colour.ts.',
            },
          ],
        },
      ],
    },
  },

  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },

  prettier,
);
