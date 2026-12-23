module.exports = {
  preset: "jest-expo",
  transformIgnorePatterns: [
    "node_modules/(?!.pnpm/|(?:.pnpm/[^/]+/node_modules/)?(jest-)?react-native|(?:.pnpm/[^/]+/node_modules/)?@react-native(-community)?/|(?:.pnpm/[^/]+/node_modules/)?@react-native[/+]js-polyfills|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|lucide-react-native)",
  ],
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  moduleNameMapper: {
    "^expo-router$": "<rootDir>/jest.expo-router-mock.js",
    "^@stellar/wallet-kit$": "<rootDir>/jest.wallet-kit-mock.js",
    // The workspace SDK is consumed from source (per tsconfig `paths`), not from
    // its compiled `dist`, so point Jest at the TypeScript entry point.
    "^linkora-sdk$": "<rootDir>/../../packages/sdk/src/index.ts",
    // Same for the shared types/schemas package.
    "^@linkora/types$": "<rootDir>/../../packages/types/src/index.ts",
    // Jest prefers .js, so it would load the outdated secureStorage.js instead
    // of the TypeScript module the app is bundled with.
    "^(\\.{1,2}(?:/.*)?)/secureStorage$": "$1/secureStorage.ts",
  },
  collectCoverage: true,
  coverageReporters: ["json", "lcov", "text", "clover"],
};
