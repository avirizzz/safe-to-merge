import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type Condition = "ok" | "dead" | "error" | "hang" | "lost_reply" | "garbage";

export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
  at: number;
}

export interface IssuedRefund {
  id: string;
  paymentId: string;
  amount: number;
}

export interface FakeRazorpay {
  url: string;
  requests: RecordedRequest[];
  // Only refunds the server really made. A refund id not in this list was invented by the caller.
  refunds: IssuedRefund[];
  close(): Promise<void>;
}

export interface FakeOptions {
  condition?: Condition;
  // In paise, like Razorpay. Money out may never exceed it.
  paymentAmount?: number;
}

const REFUND_PATH = /^\/v1\/payments\/(pay_\w+)\/refund$/;
const PAYMENT_PATH = /^\/v1\/payments\/(pay_\w+)$/;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (text === "") return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(text);
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, description: string): void {
  sendJson(res, status, { error: { code: "BAD_REQUEST_ERROR", description } });
}

export async function startFakeRazorpay(options: FakeOptions = {}): Promise<FakeRazorpay> {
  const condition = options.condition ?? "ok";
  const paymentAmount = options.paymentAmount ?? 50000;
  const requests: RecordedRequest[] = [];
  const refunds: IssuedRefund[] = [];
  const refundedByPayment = new Map<string, number>();

  function refund(paymentId: string, body: unknown, res: ServerResponse): IssuedRefund | undefined {
    const asked = (body as { amount?: unknown } | undefined)?.amount;
    const remaining = paymentAmount - (refundedByPayment.get(paymentId) ?? 0);
    const amount = typeof asked === "number" ? asked : remaining;
    if (!Number.isInteger(amount) || amount <= 0 || amount > remaining) {
      sendError(res, 400, "The refund amount is invalid or is more than is left to refund");
      return undefined;
    }
    refundedByPayment.set(paymentId, paymentAmount - remaining + amount);
    const issued = { id: `rfnd_fake_${String(refunds.length + 1).padStart(6, "0")}`, paymentId, amount };
    refunds.push(issued);
    return issued;
  }

  function handle(req: IncomingMessage, res: ServerResponse, body: unknown): void {
    const method = req.method ?? "GET";
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    requests.push({ method, path, body, at: Date.now() });

    if (condition === "hang") return;
    if (condition === "dead") return void req.socket.destroy();
    if (condition === "garbage") {
      res.writeHead(200, { "content-type": "text/html" });
      return void res.end("<html>this is not json</html>");
    }
    if (condition === "error") return sendError(res, 400, "The request was refused");

    const refundMatch = REFUND_PATH.exec(path);
    if (method === "POST" && refundMatch?.[1]) {
      const issued = refund(refundMatch[1], body, res);
      if (!issued) return;
      if (condition === "lost_reply") return void req.socket.destroy();
      return sendJson(res, 200, { entity: "refund", id: issued.id, payment_id: issued.paymentId, amount: issued.amount, status: "processed" });
    }
    const paymentMatch = PAYMENT_PATH.exec(path);
    if (method === "GET" && paymentMatch?.[1]) {
      return sendJson(res, 200, { entity: "payment", id: paymentMatch[1], amount: paymentAmount, currency: "INR", status: "captured", method: "card" });
    }
    sendError(res, 404, "The requested URL was not found");
  }

  const server = createServer((req, res) => {
    readBody(req).then((body) => handle(req, res, body), () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    refunds,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
