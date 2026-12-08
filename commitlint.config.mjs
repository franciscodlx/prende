// Conventional Commits. Los mensajes van en español; el tipo, en inglés (feat, fix, docs…).
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      ['api', 'web', 'e2e', 'infra', 'docs', 'ci', 'deps', 'domain', 'pey', 'device'],
    ],
    'subject-case': [0],
  },
};
