import React from "react";
import { Modal } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { TipConfirmSheet } from "../TipConfirmSheet";
import { findInaccessibleTouchables } from "../../utils/a11y";

describe("TipConfirmSheet (#2095)", () => {
  const RECIPIENT = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";

  it("displays recipient, amount, asset, and confirms only via the Send Tip button", () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();

    render(
      <TipConfirmSheet
        appName="Tip Jar"
        recipient={RECIPIENT}
        amount="5"
        asset="XLM"
        postId={42}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByText(RECIPIENT)).toBeTruthy();
    expect(screen.getByText("5 XLM")).toBeTruthy();
    expect(screen.getByText("#42")).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Confirm and send tip" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels cleanly via Cancel button or sheet dismissal without confirming", () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();

    render(
      <TipConfirmSheet
        recipient={RECIPIENT}
        amount="2.5"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    act(() => {
      screen.UNSAFE_getByType(Modal).props.onRequestClose();
    });
    fireEvent.press(screen.getByRole("button", { name: "Cancel tip" }));

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("has no unlabelled interactive elements", () => {
    render(
      <TipConfirmSheet
        recipient={RECIPIENT}
        amount="1"
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />
    );
    expect(findInaccessibleTouchables(screen.UNSAFE_root)).toEqual([]);
  });
});
