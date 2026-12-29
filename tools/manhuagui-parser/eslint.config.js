import antfu from '@antfu/eslint-config'

export default antfu({
  antislop: true,
  formatters: true,
  rules: {
    'antfu/reasonable-newline': 'off',
    'node/prefer-global/process': 'off',
    'node/prefer-global/buffer': 'off',
  },
  ignores: ['bun.lock'],
}).override('antfu/antislop/rules/universal', {
  rules: { 'slop/no-em-dash': 'off' },
})
