import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

// 웹소켓의 서버 쪽 한 연결 (RFC 6455, 라이브러리 없이): CDP 관문(CdpGate)이 Playwright의 연결을 받는 데만 쓴다.
// 글자 틀(1) · 이어지는 틀(0) · 닫기(8) · 핑(9)만 다룬다. 압축 확장은 받지 않는다 (핸드셰이크에 답하지 않으면 쓰지 않는다).
// 클라이언트 틀은 가려져(mask) 오고, 서버 틀은 가리지 않는다.
export class WsPeer {
  private static readonly GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
  /** 메시지 하나의 한도 (CDP의 화면 그림도 넉넉히) */
  static readonly MAX_MESSAGE = 256 * 1024 * 1024;
  private buffer: Buffer = Buffer.alloc(0);
  private parts: Buffer[] = [];
  private closed = false;
  private onText: (text: string) => void = () => {};
  private onEnd: () => void = () => {};

  private constructor(private readonly socket: Duplex) {
    socket.on('data', (chunk: Buffer) => this.receive(chunk));
    socket.on('close', () => this.end());
    socket.on('error', () => this.end());
  }

  /** 업그레이드 요청에 답하고 연결을 돌려준다. 웹소켓 요청이 아니면 null (소켓은 닫는다) */
  static accept(req: IncomingMessage, socket: Duplex): WsPeer | null {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return null;
    }
    const accept = createHash('sha1')
      .update(key + WsPeer.GUID)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    return new WsPeer(socket);
  }

  /** 받은 글자 메시지마다 부른다 */
  messages(handler: (text: string) => void): void {
    this.onText = handler;
  }

  /** 끊기면 한 번 부른다 */
  ended(handler: () => void): void {
    this.onEnd = handler;
  }

  send(text: string): void {
    if (this.closed) return;
    this.socket.write(WsPeer.frame(0x1, Buffer.from(text)));
  }

  close(): void {
    if (this.closed) return;
    this.socket.write(WsPeer.frame(0x8, Buffer.alloc(0)));
    this.socket.end();
    this.end();
  }

  private end(): void {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
    this.onEnd();
  }

  private receive(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const frame = WsPeer.parse(this.buffer);
      if (frame === null) return;
      if (frame === 'too-large') {
        this.close();
        return;
      }
      this.buffer = this.buffer.subarray(frame.size);
      if (frame.opcode === 0x8) {
        this.close();
        return;
      }
      if (frame.opcode === 0x9) {
        this.socket.write(WsPeer.frame(0xa, frame.payload));
        continue;
      }
      if (frame.opcode !== 0x0 && frame.opcode !== 0x1) continue;
      this.parts.push(frame.payload);
      if (!frame.fin) continue;
      const text = Buffer.concat(this.parts).toString('utf8');
      this.parts = [];
      this.onText(text);
    }
  }

  /** 버퍼 앞의 틀 하나. 아직 다 오지 않았으면 null */
  private static parse(
    data: Buffer,
  ): { fin: boolean; opcode: number; payload: Buffer; size: number } | 'too-large' | null {
    if (data.length < 2) return null;
    const fin = (data[0] as number) >= 0x80;
    const opcode = (data[0] as number) & 0x0f;
    const masked = (data[1] as number) >= 0x80;
    let length = (data[1] as number) & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (data.length < 4) return null;
      length = data.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (data.length < 10) return null;
      const big = data.readBigUInt64BE(2);
      if (big > BigInt(WsPeer.MAX_MESSAGE)) return 'too-large';
      length = Number(big);
      offset = 10;
    }
    if (length > WsPeer.MAX_MESSAGE) return 'too-large';
    const maskAt = offset;
    if (masked) offset += 4;
    if (data.length < offset + length) return null;
    const payload = Buffer.from(data.subarray(offset, offset + length));
    if (masked)
      for (let i = 0; i < length; i++)
        payload[i] = (payload[i] as number) ^ (data[maskAt + (i % 4)] as number);
    return { fin, opcode, payload, size: offset + length };
  }

  private static frame(opcode: number, payload: Buffer): Buffer {
    const length = payload.length;
    const head =
      length < 126 ? Buffer.alloc(2) : length < 65_536 ? Buffer.alloc(4) : Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    if (length < 126) head[1] = length;
    else if (length < 65_536) {
      head[1] = 126;
      head.writeUInt16BE(length, 2);
    } else {
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(length), 2);
    }
    return Buffer.concat([head, payload]);
  }
}
