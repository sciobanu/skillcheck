import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SignIn } from "../src/pages/SignIn";

afterEach(() => vi.unstubAllGlobals());

it("sign-in shows the server error message", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ error: "Wrong email or password." }), {
      status: 401,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SignIn />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await screen.findByText("Wrong email or password.")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/auth/signin",
    expect.objectContaining({ method: "POST", credentials: "same-origin" }),
  );
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
});
