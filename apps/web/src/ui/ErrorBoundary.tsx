import { Button, Center, Paper, Title } from "@mantine/core";
import { Component, type ReactNode } from "react";

const RELOADED = "vettora.chunkReload";

/** A lazy page's chunk failed to load: gone after a deploy, or the connection dropped. */
const isChunkError = (error: unknown) =>
  error instanceof Error && /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(error.message);

const reloadPage = () => window.location.reload();

/**
 * Catches a page that fails to render, instead of leaving a blank page. A page chunk that fails to load reloads the
 * page once per session (a reload fetches the new deploy's chunks); otherwise, or if that did not help, a card offers
 * Reload.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; reload?: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    if (!isChunkError(error)) return;
    // Without storage there is no guard against a reload loop: show the card.
    try {
      if (sessionStorage.getItem(RELOADED)) return;
      sessionStorage.setItem(RELOADED, "1");
    } catch {
      return;
    }
    (this.props.reload ?? reloadPage)();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    // StateCard's look, without its icons: this sits in the entry chunk.
    return (
      <Center component="main" mih="100vh" p="md">
        <Paper p="xl" w={440} maw="100%">
          <Title order={1} fz={28} mb="md">
            Something went wrong
          </Title>
          <Button onClick={this.props.reload ?? reloadPage}>Reload</Button>
        </Paper>
      </Center>
    );
  }
}
