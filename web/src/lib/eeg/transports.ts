/**
 * Web-first EEG transports for Atlas:
 *   1. JS Mock (zero hardware, zero server)
 *   2. Web Bluetooth (IronBCI-8, IronBCI-16, Octopus-16)
 *   3. Web Serial (IronBCI-32)
 *   4. PiEEG-server WebSocket (optional secondary bridge)
 */

import { createMockEegSource, type MockEegSource, type MockPreset } from '../core/eeg/mock.ts';
import type { Vec3 } from '../types/index.ts';

export type TransportKind = 'mock' | 'ble' | 'serial' | 'websocket';
export type BleDeviceKind = 'ironbci-8' | 'ironbci-16' | 'octopus-16';

export interface TransportCallbacks {
  onSample: (channels: number[], t: number) => void;
  onConnected: (info: { numChannels: number; sampleRate: number; deviceName: string; prefiltered: boolean }) => void;
  onDisconnected: (reason?: string) => void;
  onError: (message: string) => void;
}

export interface ActiveTransport {
  readonly kind: TransportKind;
  disconnect(): Promise<void>;
  setMockPreset?(preset: MockPreset): void;
  setMockSites?(siteKeys: readonly string[], siteDirs: readonly Vec3[]): void;
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

// ---------------------------------------------------------------------------
// 1. JS Mock transport
// ---------------------------------------------------------------------------

export function connectMockTransport(
  options: {
    numChannels: number;
    preset: MockPreset;
    siteKeys?: readonly string[];
    siteDirs?: readonly Vec3[];
  },
  callbacks: TransportCallbacks,
): ActiveTransport {
  const source: MockEegSource = createMockEegSource({
    numChannels: options.numChannels,
    sampleRate: 250,
    preset: options.preset,
    siteKeys: options.siteKeys,
    siteDirs: options.siteDirs,
  });

  callbacks.onConnected({
    numChannels: source.channels,
    sampleRate: source.sampleRate,
    deviceName: `Simulated EEG (${source.channels} ch)`,
    prefiltered: false,
  });
  source.start(callbacks.onSample);

  return {
    kind: 'mock',
    setMockPreset(preset: MockPreset) {
      source.setPreset(preset);
    },
    setMockSites(siteKeys: readonly string[], siteDirs: readonly Vec3[]) {
      source.setSites(siteKeys, siteDirs);
    },
    async disconnect() {
      source.stop();
      callbacks.onDisconnected();
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Web Bluetooth transport (IronBCI-8 / IronBCI-16 / Octopus-16)
// ---------------------------------------------------------------------------

// IronBCI-8 / IronBCI-16 (ADS1299, EAREEG firmware family)
const IRONBCI_SERVICE_UUID = '0000fe40-cc7a-482a-984a-7f2ed5b3e58f';
const IRONBCI_NOTIFY_UUID = '0000fe42-8e22-4541-9d4c-21edae82ed19';
const ADS1299_VREF = 4.5;
const ADS1299_FULL_SCALE = 16_777_215; // 2^24 - 1
const ADS1299_SIGN_BIT = 0x800000;

// Octopus-16 (dual ADS131M08, ESP32-S3 firmware, 51-byte 0xA0..0xC0 packets)
const OCTOPUS_SERVICE_UUID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const OCTOPUS_NOTIFY_UUID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const OCTOPUS_PACKET_SIZE = 51;
const OCTOPUS_START_MARKER = 0xa0;
const OCTOPUS_END_MARKER = 0xc0;
const OCTOPUS_DATA_OFFSET = 2;
const ADS131M08_UV_SCALE = (1.2 / 4.0 / 8_388_607.0) * 1_000_000;

export function parseIronBciSamples(bytes: Uint8Array, numChannels: number): number[][] {
  const bytesPerSample = numChannels * 3;
  if (bytes.length < bytesPerSample) return [];
  const sampleCount = Math.floor(bytes.length / bytesPerSample);
  const samples: number[][] = [];
  for (let s = 0; s < sampleCount; s++) {
    const base = s * bytesPerSample;
    const channels = new Array<number>(numChannels);
    for (let ch = 0; ch < numChannels; ch++) {
      const off = base + ch * 3;
      let raw = (bytes[off]! << 16) | (bytes[off + 1]! << 8) | bytes[off + 2]!;
      if (raw >= ADS1299_SIGN_BIT) raw -= ADS1299_FULL_SCALE + 1;
      const uv = 1_000_000 * ADS1299_VREF * (raw / ADS1299_FULL_SCALE);
      channels[ch] = Math.round(uv * 100) / 100;
    }
    samples.push(channels);
  }
  return samples;
}

export function parseOctopusSamples(bytes: Uint8Array): number[][] {
  if (bytes.length < OCTOPUS_PACKET_SIZE) return [];
  const samples: number[][] = [];
  for (let base = 0; base + OCTOPUS_PACKET_SIZE <= bytes.length; base += OCTOPUS_PACKET_SIZE) {
    if (bytes[base] !== OCTOPUS_START_MARKER || bytes[base + OCTOPUS_PACKET_SIZE - 1] !== OCTOPUS_END_MARKER) {
      break;
    }
    const channels = new Array<number>(16);
    for (let ch = 0; ch < 16; ch++) {
      const off = base + OCTOPUS_DATA_OFFSET + ch * 3;
      let raw = (bytes[off]! << 16) | (bytes[off + 1]! << 8) | bytes[off + 2]!;
      if (raw >= ADS1299_SIGN_BIT) raw -= ADS1299_FULL_SCALE + 1;
      channels[ch] = Math.round(raw * ADS131M08_UV_SCALE * 100) / 100;
    }
    samples.push(channels);
  }
  return samples;
}

interface MinimalBleCharacteristic {
  readonly uuid?: string;
  value: DataView | null;
  startNotifications(): Promise<MinimalBleCharacteristic>;
  stopNotifications(): Promise<MinimalBleCharacteristic>;
  addEventListener(type: 'characteristicvaluechanged', listener: (ev: Event) => void): void;
  removeEventListener(type: 'characteristicvaluechanged', listener: (ev: Event) => void): void;
}
interface MinimalBleService {
  getCharacteristic(uuid: string): Promise<MinimalBleCharacteristic>;
  getCharacteristics?(): Promise<MinimalBleCharacteristic[]>;
}
interface MinimalBleServer {
  connected: boolean;
  connect(): Promise<MinimalBleServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<MinimalBleService>;
  getPrimaryServices?(): Promise<MinimalBleService[]>;
}
interface MinimalBleDevice {
  readonly name?: string;
  readonly gatt?: MinimalBleServer;
  addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
  removeEventListener(type: 'gattserverdisconnected', listener: () => void): void;
}

export async function connectBleTransport(
  deviceKind: BleDeviceKind,
  callbacks: TransportCallbacks,
): Promise<ActiveTransport> {
  if (!isWebBluetoothSupported()) {
    throw new Error('Web Bluetooth is not supported in this browser. Use Chrome or Edge over HTTPS.');
  }

  const bt = (navigator as unknown as {
    bluetooth: {
      requestDevice(opts: {
        filters?: { namePrefix?: string; services?: string[] }[];
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }): Promise<MinimalBleDevice>;
    };
  }).bluetooth;

  const isOctopus = deviceKind === 'octopus-16';
  const serviceUuid = isOctopus ? OCTOPUS_SERVICE_UUID : IRONBCI_SERVICE_UUID;
  const notifyUuid = isOctopus ? OCTOPUS_NOTIFY_UUID : IRONBCI_NOTIFY_UUID;
  const numChannels = deviceKind === 'ironbci-8' ? 8 : 16;

  const device = await bt.requestDevice(
    isOctopus
      ? {
          filters: [
            { services: [OCTOPUS_SERVICE_UUID] },
            { namePrefix: 'PiEEG' },
            { namePrefix: 'bioron' },
            { namePrefix: 'Octopos' },
            { namePrefix: 'Octopus' },
          ],
          optionalServices: [OCTOPUS_SERVICE_UUID],
        }
      : {
          filters: [
            { services: [IRONBCI_SERVICE_UUID] },
            { namePrefix: 'EAREEG' },
            { namePrefix: 'IronBCI' },
            { namePrefix: 'IRONBCI' },
            { namePrefix: 'PiEEG' },
            { namePrefix: 'PIEEG' },
          ],
          optionalServices: [IRONBCI_SERVICE_UUID],
        },
  );

  if (!device.gatt) {
    throw new Error('Selected Bluetooth device does not expose a GATT server.');
  }

  const server = await device.gatt.connect();
  let characteristic: MinimalBleCharacteristic | null = null;
  try {
    const service = await server.getPrimaryService(serviceUuid);
    characteristic = await service.getCharacteristic(notifyUuid);
  } catch {
    if (server.getPrimaryServices) {
      const services = await server.getPrimaryServices();
      for (const service of services) {
        if (!service.getCharacteristics) continue;
        const chars = await service.getCharacteristics();
        characteristic = chars.find((c) => c.uuid === notifyUuid) ?? null;
        if (characteristic) break;
      }
    }
  }
  if (!characteristic) {
    throw new Error(`Notify characteristic ${notifyUuid} not found on device.`);
  }

  let closed = false;

  const onValueChanged = () => {
    const view = characteristic!.value;
    if (!view) return;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    const samples = isOctopus ? parseOctopusSamples(bytes) : parseIronBciSamples(bytes, numChannels);
    if (!samples.length) return;
    const now = Date.now() / 1000;
    for (const sample of samples) {
      callbacks.onSample(sample, now);
    }
  };

  const onDisconnected = () => {
    if (closed) return;
    closed = true;
    characteristic!.removeEventListener('characteristicvaluechanged', onValueChanged);
    device.removeEventListener('gattserverdisconnected', onDisconnected);
    callbacks.onDisconnected('Bluetooth device disconnected');
  };

  characteristic.addEventListener('characteristicvaluechanged', onValueChanged);
  device.addEventListener('gattserverdisconnected', onDisconnected);
  await characteristic.startNotifications();

  callbacks.onConnected({
    numChannels,
    sampleRate: 250,
    deviceName: device.name || (isOctopus ? 'Octopus-16' : deviceKind),
    prefiltered: false,
  });

  return {
    kind: 'ble',
    async disconnect() {
      if (closed) return;
      closed = true;
      characteristic!.removeEventListener('characteristicvaluechanged', onValueChanged);
      device.removeEventListener('gattserverdisconnected', onDisconnected);
      try {
        await characteristic!.stopNotifications();
      } catch {
        // Ignore stop errors if already disconnected.
      }
      if (device.gatt?.connected) device.gatt.disconnect();
      callbacks.onDisconnected();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Web Serial transport (IronBCI-32 @ 921600 baud, auto-detected trailer)
// ---------------------------------------------------------------------------

const SERIAL_START_BYTE = 0xa0;
const SERIAL_END_BYTE = 0xc0;
const SERIAL_CHANNELS = 32;
const SERIAL_DATA_BYTES = SERIAL_CHANNELS * 3;
const SERIAL_MIN_FRAME_BYTES = 1 + 1 + SERIAL_DATA_BYTES + 1; // 99
const SERIAL_MAX_FRAME_BYTES = SERIAL_MIN_FRAME_BYTES + 32;
const AD7771_VREF = 2.5;
const AD7771_GAIN = 8.0;
const AD7771_FULL_SCALE = 8_388_607;
const AD7771_SCALE_UV = (AD7771_VREF / AD7771_FULL_SCALE / AD7771_GAIN) * 1_000_000;

export function detectSerialFrameSize(buf: readonly number[]): number | null {
  const starts: number[] = [];
  for (let i = 1; i < buf.length; i++) {
    if (buf[i] === SERIAL_START_BYTE && buf[i - 1] === SERIAL_END_BYTE) {
      starts.push(i);
      if (starts.length >= 3) {
        const dLast = starts[starts.length - 1]! - starts[starts.length - 2]!;
        const dPrev = starts[starts.length - 2]! - starts[starts.length - 3]!;
        if (dLast === dPrev && dLast >= SERIAL_MIN_FRAME_BYTES && dLast <= SERIAL_MAX_FRAME_BYTES) {
          return dLast;
        }
      }
    }
  }
  return null;
}

export function decodeSerialFrame(frame: readonly number[]): number[] {
  const channels = new Array<number>(SERIAL_CHANNELS);
  for (let ch = 0; ch < SERIAL_CHANNELS; ch++) {
    const offset = 2 + ch * 3;
    let raw = (frame[offset]! << 16) | (frame[offset + 1]! << 8) | frame[offset + 2]!;
    if (raw & 0x800000) raw -= 16_777_216;
    channels[ch] = Math.round(raw * AD7771_SCALE_UV * 100) / 100;
  }
  return channels;
}

export async function connectSerialTransport(
  callbacks: TransportCallbacks,
): Promise<ActiveTransport> {
  if (!isWebSerialSupported()) {
    throw new Error('Web Serial is not supported in this browser. Use Chrome or Edge.');
  }

  const serial = (navigator as unknown as {
    serial: {
      requestPort(): Promise<{
        open(opts: { baudRate: number }): Promise<void>;
        close(): Promise<void>;
        readable: ReadableStream<Uint8Array> | null;
      }>;
    };
  }).serial;

  const port = await serial.requestPort();
  await port.open({ baudRate: 921600 });

  let closed = false;
  const reader = port.readable?.getReader();
  const rx: number[] = [];
  let frameSize: number | null = null;
  let dropped = 0;

  callbacks.onConnected({
    numChannels: SERIAL_CHANNELS,
    sampleRate: 500,
    deviceName: 'IronBCI-32 (USB Serial)',
    prefiltered: false,
  });

  const readLoop = async () => {
    if (!reader) return;
    try {
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        for (let i = 0; i < value.length; i++) rx.push(value[i]!);
        if (rx.length > 16384) rx.splice(0, rx.length - 8192);

        if (frameSize === null) {
          frameSize = detectSerialFrameSize(rx);
          if (frameSize === null) continue;
        }

        let start = -1;
        for (let i = 0; i < rx.length; i++) {
          if (rx[i] === SERIAL_START_BYTE && (i === 0 || rx[i - 1] === SERIAL_END_BYTE)) {
            start = i;
            break;
          }
        }
        if (start < 0) continue;
        if (start > 0) rx.splice(0, start);

        while (frameSize !== null && rx.length >= frameSize) {
          if (rx[0] !== SERIAL_START_BYTE || rx[frameSize - 1] !== SERIAL_END_BYTE) {
            dropped++;
            rx.shift();
            if (dropped % 64 === 0) frameSize = null;
            break;
          }
          const frame = rx.splice(0, frameSize);
          callbacks.onSample(decodeSerialFrame(frame), Date.now() / 1000);
        }
      }
    } catch (err) {
      if (!closed) {
        callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!closed) {
        closed = true;
        callbacks.onDisconnected('Serial port closed');
      }
    }
  };
  void readLoop();

  return {
    kind: 'serial',
    async disconnect() {
      if (closed) return;
      closed = true;
      try {
        await reader?.cancel();
      } catch {
        // Ignore cancel errors on disconnect.
      }
      try {
        await port.close();
      } catch {
        // Ignore close errors.
      }
      callbacks.onDisconnected();
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Secondary WebSocket transport (PiEEG-server)
// ---------------------------------------------------------------------------

export function connectWebSocketTransport(
  url: string,
  callbacks: TransportCallbacks,
): Promise<ActiveTransport> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    let settled = false;
    let closed = false;
    let announced = false;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          status?: string;
          sample_rate?: number;
          channels?: number | number[];
          device?: string;
          t?: number;
        };
        if (msg.status === 'connected') {
          announced = true;
          const numChannels = typeof msg.channels === 'number' ? msg.channels : 16;
          const sampleRate = typeof msg.sample_rate === 'number' ? msg.sample_rate : 250;
          callbacks.onConnected({
            numChannels,
            sampleRate,
            deviceName: msg.device ?? 'PiEEG-server (WS)',
            prefiltered: true,
          });
          if (!settled) {
            settled = true;
            resolve(handle);
          }
          return;
        }
        if (Array.isArray(msg.channels)) {
          if (!announced) {
            announced = true;
            callbacks.onConnected({
              numChannels: msg.channels.length,
              sampleRate: 250,
              deviceName: 'PiEEG-server (WS)',
              prefiltered: true,
            });
            if (!settled) {
              settled = true;
              resolve(handle);
            }
          }
          callbacks.onSample(msg.channels, typeof msg.t === 'number' ? msg.t : Date.now() / 1000);
        }
      } catch {
        // Ignore malformed frames.
      }
    };

    ws.onerror = () => {
      const err = new Error(`Could not connect to ${url}`);
      if (!settled) {
        settled = true;
        reject(err);
      } else if (!closed) {
        callbacks.onError(err.message);
      }
    };

    ws.onclose = () => {
      if (!settled) {
        settled = true;
        reject(new Error(`Connection closed (${url})`));
      } else if (!closed) {
        closed = true;
        callbacks.onDisconnected('WebSocket disconnected');
      }
    };

    const handle: ActiveTransport = {
      kind: 'websocket',
      async disconnect() {
        if (closed) return;
        closed = true;
        ws.close();
        callbacks.onDisconnected();
      },
    };
  });
}
