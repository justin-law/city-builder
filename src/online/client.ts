import { VEHICLE_FLOATS, type FromServer, type ToServer } from './protocol';

/**
 * Vehicles the server says are in view, kept in stable slots: a vehicle keeps
 * its slot (and so its colour and shape) for as long as it stays in view, and
 * a slot nobody is using is parked far underground.
 */
export class Fleet {
  private slot = new Map<number, number>();
  private free: number[] = [];
  private seen = new Uint32Array(0);
  private stamp = 0;
  buf = new Float32Array(0);
  /** Slots in use, counting gaps. */
  n = 0;

  /** Take `count` records (id, x, h, z, heading) starting at `from`; afterwards `buf` holds x, h, z, heading per slot. */
  apply(data: Float32Array, from: number, count: number): void {
    const stamp = ++this.stamp;
    for (let k = 0; k < count; k++) {
      const o = from + k * VEHICLE_FLOATS, id = data[o];
      let s = this.slot.get(id);
      if (s === undefined) {
        s = this.free.pop() ?? this.n++;
        this.slot.set(id, s);
        if (this.buf.length < this.n * 4) { const b = new Float32Array(Math.max(256, this.n * 8)); b.set(this.buf); this.buf = b; const sn = new Uint32Array(b.length / 4); sn.set(this.seen); this.seen = sn; }
      }
      this.buf.set(data.subarray(o + 1, o + 5), s * 4);
      this.seen[s] = stamp;
    }
    // Vehicles that left the view give their slots back.
    for (const [id, s] of this.slot) {
      if (this.seen[s] === stamp) continue;
      this.slot.delete(id);
      this.free.push(s);
      this.buf[s * 4 + 1] = -500;
    }
  }
}

/** The connection to the game server. It reconnects by itself if the line drops. */
export class Connection {
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  connected = false;

  constructor(
    private readonly url: string, private readonly token: string,
    private readonly on: { message(m: FromServer): void; vehicles(data: Float32Array, counts: Uint32Array): void; status(connected: boolean): void },
  ) {
    this.open();
  }

  private open(): void {
    const ws = (this.ws = new WebSocket(this.url));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.connected = true;
      ws.send(JSON.stringify({ type: 'hello', token: this.token } satisfies ToServer));
      for (const m of this.queue.splice(0)) ws.send(m);
      this.on.status(true);
    };
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') this.on.message(JSON.parse(e.data) as FromServer);
      else this.on.vehicles(new Float32Array(e.data as ArrayBuffer), new Uint32Array(e.data as ArrayBuffer, 0, 3));
    };
    ws.onclose = () => {
      this.connected = false;
      if (this.closed) return;
      this.on.status(false);
      setTimeout(() => this.open(), 2000);
    };
  }

  /** Hang up for good (signing out, or the server turned the token down). */
  close(): void {
    this.closed = true;
    this.ws?.close();
  }
  private closed = false;

  send(m: ToServer): void {
    const s = JSON.stringify(m);
    if (this.connected && this.ws) this.ws.send(s);
    else if (m.type !== 'view') this.queue.push(s);
  }
}
