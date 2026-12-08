import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Building, FloorConfig } from '../types';

interface Props {
  building: Building | null; // null = create mode
  onClose: () => void;
  onSaved: (building: Building, isNew: boolean) => void;
}

export const BuildingModal: React.FC<Props> = ({ building, onClose, onSaved }) => {
  const isNew = !building;
  const [name, setName] = useState(building?.name || '');
  const [major, setMajor] = useState(building?.major || 1);
  const [widthM, setWidthM] = useState(building?.widthM || 60);
  const [heightM, setHeightM] = useState(building?.heightM || 40);
  const [pxPerM, setPxPerM] = useState(building?.pxPerM || 20);
  const [floors, setFloors] = useState<FloorConfig[]>(
    building?.floors?.length
      ? building.floors
      : [{ floorNumber: 1, label: 'Ground Floor (F1)', widthM: 60, heightM: 40, pxPerM: 20, areaSqM: 2400, imageUrl: null }]
  );
  const [snapDistanceM, setSnapDistanceM] = useState(building?.rfConfig?.snapDistanceM ?? 3.0);
  const [snapRssiMin, setSnapRssiMin] = useState(building?.rfConfig?.snapRssiMin ?? -75);
  const [hysteresisDb, setHysteresisDb] = useState(building?.rfConfig?.hysteresisDb ?? 6);
  const [floorPenalty, setFloorPenalty] = useState(building?.rfConfig?.floorTransitionPenaltyM ?? 25);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addFloorRow() {
    const maxNum = floors.reduce((m, f) => Math.max(m, f.floorNumber), 0);
    const nextNum = maxNum + 1;
    setFloors([
      ...floors,
      {
        floorNumber: nextNum,
        label: `Floor ${nextNum} (F${nextNum})`,
        widthM,
        heightM,
        pxPerM,
        areaSqM: Number((widthM * heightM).toFixed(1)),
        imageUrl: null,
      },
    ]);
  }

  function updateFloor(idx: number, patch: Partial<FloorConfig>) {
    setFloors((prev) =>
      prev.map((f, i) => {
        if (i !== idx) return f;
        const merged = { ...f, ...patch };
        merged.areaSqM = Number((Number(merged.widthM) * Number(merged.heightM)).toFixed(1));
        return merged;
      })
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const rfConfig = {
        snapDistanceM: Number(snapDistanceM),
        snapRssiMin: Number(snapRssiMin),
        hysteresisDb: Number(hysteresisDb),
        confirmationsNeeded: building?.rfConfig?.confirmationsNeeded ?? 2,
        floorTransitionPenaltyM: Number(floorPenalty),
      };
      if (isNew) {
        const res = await api.createBuilding({
          name: name || 'New Building',
          major: Number(major),
          widthM: Number(widthM),
          heightM: Number(heightM),
          pxPerM: Number(pxPerM),
          floors,
          rfConfig,
        });
        onSaved(res.building, true);
      } else {
        const res = await api.updateBuilding(building!.id, {
          name,
          major: Number(major),
          widthM: Number(widthM),
          heightM: Number(heightM),
          pxPerM: Number(pxPerM),
          floors,
          rfConfig,
        });
        onSaved(res.building, false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save building');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <h3>{isNew ? 'Add Building & Floor Specs' : `Configure ${building.name}`}</h3>
          <button className="btn sm" type="button" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="grid-2">
            <div className="field">
              <label>Building Name *</label>
              <input
                className="input"
                required
                placeholder="e.g. Engineering Wing B"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="field">
              <label>iBeacon Major ID</label>
              <input
                className="input"
                type="number"
                min={1}
                max={65535}
                value={major}
                onChange={(e) => setMajor(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label>Default Width (m)</label>
              <input
                className="input"
                type="number"
                min={5}
                value={widthM}
                onChange={(e) => setWidthM(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Default Height (m)</label>
              <input
                className="input"
                type="number"
                min={5}
                value={heightM}
                onChange={(e) => setHeightM(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Default px / meter</label>
              <input
                className="input"
                type="number"
                min={5}
                value={pxPerM}
                onChange={(e) => setPxPerM(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="card" style={{ marginBottom: 12, background: 'var(--bg)' }}>
            <div className="card-title">
              <span>Floors &amp; Area Metadata ({floors.length})</span>
              <button className="btn sm" type="button" onClick={addFloorRow}>
                <Plus size={12} /> Add Floor
              </button>
            </div>
            {floors.map((f, idx) => (
              <div
                key={idx}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '65px 1fr 72px 72px 84px 32px',
                  gap: 6,
                  marginBottom: 8,
                  alignItems: 'center',
                }}
              >
                <input
                  className="input"
                  type="number"
                  title="Floor #"
                  value={f.floorNumber}
                  onChange={(e) => updateFloor(idx, { floorNumber: Number(e.target.value) })}
                />
                <input
                  className="input"
                  placeholder="Floor label"
                  value={f.label}
                  onChange={(e) => updateFloor(idx, { label: e.target.value })}
                />
                <input
                  className="input"
                  type="number"
                  title="Width (m)"
                  value={f.widthM}
                  onChange={(e) => updateFloor(idx, { widthM: Number(e.target.value) })}
                />
                <input
                  className="input"
                  type="number"
                  title="Height (m)"
                  value={f.heightM}
                  onChange={(e) => updateFloor(idx, { heightM: Number(e.target.value) })}
                />
                <div className="pill mono" title="Floor area">
                  {Math.round(f.widthM * f.heightM)}m²
                </div>
                <button
                  className="btn sm danger"
                  type="button"
                  disabled={floors.length <= 1}
                  onClick={() => setFloors((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>

          <div className="card" style={{ marginBottom: 14, background: 'var(--bg)' }}>
            <div className="card-title">Building RF &amp; Routing Tuning (Auto-synced to User App)</div>
            <div className="grid-4">
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Snap Dist (m)</label>
                <input
                  className="input"
                  type="number"
                  step="0.5"
                  value={snapDistanceM}
                  onChange={(e) => setSnapDistanceM(Number(e.target.value))}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Min RSSI (dBm)</label>
                <input
                  className="input"
                  type="number"
                  value={snapRssiMin}
                  onChange={(e) => setSnapRssiMin(Number(e.target.value))}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Hysteresis (dB)</label>
                <input
                  className="input"
                  type="number"
                  value={hysteresisDb}
                  onChange={(e) => setHysteresisDb(Number(e.target.value))}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Floor Penalty (m)</label>
                <input
                  className="input"
                  type="number"
                  value={floorPenalty}
                  onChange={(e) => setFloorPenalty(Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="pill red" style={{ marginBottom: 10 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : isNew ? 'Create Building' : 'Save Building Config'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
