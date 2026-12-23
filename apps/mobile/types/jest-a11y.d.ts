/** Accessibility matchers registered in jest.setup.ts. */
export {};

declare global {
  namespace jest {
    interface Matchers<R> {
      /** Every interactive element in the rendered tree has a label and a role. */
      toHaveNoA11yViolations(): R;
      /** Interactive elements are reached in this order, by accessible name. */
      toHaveFocusOrder(names: string[]): R;
    }
  }
}
