import { unpackVehicles, VEHICLE_FLOATS, type FromServer, type ToServer, type VehicleMessage } from './protocol';
import { unpackLot } from '../world/savePack';

/**
 * Vehicles the server says are in view, kept in stable slots: a vehicle keeps
 * its slot (and so its colour and shape) for as long as it stays in view, and
 * a slot nobody is using is parked far underground. The server lists moving
 * vehicles every time, or every second time further out (see vehicleStream.ts),
 * and standing ones once (see packVehicles).
 */
export class Fleet {
  private slot = new Map<number, number>();
  /** Vehicles standing still: kept until the server lists them as moving again, or gone. */
  private standing = new Set<number>();
  private free: number[] = [];
  private seen = new Uint32Array(0);
  private stamp = 0;
  buf = new Float32Array(0);
  /** Where each slot's vehicle goes next, for one listed every second message; and is there one? */
  private next = new Float32Array(0);
  private held = new Uint8Array(0);
  /** Slots in use, counting gaps. */
  n = 0;

  private slotOf(id: number): number {
    let s = this.slot.get(id);
    if (s === undefined) {
      s = this.free.pop() ?? this.n++;
      this.slot.set(id, s);
      this.held[s] = 0;
      if (this.buf.length < this.n * 4) {
        const b = new Float32Array(Math.max(256, this.n * 8)); b.set(this.buf); this.buf = b;
        const sn = new Uint32Array(b.length / 4); sn.set(this.seen); this.seen = sn;
        const nx = new Float32Array(b.length); nx.set(this.next); this.next = nx;
        const hd = new Uint8Array(b.length / 4); hd.set(this.held); this.held = hd;
      }
    }
    return s;
  }

  private put(data: Float32Array, o: number): number {
    const s = this.slotOf(data[o]);
    this.buf.set(data.subarray(o + 1, o + 5), s * 4);
    this.held[s] = 0;
    return s;
  }

  /**
   * A vehicle listed every second message. The mesh moves a vehicle from where it was to where it is in one message's time,
   * so one that just got a new position half the time would go, stop, go: this message it goes halfway there, and next
   * message the rest. (Heading the short way round; a vehicle that has jumped goes straight there, as in CarMesh.)
   */
  private putFar(data: Float32Array, o: number): number {
    const known = this.slot.has(data[o]), s = this.slotOf(data[o]), B = this.buf, N = this.next, i = s * 4;
    const x = data[o + 1], h = data[o + 2], z = data[o + 3], a = data[o + 4];
    if (known && this.held[s]) { // (one still to come out from last time: that first)
      B.set(N.subarray(i, i + 4), i);
    } else if (known && Math.hypot(x - B[i], z - B[i + 2]) <= 25) {
      const d = ((a - B[i + 3] + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      B[i] = (B[i] + x) / 2; B[i + 1] = (B[i + 1] + h) / 2; B[i + 2] = (B[i + 2] + z) / 2; B[i + 3] += d / 2;
    } else {
      this.put(data, o);
      return s;
    }
    N[i] = x; N[i + 1] = h; N[i + 2] = z; N[i + 3] = a;
    this.held[s] = 2;
    return s;
  }

  private drop(id: number, s: number): void {
    this.slot.delete(id);
    this.standing.delete(id);
    this.free.push(s);
    this.held[s] = 0;
    this.buf[s * 4 + 1] = -500;
  }

  /**
   * One message's worth: the vehicles moving now (all of them near the middle of the view, some of those further out),
   * and those that have just come to rest. Records are id, x, h, z, heading; afterwards `buf` holds x, h, z, heading per slot.
   */
  apply(moving: Float32Array, standing: Float32Array = new Float32Array(0), far: Float32Array = new Float32Array(0)): void {
    const stamp = ++this.stamp;
    // (put first: it may make `seen` a new, longer array)
    for (let o = 0; o < moving.length; o += VEHICLE_FLOATS) { const s = this.put(moving, o); this.seen[s] = stamp; this.standing.delete(moving[o]); }
    for (let o = 0; o < far.length; o += VEHICLE_FLOATS) { const s = this.putFar(far, o); this.seen[s] = stamp + 1; this.standing.delete(far[o]); } // (it may miss the next one)
    for (let o = 0; o < standing.length; o += VEHICLE_FLOATS) { this.put(standing, o); this.standing.add(standing[o]); }
    for (const [id, s] of this.slot) {
      // Moving vehicles that weren't listed have left the view: they give their slots back.
      if (this.seen[s] < stamp && !this.standing.has(id)) { this.drop(id, s); continue; }
      // The rest of the way, for one listed last time.
      if (this.held[s] === 1) { this.buf.set(this.next.subarray(s * 4, s * 4 + 4), s * 4); this.held[s] = 0; }
      else if (this.held[s] === 2) this.held[s] = 1;
    }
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

/** A world's buildings come packed (savePack.ts): unpacked here, so nothing past this sees a difference. */
export function unpacked(m: FromServer): FromServer {
  if (m.type !== 'world' || !m.lots) return m;
  const colours = m.palette ?? [];
  const { lots, palette: _palette, ...rest } = m;
  return { ...rest, add: lots.map((l) => unpackLot(l, colours)) };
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
      ws.send(JSON.stringify({ type: 'hello', token: this.token, device: deviceId(), packed: true } satisfies ToServer));
      for (const m of this.queue.splice(0)) ws.send(m);
      this.on.status(true);
    };
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') this.on.message(unpacked(JSON.parse(e.data) as FromServer));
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
