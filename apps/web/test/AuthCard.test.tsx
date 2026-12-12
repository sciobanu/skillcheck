import { screen } from "@testing-library/react";
import { renderWithTheme } from "./render";
import { expect, it } from "vitest";
import { AuthCard } from "../src/pages/AuthCard";

it("renders the Vettora mark and the brand panel copy beside the form", () => {
  renderWithTheme(
    <AuthCard title="Sign in">
      <p>form</p>
    </AuthCard>,
  );
  expect(screen.getByAltText("Vettora")).toHaveAttribute("src", "/brand/vettora-icon.svg");
  expect(screen.getByText("Free during early access")).toBeInTheDocument();
  expect(screen.getByText("for the people you hire.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
});

it("keeps the plain card without the brand panel when brand is off", () => {
  renderWithTheme(
    <AuthCard title="Assessment" brand={false}>
      <p>form</p>
    </AuthCard>,
  );
  expect(screen.queryByText("for the people you hire.")).toBeNull();
});
