import React, { useEffect, useState } from 'react';
import {
  Building2,
  Copy,
  Map as MapIcon,
  Radio,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../api';
import type { Building, Institution } from '../types';

interface Props {
  institution: Institution;
  building: Building;
  onInstitutionUpdated: (inst: Institution) => void;
  onEditBuilding: () => void;
  onOpenFloorMapping: () => void;
  onOpenBeaconScan: () => void;
  onNotify: (msg: string) => void;
}

const VENUE_CATEGORIES = [
  'Hospital / Medical Center',
  'Shopping Mall / Retail',
  'Airport / Metro / Transit Hub',
  'University / School',
  'Corporate Office / Tech Park',
  'Museum / Cultural Center',
  'Government / Civic Building',
  'Hotel / Convention Center',
  'Other Public Venue',
];

export const OverviewTab: React.FC<Props> = ({
  institution,
  building,
  onInstitutionUpdated,
  onEditBuilding,
  onOpenFloorMapping,
  onOpenBeaconScan,
  onNotify,
}) => {
  const [name, setName] = useState(institution.name);
  const [category, setCategory] = useState(institution.category);
  const [city, setCity] = useState(institution.city);
  const [address, setAddress] = useState(institution.address);
  const [emergencyPhone, setEmergencyPhone] = useState(institution.emergencyPhone);
  const [uuid, setUuid] = useState(institution.uuid);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(institution.name);
    setCategory(institution.category);
    setCity(institution.city);
    setAddress(institution.address);
    setEmergencyPhone(institution.emergencyPhone);
    setUuid(institution.uuid);
  }, [institution]);

  const totalAreaSqM = (building.floors || []).reduce(
    (sum, f) => sum + Number(f.areaSqM || f.widthM * f.heightM || 0),
    0
  );
  const activeAlerts = (building.incidents || []).filter((i) => i.status === 'active').length;

  async function saveInstituteProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateInstitute({
        name,
        category,
        city,
        address,
        emergencyPhone,
        uuid,
      });
      onInstitutionUpdated(res.institution);
      onNotify('Institute configuration updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* KPI Summary */}
      <div className="grid-4">
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Configured Floors
          </div>
          <div className="kpi-value">{building.floors?.length || 0}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 4 }}>
            {Math.round(totalAreaSqM).toLocaleString()} m² total mapped area
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Locations &amp; Paths
          </div>
          <div className="kpi-value">{building.nodes?.length || 0}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 4 }}>
            {building.edges?.length || 0} walkable connections
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            BLE Beacons Placed
          </div>
          <div className="kpi-value" style={{ color: 'var(--accent)' }}>
            {building.beacons?.length || 0}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 4 }}>
            Major {building.major} · RSSI ≥ {building.rfConfig?.snapRssiMin ?? -75} dBm
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-dim)', textTransform: 'uppercase' }}>
            Live Status
          </div>
          <div
            className="kpi-value"
            style={{ color: activeAlerts > 0 ? 'var(--red)' : 'var(--green)' }}
          >
            {activeAlerts > 0 ? `${activeAlerts} Alert(s)` : 'Clear'}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 4 }}>
            Config v{building.version || 1}
          </div>
        </div>
      </div>

      {/* Quick Start Actions */}
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Next Step for {building.name}</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 2 }}>
            Upload your floor plans, stand at each spot to scan nearby BLE beacons, and pin their
            coordinates on the map.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" onClick={onEditBuilding}>
            <SlidersHorizontal size={13} /> Edit Floors &amp; RF Tuning
          </button>
          <button className="btn blue" onClick={onOpenFloorMapping}>
            <MapIcon size={13} /> Open Floor Mapping
          </button>
          <button className="btn primary" onClick={onOpenBeaconScan}>
            <Radio size={13} /> Scan &amp; Place Beacon
          </button>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* Left: Institute Configuration Form */}
        <form className="card" onSubmit={saveInstituteProfile}>
          <div className="card-title">
            <span>Current Institute Configuration</span>
            <span className="pill mono">{institution.contactEmail}</span>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Organization Name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Venue Category</label>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                {VENUE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>City</label>
              <input className="input" value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
            <div className="field">
              <label>SOS / Helpdesk Phone</label>
              <input
                className="input"
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label>Address</label>
            <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>

          <div className="field">
            <label>Shared iBeacon UUID (Auto-Discovery Identifier)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input mono"
                value={uuid}
                onChange={(e) => setUuid(e.target.value)}
                required
              />
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  navigator.clipboard.writeText(uuid);
                  onNotify('UUID copied.');
                }}
                title="Copy UUID"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                className="btn sm"
                onClick={() => setUuid(crypto.randomUUID().toUpperCase())}
                title="Regenerate UUID"
              >
                <RefreshCw size={12} />
              </button>
            </div>
          </div>

          <button className="btn primary" type="submit" disabled={saving}>
            <Save size={13} /> {saving ? 'Saving…' : 'Save Institute Configuration'}
          </button>
        </form>

        {/* Right: Current Building Floors & RF Parameters */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card">
            <div className="card-title">
              <span>
                <Building2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {building.name} — Floor Configuration
              </span>
              <button className="btn sm" onClick={onEditBuilding}>
                Edit Floors
              </button>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Floor</th>
                    <th>Dimensions</th>
                    <th>Area</th>
                    <th>Floor Plan</th>
                    <th>Beacons</th>
                  </tr>
                </thead>
                <tbody>
                  {(building.floors || []).map((f) => {
                    const count = (building.nodes || []).filter(
                      (n) => Number(n.floor ?? 1) === f.floorNumber && n.beaconMinor != null
                    ).length;
                    return (
                      <tr key={f.floorNumber}>
                        <td>
                          <strong>F{f.floorNumber}</strong>{' '}
                          <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{f.label}</span>
                        </td>
                        <td className="mono">
                          {f.widthM}m × {f.heightM}m
                        </td>
                        <td className="mono">{Math.round(f.areaSqM || f.widthM * f.heightM)} m²</td>
                        <td>
                          <span className={`pill ${f.imageUrl ? 'green' : ''}`}>
                            {f.imageUrl ? 'Uploaded' : 'Blank Grid'}
                          </span>
                        </td>
                        <td className="mono">{count}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>Mobile Positioning &amp; Routing Config</span>
              <span className="pill mono">Synced via Discovery API</span>
            </div>
            <div className="grid-4">
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Snap Dist</div>
                <div className="mono" style={{ fontWeight: 700, marginTop: 2 }}>
                  {building.rfConfig?.snapDistanceM ?? 3.0} m
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Min RSSI</div>
                <div className="mono" style={{ fontWeight: 700, marginTop: 2 }}>
                  {building.rfConfig?.snapRssiMin ?? -75} dBm
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Hysteresis</div>
                <div className="mono" style={{ fontWeight: 700, marginTop: 2 }}>
                  {building.rfConfig?.hysteresisDb ?? 6} dB
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Floor Penalty</div>
                <div className="mono" style={{ fontWeight: 700, marginTop: 2 }}>
                  {building.rfConfig?.floorTransitionPenaltyM ?? 25} m
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
