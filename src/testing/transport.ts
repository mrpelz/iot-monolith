import { makeLogger } from '../lib/logging.js';
import { Transport } from '../lib/transport/main.js';

/**
 * Transport without a network: keeps what a device sends and lets a test
 * answer in its place.
 */
export class TestTransport extends Transport {
  readonly sent: Buffer[] = [];

  constructor() {
    super(makeLogger([]));

    this._isConnected.set(true);
  }

  clear(): void {
    this.sent.length = 0;
  }

  /** passes on what a device sent */
  receive(...bytes: number[]): void {
    this._ingestIntoDeviceInstances(null, Buffer.from(bytes));
  }

  writeToNetwork(_: unknown, payload: Buffer): void {
    this.sent.push(payload);
  }
}
