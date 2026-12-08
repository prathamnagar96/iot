import React, { useEffect, useMemo, useState } from 'react';
import { Code2, Copy, Plus, Radio, Save, Search, X } from 'lucide-react';
import { api } from '../api';
import type { BeaconRecord, Building, Institution } from '../types';

interface Props {
  institution: Institution;
  building: Building;
  onBuildingUpdated: (b: Building) => void;
  onNotify: (msg: string) => void;
}

export const BeaconRegistryTab: React.FC<Props> = ({
  institution,
  building,
  onBuildingUpdated,
  onNotify,
}) => {
  const [beacons, setBeacons] = useState<BeaconRecord[]>(building.beacons || []);
  const [search, setSearch] = useState('');
  const [floorFilter, setFloorFilter] = useState<string>('ALL');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Quick assign form for un-beaconed nodes
  const [assignNodeId, setAssignNodeId] = useState('');
  const [assignMinor, setAssignMinor] = useState<number>(1);
  const [assignHw, setAssignHw] = useState('ESP32 DIY Beacon');
  const [assignMount, setAssignMount] = useState('');

  // ESP32 sketch modal
  const [sketchModal, setSketchModal] = useState<{ minor: number; code: string } | null>(null);

  useEffect(() => {
    setBeacons(building.beacons || []);
    setDirty(false);
  }, [building.id, building.beacons]);

  const nodeById = useMemo(
    () => new Map((building.nodes || []).map((n) => [n.id, n])),
    [building.nodes]
  );

  const unbeaconedNodes = useMemo(
    () => (building.nodes || []).filter((n) => n.beaconMinor === null || n.beaconMinor === undefined),
    [building.nodes]
  );

  useEffect(() => {
    if (unbeaconedNodes.length) {
      setAssignNodeId(unbeaconedNodes[0].id);
      const used = new Set(beacons.map((b) => b.minor));
      let next = 1;
      while (used.has(next)) next++;
      setAssignMinor(next);
    } else {
      setAssignNodeId('');
    }
  }, [unbeaconedNodes.length, building.id]);

  const floors = useMemo(
    () => Array.from(new Set(beacons.map((b) => b.floor))).sort((a, b) => a - b),
    [beacons]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return beacons.filter((b) => {
      if (floorFilter !== 'ALL' && String(b.floor) !== floorFilter) return false;
      if (!q) return true;
      const node = nodeById.get(b.nodeId);
      return (
        String(b.minor).includes(q) ||
        (node?.name || '').toLowerCase().includes(q) ||
        b.hardwareType.toLowerCase().includes(q) ||
        b.mountingNote.toLowerCase().includes(q) ||
        b.macAddress.toLowerCase().includes(q)
      );
    });
  }, [beacons, search, floorFilter, nodeById]);

  const healthyCount = beacons.filter((b) => b.batteryStatus === 'healthy').length;
  const attentionCount = beacons.length - healthyCount;

  function updateBeacon(minor: number, patch: Partial<BeaconRecord>) {
    setBeacons((prev) => prev.map((b) => (b.minor === minor ? { ...b, ...patch } : b)));
    setDirty(true);
  }

  async function handleSaveAll() {
    setSaving(true);
    try {
      const res = await api.saveBeacons(building.id, beacons);
      onBuildingUpdated(res.building);
      setDirty(false);
      onNotify('BLE beacon placement registry saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save beacons');
    } finally {
      setSaving(false);
    }
  }

  async function handleAssignBeacon(e: React.FormEvent) {
    e.preventDefault();
    if (!assignNodeId) return;
    if (beacons.some((b) => b.minor === Number(assignMinor))) {
      onNotify(`Minor ID ${assignMinor} is already assigned to another node.`);
      return;
    }
    const updatedNodes = (building.nodes || []).map((n) =>
      n.id === assignNodeId ? { ...n, beaconMinor: Number(assignMinor) } : n
    );
    const targetNode = nodeById.get(assignNodeId);
    const newBeacon: BeaconRecord = {
      minor: Number(assignMinor),
      nodeId: assignNodeId,
      floor: Number(targetNode?.floor ?? 1),
      hardwareType: assignHw,
      macAddress: '',
      txPower: -59,
      intervalMs: 300,
      mountingNote: assignMount || `Mounted near ${targetNode?.name || assignNodeId}`,
      batteryStatus: 'healthy',
      installedAt: new Date().toISOString().slice(0, 10),
    };
    try {
      const res = await api.saveMap(building.id, {
        nodes: updatedNodes,
        edges: building.edges,
        beacons: [...beacons, newBeacon],
      });
      onBuildingUpdated(res.building);
      setAssignMount('');
      onNotify(`Mapped BLE Minor #${assignMinor} to ${targetNode?.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to assign beacon');
    }
  }

  async function openSketch(minor: number) {
    try {
      const res = await api.getEsp32Sketch(building.id, minor);
      setSketchModal({ minor, code: res.sketch });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate ESP32 code');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* KPIs */}
      <div className="grid-4">
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Mapped BLE Beacons
          </div>
          <div className="kpi-value">{beacons.length}</div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Healthy / Online
          </div>
          <div className="kpi-value" style={{ color: 'var(--green)' }}>
            {healthyCount}
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Low Battery / Offline
          </div>
          <div className="kpi-value" style={{ color: attentionCount ? 'var(--amber)' : 'var(--text)' }}>
            {attentionCount}
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Un-beaconed Map Nodes
          </div>
          <div className="kpi-value" style={{ color: unbeaconedNodes.length ? 'var(--amber)' : 'var(--green)' }}>
            {unbeaconedNodes.length}
          </div>
        </div>
      </div>

      {/* Quick Map New Beacon */}
      {unbeaconedNodes.length > 0 && (
        <form className="card" onSubmit={handleAssignBeacon}>
          <div className="card-title">
            <span>
              <Radio size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Assign BLE Beacon to Unmapped Node ({unbeaconedNodes.length} available)
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1.4fr 110px 1fr 1.4fr auto',
              gap: 10,
              alignItems: 'end',
            }}
          >
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Target Map Node</label>
              <select
                className="select"
                value={assignNodeId}
                onChange={(e) => setAssignNodeId(e.target.value)}
              >
                {unbeaconedNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    F{n.floor} · {n.name} ({n.type})
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Minor ID</label>
              <input
                className="input mono"
                type="number"
                min={0}
                max={65535}
                value={assignMinor}
                onChange={(e) => setAssignMinor(Number(e.target.value))}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Hardware Type</label>
              <select className="select" value={assignHw} onChange={(e) => setAssignHw(e.target.value)}>
                <option>ESP32 DIY Beacon</option>
                <option>Commercial iBeacon Tag</option>
                <option>Demo Phone (Beacon Mode)</option>
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Physical Placement Note</label>
              <input
                className="input"
                placeholder="e.g. Mounted 2.3m above doorframe"
                value={assignMount}
                onChange={(e) => setAssignMount(e.target.value)}
              />
            </div>
            <button className="btn primary" type="submit">
              <Plus size={14} /> Map Beacon
            </button>
          </div>
        </form>
      )}

      {/* Filter & Save bar */}
      <div className="studio-toolbar">
        <div className="tool-group" style={{ flex: 1 }}>
          <div style={{ position: 'relative', minWidth: 240, flex: 1, maxWidth: 360 }}>
            <Search
              size={14}
              style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-dim)' }}
            />
            <input
              className="input"
              style={{ paddingLeft: 32 }}
              placeholder="Search minor ID, node name, MAC, placement note…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="select"
            style={{ width: 140 }}
            value={floorFilter}
            onChange={(e) => setFloorFilter(e.target.value)}
          >
            <option value="ALL">All Floors</option>
            {floors.map((f) => (
              <option key={f} value={String(f)}>
                Floor {f}
              </option>
            ))}
          </select>
        </div>
        <div className="tool-group">
          <span className="pill mono">
            UUID: {institution.uuid.slice(0, 8)}… · Major: {building.major}
          </span>
          <button className="btn primary" onClick={handleSaveAll} disabled={!dirty || saving}>
            <Save size={14} /> {saving ? 'Saving…' : dirty ? 'Save Registry Changes*' : 'Registry Saved'}
          </button>
        </div>
      </div>

      {/* Beacons Table */}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Minor</th>
              <th>Placed At (Node &amp; Floor)</th>
              <th>Hardware Type</th>
              <th>MAC / Asset ID</th>
              <th>Tx (dBm)</th>
              <th>Physical Placement Note</th>
              <th>Health</th>
              <th>Firmware</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((b) => {
              const node = nodeById.get(b.nodeId);
              return (
                <tr key={b.minor}>
                  <td>
                    <span className="pill gold mono">#{b.minor}</span>
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{node?.name || b.nodeId}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      Floor {b.floor} · {node?.type || 'node'} ({node?.x}m, {node?.y}m)
                    </div>
                  </td>
                  <td>
                    <select
                      className="select"
                      style={{ minWidth: 165, padding: '5px 8px' }}
                      value={b.hardwareType}
                      onChange={(e) => updateBeacon(b.minor, { hardwareType: e.target.value })}
                    >
                      <option>ESP32 DIY Beacon</option>
                      <option>Commercial iBeacon Tag</option>
                      <option>Demo Phone (Beacon Mode)</option>
                    </select>
                  </td>
                  <td>
                    <input
                      className="input mono"
                      style={{ width: 140, padding: '5px 8px' }}
                      placeholder="AA:BB:CC:DD:EE:FF"
                      value={b.macAddress}
                      onChange={(e) => updateBeacon(b.minor, { macAddress: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="input mono"
                      type="number"
                      style={{ width: 68, padding: '5px 8px' }}
                      value={b.txPower}
                      onChange={(e) => updateBeacon(b.minor, { txPower: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      className="input"
                      style={{ minWidth: 200, padding: '5px 8px' }}
                      value={b.mountingNote}
                      onChange={(e) => updateBeacon(b.minor, { mountingNote: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      className="select"
                      style={{ width: 105, padding: '5px 8px' }}
                      value={b.batteryStatus}
                      onChange={(e) =>
                        updateBeacon(b.minor, {
                          batteryStatus: e.target.value as BeaconRecord['batteryStatus'],
                        })
                      }
                    >
                      <option value="healthy">Healthy</option>
                      <option value="low">Low Batt</option>
                      <option value="offline">Offline</option>
                    </select>
                  </td>
                  <td>
                    <button className="btn sm blue" onClick={() => openSketch(b.minor)}>
                      <Code2 size={12} /> .ino
                    </button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-dim)', padding: 28 }}>
                  No BLE beacons match the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ESP32 Sketch Modal */}
      {sketchModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3>ESP32 iBeacon Firmware — Minor #{sketchModal.minor}</h3>
              <button className="btn sm" onClick={() => setSketchModal(null)}>
                <X size={14} />
              </button>
            </div>
            <pre className="code-block">{sketchModal.code}</pre>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button
                className="btn primary"
                onClick={() => {
                  navigator.clipboard.writeText(sketchModal.code);
                  onNotify('ESP32 sketch copied to clipboard.');
                }}
              >
                <Copy size={13} /> Copy Sketch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
