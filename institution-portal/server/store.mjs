import crypto from 'node:crypto';

export function generateUuid() {
  return crypto.randomUUID().toUpperCase();
}

export function sanitizeInstitution(inst) {
  if (!inst) return null;
  const { passwordHash: _pw, ...safe } = inst;
  return safe;
}

export function syncBeaconsWithNodes(building, incomingBeacons = null) {
  const existingMap = new Map(
    (incomingBeacons || building.beacons || []).map((b) => [Number(b.minor), b])
  );
  const synced = [];
  const seenMinors = new Set();

  for (const n of building.nodes || []) {
    if (n.beaconMinor === null || n.beaconMinor === undefined || n.beaconMinor === '') continue;
    const minor = Number(n.beaconMinor);
    if (seenMinors.has(minor)) continue;
    seenMinors.add(minor);

    const prev = existingMap.get(minor);
    synced.push({
      minor,
      nodeId: n.id,
      floor: Number(n.floor ?? 1),
      hardwareType: prev?.hardwareType || 'BLE iBeacon Tag',
      macAddress: prev?.macAddress || '',
      txPower: prev?.txPower ?? -59,
      intervalMs: prev?.intervalMs ?? 300,
      mountingNote: prev?.mountingNote || `Placed at ${n.name}`,
      batteryStatus: prev?.batteryStatus || 'healthy',
      installedAt: prev?.installedAt || new Date().toISOString().slice(0, 10),
    });
  }
  return synced.sort((a, b) => a.minor - b.minor);
}
