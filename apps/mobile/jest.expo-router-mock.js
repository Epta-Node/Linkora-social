const router = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: jest.fn(() => false),
};

module.exports = {
  router,
  // Renders nothing; tests read the target from `Redirect.mock.calls`.
  Redirect: jest.fn(() => null),
  Tabs: Object.assign(({ children }) => children, {
    Screen: () => null,
  }),
  useLocalSearchParams: () => ({}),
  useRouter: () => router,
};
