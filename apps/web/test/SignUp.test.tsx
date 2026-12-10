import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SignUp } from "../src/pages/SignUp";

afterEach(() => vi.unstubAllGlobals());

it("sign-up needs the agreement box", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ userId: "u1", workspaceId: "w1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SignUp />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Company name"), "Acme");
  await user.type(screen.getByLabelText("Your name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.test");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");

  const box = screen.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." });
  expect(box).toBeRequired();
  expect(box).not.toBeChecked();
  const agreement = screen.getByRole("link", { name: "data-processing agreement" });
  expect(agreement).toHaveAttribute("href", "/legal/dpa");
  expect(agreement).toHaveAttribute("target", "_blank");

  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(fetchMock).not.toHaveBeenCalled();

  await user.click(box);
  await user.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/auth/signup");
  expect(JSON.parse(String(init.body))).toEqual({
    companyName: "Acme",
    name: "Ada",
    email: "ada@example.test",
    password: "correct horse battery",
    acceptDpa: true,
  });
});
