import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Verify } from "../src/pages/Verify";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(status: number, body: object) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/verify?token=abc"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Verify />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("confirms the address for the signed-in account", async () => {
  open(200, { ok: true });
  expect(await screen.findByText("Your email is verified.")).toBeVisible();
});

it("signed out, asks to sign in and comes back to the same link", async () => {
  open(401, { error: "Sign in to confirm your email address." });
  expect(await screen.findByText("Sign in to the account you created to confirm your email address.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", `/signin?next=${encodeURIComponent("/verify?token=abc")}`);
});

it("shows the reason for any other refusal", async () => {
  open(403, { error: "This link is for another account. Sign out, then sign in with the account it was sent to." });
  expect(await screen.findByRole("alert")).toHaveTextContent("This link is for another account.");
});
