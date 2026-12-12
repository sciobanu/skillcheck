import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PlatformUnlock } from "../src/pages/platform/PlatformUnlock";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(state: "setup" | "code", verify: () => Response = () => json({ ok: true })) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/platform/mfa/setup") return json({ secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", uri: "otpauth://totp/Vettora:ops?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" });
      if (url === "/api/platform/mfa/verify") return verify();
      return json({});
    }),
  );
  const qc = new QueryClient();
  const invalidate = vi.spyOn(qc, "invalidateQueries");
  renderWithTheme(
    <QueryClientProvider client={qc}>
      <PlatformUnlock state={state} />
    </QueryClientProvider>,
  );
  return { calls, invalidate };
}

it("setup shows the key to add, then takes the first code", async () => {
  const { calls, invalidate } = setup("setup");
  expect(screen.getByText(/The platform needs a code from an authenticator app/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Set up authenticator" }));
  expect(await screen.findByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open in authenticator app" })).toHaveAttribute("href", expect.stringMatching(/^otpauth:\/\/totp\//));
  await userEvent.type(screen.getByLabelText("Code"), "123 456");
  await userEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["me"] }));
  expect(calls.at(-1)).toEqual({ url: "/api/platform/mfa/verify", body: { code: "123 456" } });
});

it("asks for a code and shows why one was refused", async () => {
  setup("code", () => json({ error: "That code didn't match. Enter the newest code from your authenticator app." }, 400));
  expect(screen.queryByRole("button", { name: "Set up authenticator" })).toBeNull();
  await userEvent.type(screen.getByLabelText("Code"), "000000");
  await userEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't match.");
});
