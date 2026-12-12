import { Anchor, Flex } from "@mantine/core";

/** The small "Powered by Vettora" footer of the candidate pages; `onGradient` is the white version for the brand gradient. */
export function PoweredBy({ onGradient }: { onGradient?: boolean }) {
  return (
    <Flex
      component="footer"
      data-testid="powered-by"
      justify="center"
      align="center"
      gap={8}
      py={onGradient ? 16 : 32}
      px={16}
      fz={13}
      c={onGradient ? "rgb(255 255 255 / .9)" : "dimmed"}
    >
      Powered by
      <Anchor
        href="https://vettora.app"
        target="_blank"
        rel="noopener noreferrer"
        display="inline-flex"
        mih={44}
        fz={13}
        fw={700}
        underline="never"
        c={onGradient ? "white" : "var(--mantine-color-text)"}
        style={{ alignItems: "center", gap: 8 }}
      >
        <img src="/brand/vettora-icon.svg" alt="" width="18" height="18" />
        Vettora
      </Anchor>
    </Flex>
  );
}
