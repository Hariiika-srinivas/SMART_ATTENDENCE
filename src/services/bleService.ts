import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

export interface DetectedBeaconSignal {
  uuid: string;
  major: number;
  minor: number;
  rssi: number;
  rssiFiltered: number;
  deviceName?: string;
  isSimulated: boolean;
  platform: 'android-capacitor' | 'web-bluetooth' | 'dev-simulator';
}

export interface ExpectedBeaconConfig {
  uuid: string;
  major: number;
  minor: number;
  rssiThreshold: number;
  roomName: string;
}

/**
 * Simple Kalman-like exponential moving average RSSI filter to smooth multipath noise.
 */
export function filterRssiSamples(samples: number[]): number {
  if (samples.length === 0) return -100;
  let ema = samples[0];
  const alpha = 0.35;
  for (let i = 1; i < samples.length; i++) {
    ema = alpha * samples[i] + (1 - alpha) * ema;
  }
  return Math.round(ema);
}

export function isNativeCapacitorAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Native Capacitor Android BLE scanning using @capacitor-community/bluetooth-le.
 * Falls back cleanly with actionable error states when Bluetooth is disabled,
 * permissions are denied, or running inside a desktop browser without BLE hardware.
 */
export async function scanForClassroomBeaconNative(
  expected: ExpectedBeaconConfig,
  onStatus?: (msg: string) => void,
): Promise<DetectedBeaconSignal> {
  if (!isNativeCapacitorAndroid()) {
    throw new Error(
      'Native Android BLE hardware scanner requires the Capacitor Android app. Use Web Bluetooth or the labelled Development Testing Simulator below.',
    );
  }

  onStatus?.('Initializing Android Bluetooth Low Energy adapter...');
  await BleClient.initialize({ androidNeverForLocation: false });

  const enabled = await BleClient.isEnabled();
  if (!enabled) {
    throw new Error('Bluetooth is turned off. Please enable Bluetooth in Android settings and retry.');
  }

  onStatus?.(`Scanning for Room ${expected.roomName} beacon (Major ${expected.major}, Minor ${expected.minor})...`);

  const rssiSamples: number[] = [];
  let matchedName = `Beacon-${expected.major}-${expected.minor}`;

  return new Promise<DetectedBeaconSignal>((resolve, reject) => {
    const timeout = window.setTimeout(async () => {
      try {
        await BleClient.stopLEScan();
      } catch {
        // ignore stop errors
      }
      if (rssiSamples.length === 0) {
        reject(
          new Error(
            `Classroom beacon for ${expected.roomName} was not detected nearby. Verify you are inside the classroom and Bluetooth permissions are granted.`,
          ),
        );
        return;
      }
      const rssiFiltered = filterRssiSamples(rssiSamples);
      resolve({
        uuid: expected.uuid,
        major: expected.major,
        minor: expected.minor,
        rssi: rssiSamples[rssiSamples.length - 1],
        rssiFiltered,
        deviceName: matchedName,
        isSimulated: false,
        platform: 'android-capacitor',
      });
    }, 6500);

    BleClient.requestLEScan(
      {
        allowDuplicates: true,
      },
      (result) => {
        // Match by advertised service UUID or manufacturer data / local name containing major/minor
        const deviceName = result.localName || result.device.name || '';
        const hasUuid = result.uuids?.some(
          (u) => u.toLowerCase() === expected.uuid.toLowerCase(),
        );
        const matchesName =
          deviceName.includes(`${expected.major}`) &&
          deviceName.includes(`${expected.minor}`);

        if (hasUuid || matchesName) {
          if (typeof result.rssi === 'number') {
            rssiSamples.push(result.rssi);
            if (deviceName) matchedName = deviceName;
          }
          if (rssiSamples.length >= 4) {
            window.clearTimeout(timeout);
            void BleClient.stopLEScan();
            const rssiFiltered = filterRssiSamples(rssiSamples);
            resolve({
              uuid: expected.uuid,
              major: expected.major,
              minor: expected.minor,
              rssi: rssiSamples[rssiSamples.length - 1],
              rssiFiltered,
              deviceName: matchedName,
              isSimulated: false,
              platform: 'android-capacitor',
            });
          }
        }
      },
    ).catch((err) => {
      window.clearTimeout(timeout);
      reject(
        new Error(
          err instanceof Error
            ? `Bluetooth scan error: ${err.message}`
            : 'Bluetooth permission denied or unavailable.',
        ),
      );
    });
  });
}
