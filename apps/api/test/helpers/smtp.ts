import { createServer, type AddressInfo } from "node:net";

/**
 * A minimal SMTP server that rejects every recipient and quotes the address in the reply, like real servers do.
 * Returns its smtp:// URL and a `close()`.
 */
export async function rejectingSmtpServer(): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((socket) => {
    socket.write("220 localhost ESMTP test\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += String(chunk);
      let i: number;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO" || verb === "MAIL" || verb === "RSET") socket.write("250 OK\r\n");
        else if (verb === "RCPT") {
          const address = /<([^>]*)>/.exec(line)?.[1] ?? "";
          socket.write(`550 5.1.1 <${address}>: Recipient address rejected: User unknown\r\n`);
        } else if (verb === "QUIT") socket.end("221 Bye\r\n");
        else socket.write("502 Command not implemented\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `smtp://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
