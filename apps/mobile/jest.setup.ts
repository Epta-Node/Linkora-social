// Jest setup for React Native testing
import "react-native-gesture-handler/jestSetup";
import { findInaccessibleTouchables, getFocusOrder, type A11yNode } from "./utils/a11y";

// react-native-reanimated v4's own mock.js pulls in react-native-worklets' real
// native-module bootstrap, which throws outside a device/simulator. Stub both
// packages with plain JS so no native binding is ever touched in tests.
jest.mock("react-native-worklets", () => ({
  __esModule: true,
  runOnJS: (fn: unknown) => fn,
  runOnUI: (fn: unknown) => fn,
}));

jest.mock("react-native-reanimated", () => {
  const RN = jest.requireActual("react-native");
  return {
    __esModule: true,
    default: {
      View: RN.View,
      Text: RN.Text,
      Image: RN.Image,
      ScrollView: RN.ScrollView,
      createAnimatedComponent: (c: unknown) => c,
    },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withTiming: (v: unknown) => v,
    withSpring: (v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSequence: (...args: unknown[]) => args[0],
    Easing: { linear: (t: unknown) => t, inOut: (fn: unknown) => fn, ease: 0 },
    cancelAnimation: jest.fn(),
    interpolate: (_v: unknown, _in: unknown, out: unknown[]) => out[0],
    Extrapolation: { CLAMP: "clamp" },
    runOnJS: (fn: unknown) => fn,
    createAnimatedComponent: (c: unknown) => c,
  };
});

// AsyncStorage has no native module under Jest. Use the package's official
// in-memory mock so anything that reads the theme preference can render.
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

// @gorhom/bottom-sheet drives its gestures and springs through reanimated
// worklets, which cannot run under Jest. The library ships a JS mock; wrap it
// with `__esModule` so the default `BottomSheet` import resolves correctly, and
// make imperative `close()` fire `onClose` like the real sheet does.
jest.mock("@gorhom/bottom-sheet", () => {
  const React = jest.requireActual("react");
  const mock = jest.requireActual("@gorhom/bottom-sheet/mock");
  const BottomSheet = React.forwardRef(
    (props: { children?: unknown; onClose?: () => void }, ref: unknown) => {
      React.useImperativeHandle(ref, () => ({
        snapToIndex: jest.fn(),
        snapToPosition: jest.fn(),
        expand: jest.fn(),
        collapse: jest.fn(),
        close: () => props.onClose?.(),
        forceClose: () => props.onClose?.(),
      }));
      return props.children;
    }
  );
  return { __esModule: true, ...mock, default: BottomSheet };
});

// Mock react-native-svg — prevents TurboModuleRegistry.getEnforcing crash in Jest.
// lucide-react-native renders via react-native-svg; stubbing it here covers both.
jest.mock("react-native-svg", () => {
  const stub = () => null;
  return {
    __esModule: true,
    default: stub,
    Svg: stub,
    Circle: stub,
    Ellipse: stub,
    G: stub,
    Text: stub,
    TSpan: stub,
    TextPath: stub,
    Path: stub,
    Polygon: stub,
    Polyline: stub,
    Line: stub,
    Rect: stub,
    Use: stub,
    Image: stub,
    Symbol: stub,
    Defs: stub,
    LinearGradient: stub,
    RadialGradient: stub,
    Stop: stub,
    ClipPath: stub,
    Pattern: stub,
    Mask: stub,
    ForeignObject: stub,
  };
});

// Mock lucide-react-native — each named icon export becomes a no-op component.
// Using a Proxy avoids listing every icon individually.
jest.mock(
  "lucide-react-native",
  () =>
    new Proxy(
      { __esModule: true },
      {
        get: (_target: Record<string, unknown>, name: string) => {
          if (name === "__esModule") return true;
          return () => null;
        },
      }
    )
);

// Native modules without a Jest build. SQLite gets the in-memory fake.
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("expo-sqlite", () => ({
  openDatabaseSync: () => jest.requireActual("./jest.sqlite-fake").createFakeDb(),
}));

// Expo's ReadableStream polyfill does not work with Node's Request. axios probes
// the pair on import, and the unhandled rejection can kill the Jest process.
Object.defineProperty(globalThis, "ReadableStream", {
  configurable: true,
  writable: true,
  value: jest.requireActual("node:stream/web").ReadableStream,
});

// React Native always has a WebSocket, but Node 20 does not. Only the state
// constants are needed: no test should open a real connection.
Object.defineProperty(globalThis, "WebSocket", {
  configurable: true,
  writable: true,
  value: class {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    constructor() {
      throw new Error("Tests must mock WebSocket before opening a connection");
    }
  },
});

// Global test timeout
jest.setTimeout(10000);

// Suppress console warnings during tests
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("Warning: ReactDOM.render is deprecated")) {
    return;
  }
  originalWarn.call(console, ...args);
};

// Mock expo-secure-store
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));

// Mock expo-notifications
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(() => Promise.resolve({ status: "granted" })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ status: "granted" })),
  getExpoPushTokenAsync: jest.fn(() => Promise.resolve({ data: "ExponentPushToken[dummy]" })),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve()),
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
  clearLastNotificationResponseAsync: jest.fn(() => Promise.resolve()),
  removeNotificationSubscription: jest.fn(),
  AndroidImportance: {
    MAX: 4,
  },
}));

jest.mock(
  "expo-haptics",
  () => ({
    impactAsync: jest.fn(() => Promise.resolve()),
    notificationAsync: jest.fn(() => Promise.resolve()),
    ImpactFeedbackStyle: {
      Light: "light",
      Medium: "medium",
      Heavy: "heavy",
    },
    NotificationFeedbackType: { Success: "success", Error: "error" },
  }),
  { virtual: true }
);

// Accessibility assertions, available in every suite (types/jest-a11y.d.ts).
expect.extend({
  toHaveNoA11yViolations(root: A11yNode) {
    const violations = findInaccessibleTouchables(root);
    return {
      pass: violations.length === 0,
      message: () =>
        violations.length === 0
          ? "Expected unlabelled interactive elements, but found none"
          : `Found interactive elements without a label or role:\n${this.utils.printReceived(violations)}`,
    };
  },
  toHaveFocusOrder(root: A11yNode, expected: string[]) {
    const order = getFocusOrder(root);
    return {
      pass: this.equals(order, expected),
      message: () => this.utils.printDiffOrStringify(expected, order, "Expected", "Received", true),
    };
  },
});
