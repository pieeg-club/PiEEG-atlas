/**
 * Web-first EEG transports for Atlas:
 *   1. JS Mock (zero hardware, zero server)
 *   2. Web Bluetooth (IronBCI-8, IronBCI-16, Octopus-16)
 *   3. Web Serial (IronBCI-32)
 *   4. PiEEG-server WebSocket (optional secondary bridge)
 */

import { createMockEegSource, type MockEegSource, type MockPreset } from '../core/eeg/mock.ts';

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
  options: { numChannels: number; preset: MockPreset; siteKeys?: readonly string[] },
  callbacks: TransportCallbacks,
): ActiveTransport {
  const source: MockEegSource = createMockEegSource({
    numChannels: options.numChannels,
    sampleRate: 250,
    preset: options.preset,
    siteKeys: options.siteKeys,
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
    async disconnect() {
      source.stop();
      callbacks.onDisconnected();
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Web Bluetooth transport (IronBCI-8 / IronBCI-16 / Octopus-16)
// ---------------------------------------------------------------------------

const IRONBCI_SERVICE_UUID = '0000fe40-cc7a-482a-984a-7f2ed5b3e58f';
const IRONBCI_NOTIFY_UUID = '0000fe42-8e22-4541-9d4c-21edae82ed19';
const OCTOPUS_SERVICE_UUID = '0000ff00-0000-1000-8000-00805f9b34fb';
const OCTOPUS_NOTIFY_UUID = '0000ff01-0000-1000-8000-00805f9b34fb';

const ADS1299_VREF = 4.5;
const ADS1299_FULL_SCALE = 16_777_215;
const ADS1299_SIGN_BIT = 0x800000;

function decodeSigned24Be(view: DataView, offset: number): number {
  let raw = (view.getUint8(offset) << 16) | (view.getUint8(offset + 1) << 8) | view.getUint8(offset + 2);
  if (raw & ADS1299_SIGN_BIT) raw -= 16_777_216;
  return raw;
}

function ads1299ToUv(raw: number): number {
  return (raw / ADS1299_FULL_SCALE) * ADS1299_VREF * 1e6 / 24;
}

interface MinimalBleCharacteristic {
  value: DataView | null;
  startNotifications(): Promise<MinimalBleCharacteristic>;
  stopNotifications(): Promise<MinimalBleCharacteristic>;
  addEventListener(type: 'characteristicvaluechanged', listener: (ev: Event) => void): void;
  removeEventListener(type: 'characteristicvaluechanged', listener: (ev: Event) => void): void;
}
interface MinimalBleService {
  getCharacteristic(uuid: string): Promise<MinimalBleCharacteristic>;
}
interface MinimalBleServer {
  connected: boolean;
  connect(): Promise<MinimalBleServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<MinimalBleService>;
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
      ? { filters: [{ services: [OCTOPUS_SERVICE_UUID] }, { namePrefix: 'Octopus' }], optionalServices: [OCTOPUS_SERVICE_UUID] }
      : { filters: [{ services: [IRONBCI_SERVICE_UUID] }, { namePrefix: 'IronBCI' }, { namePrefix: 'EAREEG' }], optionalServices: [IRONBCI_SERVICE_UUID] },
  );

  if (!device.gatt) {
    throw new Error('Selected Bluetooth device does not expose a GATT server.');
  }

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(serviceUuid);
  const characteristic = await service.getCharacteristic(notifyUuid);

  const bytesPerSample = numChannels * 3;
  let closed = false;

  const onValueChanged = () => {
    const view = characteristic.value;
    if (!view || view.byteLength < bytesPerSample) return;
    const sampleCount = Math.floor(view.byteLength / bytesPerSample);
    const now = Date.now() / 1000;
    for (let s = 0; s < sampleCount; s++) {
      const base = s * bytesPerSample;
      const channels = new Array<number>(numChannels);
      for (let ch = 0; ch < numChannels; ch++) {
        const raw = decodeSigned24Be(view, base + ch * 3);
        channels[ch] = ads1299ToUv(raw);
      }
      callbacks.onSample(channels, now);
    }
  };

  const onDisconnected = () => {
    if (closed) return;
    closed = true;
    characteristic.removeEventListener('characteristicvaluechanged', onValueChanged);
    device.removeEventListener('gattserverdisconnected', onDisconnected);
    callbacks.onDisconnected('Bluetooth device disconnected');
  };

  characteristic.addEventListener('characteristicvaluechanged', onValueChanged);
  device.addEventListener('gattserverdisconnected', onDisconnected);
  await characteristic.startNotifications();

  callbacks.onConnected({
    numChannels,
    sampleRate: 250,
    deviceName: device.name || deviceKind,
    prefiltered: false,
  });

  return {
    kind: 'ble',
    async disconnect() {
      if (closed) return;
      closed = true;
      characteristic.removeEventListener('characteristicvaluechanged', onValueChanged);
      device.removeEventListener('gattserverdisconnected', onDisconnected);
      try {
        await characteristic.stopNotifications();
      } catch {
        // Ignore stop errors if already disconnected.
      }
      if (device.gatt?.connected) device.gatt.disconnect();
      callbacks.onDisconnected();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Web Serial transport (IronBCI-32 @ 921600 baud)
// ---------------------------------------------------------------------------

const SERIAL_START_BYTE = 0xa0;
const SERIAL_END_BYTE = 0xc0;
const SERIAL_CHANNELS = 32;
const SERIAL_FRAME_BYTES = 1 + 1 + SERIAL_CHANNELS * 3 + 1; // 99 bytes
const AD7771_VREF = 2.5;
const AD7771_GAIN = 8.0;
const AD7771_FULL_SCALE = 8_388_607;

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
  const ring: number[] = [];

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
        for (let i = 0; i < value.length; i++) ring.push(value[i]!);

        while (ring.length >= SERIAL_FRAME_BYTES) {
          if (ring[0] !== SERIAL_START_BYTE) {
            ring.shift();
            continue;
          }
          if (ring[SERIAL_FRAME_BYTES - 1] !== SERIAL_END_BYTE) {
            ring.shift();
            continue;
          }
          const channels = new Array<number>(SERIAL_CHANNELS);
          for (let ch = 0; ch < SERIAL_CHANNELS; ch++) {
            const offset = 2 + ch * 3;
            let raw = (ring[offset]! << 16) | (ring[offset + 1]! << 8) | ring[offset + 2]!;
            if (raw & 0x800000) raw -= 16_777_216;
            channels[ch] = ((raw / AD7771_FULL_SCALE) * AD7771_VREF * 1e6) / AD7771_GAIN;
          }
          ring.splice(0, SERIAL_FRAME_BYTES);
          callbacks.onSample(channels, Date.now() / 1000);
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
