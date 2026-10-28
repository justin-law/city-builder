import { unpackVehicles, VEHICLE_FLOATS, type FromServer, type ToServer, type VehicleMessage } from './protocol';

/**
 * Vehicles the server says are in view, kept in stable slots: a vehicle keeps
 * its slot (and so its colour and shape) for as long as it stays in view, and
 * a slot nobody is using is parked far underground. The server lists moving
 * vehicles every time and standing ones once (see packVehicles).
 */
export class Fleet {
  private slot = new Map<number, number>();
  /** Vehicles standing still: kept until the server lists them as moving again, or gone. */
  private standing = new Set<number>();
  private free: number[] = [];
  private seen = new Uint32Array(0);
  private stamp = 0;
  buf = new Float32Array(0);
  /** Slots in use, counting gaps. */
  n = 0;

  private put(data: Float32Array, o: number): number {
    const id = data[o];
    let s = this.slot.get(id);
    if (s === undefined) {
      s = this.free.pop() ?? this.n++;
      this.slot.set(id, s);
      if (this.buf.length < this.n * 4) { const b = new Float32Array(Math.max(256, this.n * 8)); b.set(this.buf); this.buf = b; const sn = new Uint32Array(b.length / 4); sn.set(this.seen); this.seen = sn; }
    }
    this.buf.set(data.subarray(o + 1, o + 5), s * 4);
    return s;
  }

  private drop(id: number, s: number): void {
    this.slot.delete(id);
    this.standing.delete(id);
    this.free.push(s);
    this.buf[s * 4 + 1] = -500;
  }

  /**
   * One message's worth: the vehicles moving now (all of them), and those that have just come to rest.
   * Records are id, x, h, z, heading; afterwards `buf` holds x, h, z, heading per slot.
   */
  apply(moving: Float32Array, standing: Float32Array = new Float32Array(0)): void {
    const stamp = ++this.stamp;
    for (let o = 0; o < moving.length; o += VEHICLE_FLOATS) { this.seen[this.put(moving, o)] = stamp; this.standing.delete(moving[o]); }
    for (let o = 0; o < standing.length; o += VEHICLE_FLOATS) { this.put(standing, o); this.standing.add(standing[o]); }
    // Moving vehicles that weren't listed have left the view: they give their slots back.
    for (const [id, s] of this.slot) if (this.seen[s] !== stamp && !this.standing.has(id)) this.drop(id, s);
  }

  /** Standing vehicles the server says are gone (driven out of view, or into a garage). */
  remove(ids: Uint32Array): void {
    for (const id of ids) { const s = this.slot.get(id); if (s !== undefined && this.standing.has(id)) this.drop(id, s); }
  }

  /** Forget every vehicle. */
  clear(): void {
    for (const [id, s] of [...this.slot]) this.drop(id, s);
  }
}

/** A random id this browser keeps, sent with every hello: a ban covers the device as well as the account. */
function deviceId(): string {
  try {
    let d = localStorage.getItem('oml-device');
    if (!d) { d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('oml-device', d); }
    return d;
  } catch { return ''; }
}

/** The connection to the game server. It reconnects by itself if the line drops. */
export class Connection {
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  connected = false;

  constructor(
    private readonly url: string, private readonly token: string,
    private readonly on: { message(m: FromServer): void; vehicles(m: VehicleMessage): void; status(connected: boolean): void },
  ) {
    this.open();
  }

  private open(): void {
    const ws = (this.ws = new WebSocket(this.url));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.connected = true;
      ws.send(JSON.stringify({ type: 'hello', token: this.token, device: deviceId() } satisfies ToServer));
      for (const m of this.queue.splice(0)) ws.send(m);
      this.on.status(true);
    };
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') this.on.message(JSON.parse(e.data) as FromServer);
      else this.on.vehicles(unpackVehicles(e.data as ArrayBuffer));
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
