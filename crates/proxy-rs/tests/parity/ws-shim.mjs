// The `ws` package as the Node proxy sees it in the parity run: the same exports, but outbound
// WebSockets to the Dhan live feed and the Kite ticker go to the local mocks (PARITY_WS_MAP), and
// any other outbound WebSocket goes nowhere. Server-side sockets (the proxy's own /ws) are untouched.
import WebSocket, { WebSocketServer, createWebSocketStream, Receiver, Sender } from "ws";

const MAP = JSON.parse(process.env.PARITY_WS_MAP || "[]");

class RedirectedWebSocket extends WebSocket {
  constructor(address, ...rest) {
    let url = String(address);
    const hit = MAP.find(([from]) => url.startsWith(from));
    url = hit ? hit[1] + url.slice(hit[0].length) : "ws://127.0.0.1:9/blocked";
    super(url, ...rest);
  }
}

export default RedirectedWebSocket;
export { RedirectedWebSocket as WebSocket, WebSocketServer, createWebSocketStream, Receiver, Sender };
