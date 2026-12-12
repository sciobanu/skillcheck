import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SignUp } from "../src/pages/SignUp";

afterEach(() => vi.unstubAllGlobals());

it("sign-up waits until both passwords match", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SignUp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Company name"), "Acme");
  await user.type(screen.getByLabelText("Your name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.type(screen.getByLabelText("Repeat password"), "correct horse batery");
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(screen.getByText("The passwords don't match.")).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("sign-up needs the agreement box", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ userId: "u1", workspaceId: "w1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SignUp />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Company name"), "Acme");
  await user.type(screen.getByLabelText("Your name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.test");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.type(screen.getByLabelText("Repeat password"), "correct horse battery");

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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function openInvite(preview: Response) {
  const fetchMock = vi.fn(async (url: string) =>
    url.startsWith("/api/company-invite/preview") ? preview.clone() : json({ userId: "u1", workspaceId: "w1" }, 201),
  );
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/signup?invite=tok_123"]}>
        <SignUp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

it("an invitation link fills in the company and email and is sent with the sign-up", async () => {
  const fetchMock = openInvite(json({ email: "jordan@brightwave.example", contactName: "Jordan", companyName: "Brightwave Retail" }));
  expect(await screen.findByRole("heading", { name: "Set up Brightwave Retail" })).toBeVisible();
  // The address is bold inside the sentence, so the note is read by its role and full text.
  expect(screen.getByRole("status")).toHaveTextContent("Sign up with jordan@brightwave.example and your email is confirmed right away.");
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.getByLabelText("Company name")).toHaveValue("Brightwave Retail");
  expect(screen.getByLabelText("Email")).toHaveValue("jordan@brightwave.example");
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/company-invite/preview?token=tok_123");

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Your name"), "Jordan Reyes");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.type(screen.getByLabelText("Repeat password"), "correct horse battery");
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({
    companyName: "Brightwave Retail",
    name: "Jordan Reyes",
    email: "jordan@brightwave.example",
    password: "correct horse battery",
    acceptDpa: true,
    invite: "tok_123",
  });
});

it("a stale invitation link says so and still allows a plain sign-up", async () => {
  openInvite(json({ error: "This invitation has expired or was already used." }, 400));
  expect(await screen.findByText("This invitation has expired or was already used. You can still create an account.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Create your account" })).toBeVisible();
  expect(screen.getByLabelText("Email")).toHaveValue("");
});

it("a referral link names the inviting company and sends its code", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    url === "/api/referrals/code/abc123def0" ? json({ companyName: "Northwind Hiring" }) : json({ userId: "u1", workspaceId: "w1" }, 201),
  );
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/signup?ref=abc123def0"]}>
        <SignUp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/when your first candidate submits a test, you both get 10 extra candidates/)).toHaveTextContent(
    "Invited by Northwind Hiring",
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Company name"), "Linden Dental");
  await user.type(screen.getByLabelText("Your name"), "Lin");
  await user.type(screen.getByLabelText("Email"), "lin@linden.example");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.type(screen.getByLabelText("Repeat password"), "correct horse battery");
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toMatchObject({ companyName: "Linden Dental", ref: "abc123def0" });
});
