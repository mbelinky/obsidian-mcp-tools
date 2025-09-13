import process from "node:process";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

// Simple, dependency-free, dual-mode (LSP Content-Length or NDJSON) stdio transport
// compatible with @modelcontextprotocol/sdk's Server.connect().

type MessageHandler = (msg: JSONRPCMessage) => void;
type ErrorHandler = (err: unknown) => void;
type CloseHandler = () => void;

class MixedReadBuffer {
  private _buf: Buffer | undefined;
  private _mode: "unknown" | "lsp" | "ndjson" = "unknown";

  append(chunk: Buffer) {
    this._buf = this._buf ? Buffer.concat([this._buf, chunk]) : chunk;
  }

  /** Try to read a single JSON-RPC message; returns null if incomplete */
  readMessage(): JSONRPCMessage | null {
    if (!this._buf || this._buf.length === 0) return null;

    if (this._mode === "unknown") {
      // Trim leading whitespace
      const s = this._buf.toString("utf8", 0, Math.min(this._buf.length, 64));
      if (/^\s*content-length\s*:/i.test(s)) this._mode = "lsp";
      else this._mode = "ndjson";
    }

    if (this._mode === "ndjson") {
      const nl = this._buf.indexOf("\n");
      if (nl === -1) return null;
      const line = this._buf.toString("utf8", 0, nl).trim();
      this._buf = this._buf.subarray(nl + 1);
      if (!line) return null;
      return JSON.parse(line);
    }

    // LSP Content-Length framing
    const headerEnd = this.findHeaderEnd(this._buf);
    if (headerEnd === -1) return null;
    const header = this._buf.toString("utf8", 0, headerEnd);
    const m = header.match(/content-length\s*:\s*(\d+)/i);
    if (!m) {
      // Drop garbage header and continue
      this._buf = this._buf.subarray(headerEnd + 4);
      return null;
    }
    const len = parseInt(m[1], 10);
    const bodyStart = headerEnd + (this._buf.indexOf("\r\n\r\n") === headerEnd ? 4 : 2);
    if (this._buf.length < bodyStart + len) return null;
    const body = this._buf.toString("utf8", bodyStart, bodyStart + len);
    this._buf = this._buf.subarray(bodyStart + len);
    return JSON.parse(body);
  }

  private findHeaderEnd(buf: Buffer): number {
    let i = buf.indexOf("\r\n\r\n");
    if (i !== -1) return i;
    i = buf.indexOf("\n\n");
    return i;
  }

  clear() { this._buf = undefined; this._mode = "unknown"; }

  get mode() { return this._mode; }
}

export class MixedStdioServerTransport {
  onmessage?: MessageHandler;
  onerror?: ErrorHandler;
  onclose?: CloseHandler;

  private _stdin: NodeJS.ReadStream;
  private _stdout: NodeJS.WriteStream;
  private _read = new MixedReadBuffer();
  private _started = false;

  constructor(stdin: NodeJS.ReadStream = process.stdin, stdout: NodeJS.WriteStream = process.stdout) {
    this._stdin = stdin;
    this._stdout = stdout;
    this._ondata = this._ondata.bind(this);
    this._onerror = this._onerror.bind(this);
  }

  async start(): Promise<void> {
    if (this._started) throw new Error("MixedStdioServerTransport already started");
    this._started = true;
    this._stdin.on("data", this._ondata);
    this._stdin.on("error", this._onerror);
  }

  async close(): Promise<void> {
    this._stdin.off("data", this._ondata);
    this._stdin.off("error", this._onerror);
    this._read.clear();
    this.onclose?.();
  }

  async send(message: JSONRPCMessage): Promise<void> {
    const payload = JSON.stringify(message);
    if (this._read.mode === "lsp") {
      const frame = `Content-Length: ${Buffer.byteLength(payload, 'utf8')}\r\n\r\n${payload}`;
      if (!this._stdout.write(frame)) await new Promise(res => this._stdout.once("drain", res));
    } else {
      const line = payload + "\n";
      if (!this._stdout.write(line)) await new Promise(res => this._stdout.once("drain", res));
    }
  }

  private _ondata(chunk: Buffer) {
    try {
      this._read.append(chunk);
      while (true) {
        const msg = this._read.readMessage();
        if (msg === null) break;
        this.onmessage?.(msg);
      }
    } catch (e) {
      this.onerror?.(e);
    }
  }

  private _onerror(err: unknown) {
    this.onerror?.(err);
  }
}

