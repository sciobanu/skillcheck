import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ResetConfirm } from "../src/pages/ResetConfirm";
import { ResetRequest } from "../src/pages/ResetRequest";
import { renderWithTheme } from "./render";

afterEach(() => vi.unstubAllGlobals());

function open(path: string, page: ReactElement) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

it("asks for the email and then says a link is on its way", async () => {
  const fetchMock = open("/reset", <ResetRequest />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "ada@example.test");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(await screen.findByRole("status")).toHaveTextContent("If that address has an account, a reset link is on its way.");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/signin");
});

it("asks for a new password twice and says when they differ", async () => {
  open("/reset/confirm?token=abc", <ResetConfirm />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("New password"), "correct horse battery");
  await user.type(screen.getByLabelText("Repeat new password"), "correct horse");
  expect(await screen.findByRole("alert")).toHaveTextContent("The passwords don't match.");
  expect(screen.getByLabelText("Repeat new password")).toBeInvalid();
  await user.clear(screen.getByLabelText("Repeat new password"));
  await user.type(screen.getByLabelText("Repeat new password"), "correct horse battery");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Set password" })).toBeEnabled();
});

it("an incomplete reset link offers a new request", () => {
  open("/reset/confirm", <ResetConfirm />);
  expect(screen.getByRole("alert")).toHaveTextContent("This reset link is incomplete.");
  expect(screen.getByRole("link", { name: "Request a new one" })).toHaveAttribute("href", "/reset");
});
