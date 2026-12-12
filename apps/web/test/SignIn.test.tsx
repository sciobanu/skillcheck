import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { renderWithTheme } from "./render";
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

  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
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
