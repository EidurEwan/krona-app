// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // This guards against HTML entity mistakes, which React Native's <Text> can't make.
    rules: { 'react/no-unescaped-entities': 'off' },
  },
]);
