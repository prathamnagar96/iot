import React, { useEffect, useRef, useState } from 'react';
import { Bluetooth, CheckCircle2, MapPin, Radio, Smartphone, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { Building, Institution, NodeType, ScanReading } from '../types';

interface Props {
  institution: Institution;
  building: Building;
  floorNumber: number;
  initialCoords: { x: number; y: number };
  onClose: () => void;
  onPlaceBeacon: (payload: {
    x: number;
    y: number;
    floor: number;
    name: string;
    type: NodeType;
    minor: number;
    txPower: number;
    macAddress: string;
    hardwareType: string;
    mountingNote: string;
    autoConnectNearest: boolean;
  }) => void;
}

const NODE_TYPES: NodeType[] = [
  'entrance',
  'room',
  'intersection',
  'corridor',
  'stairs',
  'elevator',
  'exit',
];

function parseIBeaconFromManufacturerData(dataView: DataView, rssi: number, deviceId: string) {
  if (dataView.byteLength < 23) return null;
  if (dataView.getUint8(0) !== 0x02 || dataView.getUint8(1) !== 0x15) return null;
  const hexParts: string[] = [];
  for (let i = 2; i < 18; i++) {
    hexParts.push(dataView.getUint8(i).toString(16).padStart(2, '0').toUpperCase());
  }
  const hex = hexParts.join('');
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const major = dataView.getUint16(18, false);
  const minor = dataView.getUint16(20, false);
  const txRaw = dataView.getInt8(22);
  const txPower = txRaw >= -100 && txRaw <= 0 ? txRaw : -59;
  return {
    uuid,
    major,
    minor,
    txPower,
    rssi,
    macAddress: deviceId,
    hardwareType: 'Web Bluetooth BLE Tag',
    source: 'web-bluetooth',
  };
}

export const BeaconScannerModal: React.FC<Props> = ({
  institution,
  building,
  floorNumber,
  initialCoords,
  onClose,
  onPlaceBeacon,
}) => {
  const [x, setX] = useState(initialCoords.x);
  const [y, setY] = useState(initialCoords.y);
  const [readings, setReadings] = useState<ScanReading[]>([]);
  const [scanningWebBle, setScanningWebBle] = useState(false);
  const [bleStatus, setBleStatus] = useState<string>(
    'Listening to Companion Scanner Bridge… Click "Scan Browser BLE" or simulate nearby beacons.'
  );

  const [selectedMinor, setSelectedMinor] = useState<number>(() => {
    const used = new Set(
      (building.nodes || [])
        .map((n) => n.beaconMinor)
        .filter((m): m is number => m !== null && m !== undefined)
    );
    let m = floorNumber === 1 ? 1 : floorNumber * 100 + 1;
    while (used.has(m)) m++;
    return m;
  });
  const [selectedMac, setSelectedMac] = useState('');
  const [selectedTx, setSelectedTx] = useState(-59);
  const [hardwareType, setHardwareType] = useState('ESP32 DIY Beacon');
  const [locationName, setLocationName] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('room');
  const [mountingNote, setMountingNote] = useState('');
  const [autoConnectNearest, setAutoConnectNearest] = useState(true);

  const scanStopRef = useRef<{ stop: () => void } | null>(null);

  // Poll live companion scan feed from server
  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const res = await api.getScanFeed(building.id);
        if (!cancelled) {
          setReadings(res.readings);
        }
      } catch {
        // ignore transient poll error
      }
    }
    poll();
    const id = setInterval(poll, 1200);
    return () => {
      cancelled = true;
      clearInterval(id);
      scanStopRef.current?.stop();
    };
  }, [building.id]);

  async function startWebBluetoothScan() {
    const navBt = (navigator as unknown as {
      bluetooth?: {
        requestLEScan?: (opts: { acceptAllAdvertisements?: boolean }) => Promise<{ stop: () => void }>;
        addEventListener?: (
          ev: string,
          cb: (e: {
            rssi?: number;
            device?: { id?: string; name?: string };
            manufacturerData?: Map<number, DataView>;
          }) => void
        ) => void;
      };
    }).bluetooth;

    if (!navBt || !navBt.requestLEScan) {
      setBleStatus(
        'Browser Web Bluetooth LE scanning (requestLEScan) is unavailable in this browser. Use Companion Phone Scan Ping or Simulate Nearby Beacons below.'
      );
      return;
    }

    try {
      setScanningWebBle(true);
      setBleStatus('Scanning physical BLE advertisements nearby… Stand next to the beacon.');
      const scan = await navBt.requestLEScan({ acceptAllAdvertisements: true });
      scanStopRef.current = scan;

      navBt.addEventListener?.('advertisementreceived', (event) => {
        const rssi = typeof event.rssi === 'number' ? event.rssi : -70;
        const devId = event.device?.id || '';
        const mfg = event.manufacturerData;
        if (!mfg) return;
        for (const [companyId, view] of mfg.entries()) {
          if (companyId === 0x004c || view.byteLength >= 23) {
            const parsed = parseIBeaconFromManufacturerData(view, rssi, devId);
            if (parsed) {
              api.postScanPing(building.id, [parsed]).catch(() => {});
              break;
            }
          }
        }
      });
    } catch (err) {
      setScanningWebBle(false);
      setBleStatus(
        err instanceof Error
          ? `BLE Scan blocked/cancelled: ${err.message}`
          : 'BLE Scan cancelled.'
      );
    }
  }

  async function simulateNearbyBeacons() {
    const used = new Set(
      (building.nodes || [])
        .map((n) => n.beaconMinor)
        .filter((m): m is number => m !== null && m !== undefined)
    );
    let base = floorNumber === 1 ? 1 : floorNumber * 100 + 1;
    while (used.has(base)) base++;

    const simulated = [
      {
        uuid: institution.uuid,
        major: building.major,
        minor: base,
        rssi: -55 - Math.floor(Math.random() * 4),
        txPower: -59,
        macAddress: `C4:DD:57:${String(base).padStart(2, '0')}:A1:01`,
        hardwareType: 'ESP32 DIY Beacon',
        source: 'field-scan',
      },
      {
        uuid: institution.uuid,
        major: building.major,
        minor: base + 1,
        rssi: -68 - Math.floor(Math.random() * 4),
        txPower: -59,
        macAddress: `C4:DD:57:${String(base + 1).padStart(2, '0')}:B2:02`,
        hardwareType: 'Commercial iBeacon Tag',
        source: 'field-scan',
      },
      {
        uuid: institution.uuid,
        major: building.major,
        minor: base + 2,
        rssi: -81 - Math.floor(Math.random() * 4),
        txPower: -59,
        macAddress: `C4:DD:57:${String(base + 2).padStart(2, '0')}:C3:03`,
        hardwareType: 'Commercial iBeacon Tag',
        source: 'field-scan',
      },
    ];
    await api.postScanPing(building.id, simulated);
    const res = await api.getScanFeed(building.id);
    setReadings(res.readings);
    if (res.readings[0]) {
      pickReading(res.readings[0]);
    }
    setBleStatus('Detected 3 nearby BLE beacons. Strongest signal pre-selected.');
  }

  function pickReading(r: ScanReading) {
    setSelectedMinor(r.minor);
    setSelectedMac(r.macAddress || '');
    setSelectedTx(r.txPower || -59);
    setHardwareType(r.hardwareType || 'BLE iBeacon Tag');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onPlaceBeacon({
      x: Number(x),
      y: Number(y),
      floor: floorNumber,
      name: locationName.trim() || `Beacon Spot #${selectedMinor}`,
      type: nodeType,
      minor: Number(selectedMinor),
      txPower: Number(selectedTx),
      macAddress: selectedMac.trim(),
      hardwareType,
      mountingNote: mountingNote.trim() || `Scanned & placed at (${x}m, ${y}m)`,
      autoConnectNearest,
    });
  }

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 720 }}>
        <div className="modal-header">
          <div>
            <h3>
              <Radio size={16} style={{ verticalAlign: 'middle', marginRight: 8, color: 'var(--accent)' }} />
              Scan &amp; Place Beacon at Location (Floor {floorNumber})
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 3 }}>
              Stand at the physical beacon spot, scan to detect the strongest BLE signal, and pin it
              onto the floor map.
            </div>
          </div>
          <button className="btn sm" type="button" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Scanner Controls */}
        <div className="card" style={{ background: 'var(--bg)', marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn sm ${scanningWebBle ? 'primary' : 'blue'}`}
                onClick={startWebBluetoothScan}
              >
                <Bluetooth size={13} /> {scanningWebBle ? 'Scanning Browser BLE…' : 'Scan Browser BLE'}
              </button>
              <button type="button" className="btn sm" onClick={simulateNearbyBeacons}>
                <Sparkles size={13} /> Simulate Nearby Beacons
              </button>
            </div>
            <span className="pill mono">
              Map Pos: ({x}m, {y}m)
            </span>
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 8 }}>{bleStatus}</div>

          {/* Companion Scanner Info */}
          <div
            style={{
              marginTop: 8,
              padding: '7px 10px',
              borderRadius: 7,
              background: 'var(--panel)',
              fontSize: 11.5,
              color: '#cbd5e1',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Smartphone size={14} style={{ color: 'var(--blue)', flexShrink: 0 }} />
            <span>
              <strong>Companion Phone Scanner:</strong> POST readings to{' '}
              <span className="mono">/api/buildings/{building.id}/scan-ping</span> with{' '}
              <span className="mono">uuid={institution.uuid}</span> to stream live RSSI here.
            </span>
          </div>

          {/* Detected Beacons List */}
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 185, overflowY: 'auto' }}>
            {readings.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-dim)', padding: '10px 4px' }}>
                No live BLE detections in the last 20s. Click <strong>Scan Browser BLE</strong> or{' '}
                <strong>Simulate Nearby Beacons</strong>, or enter a Minor ID manually below.
              </div>
            ) : (
              readings.map((r, idx) => {
                const isSelected = Number(selectedMinor) === r.minor;
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => pickReading(r)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      textAlign: 'left',
                      background: isSelected ? 'var(--accent-dim)' : 'var(--panel)',
                      border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="pill gold mono">Minor #{r.minor}</span>
                        {idx === 0 && <span className="pill green">Strongest Here</span>}
                        {r.alreadyMappedTo && (
                          <span className="pill amber">Mapped: {r.alreadyMappedTo}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 3 }}>
                        {r.hardwareType} {r.macAddress ? `· ${r.macAddress}` : ''} · Major {r.major}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="mono" style={{ fontWeight: 700, color: 'var(--green)' }}>
                        {r.rssi} dBm
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        ~{r.distanceM} m
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Location & Beacon Placement Form */}
        <form onSubmit={handleSubmit}>
          <div className="grid-3">
            <div className="field">
              <label>Location Name *</label>
              <input
                className="input"
                required
                placeholder="e.g. Main Reception, Lift A"
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Location Type</label>
              <select
                className="select"
                value={nodeType}
                onChange={(e) => setNodeType(e.target.value as NodeType)}
              >
                {NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Beacon Minor ID *</label>
              <input
                className="input mono"
                type="number"
                required
                min={0}
                max={65535}
                value={selectedMinor}
                onChange={(e) => setSelectedMinor(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="grid-4">
            <div className="field">
              <label>Floor X (m)</label>
              <input
                className="input mono"
                type="number"
                step="0.25"
                value={x}
                onChange={(e) => setX(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Floor Y (m)</label>
              <input
                className="input mono"
                type="number"
                step="0.25"
                value={y}
                onChange={(e) => setY(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Tx Power (dBm)</label>
              <input
                className="input mono"
                type="number"
                value={selectedTx}
                onChange={(e) => setSelectedTx(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Hardware Type</label>
              <select
                className="select"
                value={hardwareType}
                onChange={(e) => setHardwareType(e.target.value)}
              >
                <option>ESP32 DIY Beacon</option>
                <option>Commercial iBeacon Tag</option>
                <option>Demo Phone (Beacon Mode)</option>
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>MAC / Serial (optional)</label>
              <input
                className="input mono"
                placeholder="AA:BB:CC:DD:EE:FF"
                value={selectedMac}
                onChange={(e) => setSelectedMac(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Mounting / Placement Note</label>
              <input
                className="input"
                placeholder="e.g. Ceiling pillar 2.4m above floor"
                value={mountingNote}
                onChange={(e) => setMountingNote(e.target.value)}
              />
            </div>
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: '#cbd5e1',
              marginBottom: 14,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={autoConnectNearest}
              onChange={(e) => setAutoConnectNearest(e.target.checked)}
            />
            Automatically connect walkable path to nearest node on Floor {floorNumber}
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              <CheckCircle2 size={14} /> <MapPin size={14} /> Set Beacon Location on Floor Map
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
