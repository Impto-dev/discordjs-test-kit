import type { Server } from "node:http";
import { createServer } from "node:https";
import type { Socket } from "node:net";
import { trustedCertificate } from "./certificate.js";

/** The first byte of a TLS handshake record (RFC 8446, section 5.1); no HTTP request starts with it. */
const TLS_HANDSHAKE = 0x16;

/**
 * Makes `server` answer https as well as http on its port, for connections opened from now on: the
 * same port, so an `https://` url can be handed out before anything has listened. Returns what closes
 * the connections `server` doesn't know of; closing `server` stops new ones.
 */
export function answerHttps(server: Server): () => void {
  const https = createServer(trustedCertificate(), (req, res) =>
    server.emit("request", req, res),
  );
  const open = new Set<Socket>();
  const plain = server.listeners("connection");
  server.removeAllListeners("connection");
  server.on("connection", (socket: Socket) => {
    // A client that hangs up before it says anything.
    const ignore = () => {};
    socket.on("error", ignore);
    // Until it says which it speaks, no server knows of it: `server.close()` would wait for it.
    const forget = () => open.delete(socket);
    open.add(socket);
    socket.on("close", forget);
    socket.once("data", (first: Buffer) => {
      socket.off("error", ignore);
      socket.pause();
      socket.unshift(first);
      if (first[0] === TLS_HANDSHAKE) https.emit("connection", socket);
      else {
        forget();
        for (const listener of plain) listener.call(server, socket);
        socket.resume();
      }
    });
  });
  return () => {
    for (const socket of open) socket.destroy();
  };
}
