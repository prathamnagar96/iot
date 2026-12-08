import React, { useMemo, useState } from 'react';
import { Activity, AlertOctagon, CheckCircle2, Plus, ShieldAlert } from 'lucide-react';
import { api } from '../api';
import type { Building, FacilityIncident } from '../types';

interface Props {
  building: Building;
  onBuildingUpdated: (b: Building) => void;
  onNotify: (msg: string) => void;
}

export const LiveStatusTab: React.FC<Props> = ({ building, onBuildingUpdated, onNotify }) => {
  const [targetType, setTargetType] = useState<'node' | 'edge'>('node');
  const [targetId, setTargetId] = useState(building.nodes?.[0]?.id || '');
  const [edgeIdx, setEdgeIdx] = useState(0);
  const [severity, setSeverity] = useState<'closed' | 'caution'>('closed');
  const [penaltyM, setPenaltyM] = useState(30);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const nodeById = useMemo(
    () => new Map((building.nodes || []).map((n) => [n.id, n])),
    [building.nodes]
  );

  const incidents = building.incidents || [];
  const activeIncidents = incidents.filter((i) => i.status === 'active');
  const resolvedIncidents = incidents.filter((i) => i.status === 'resolved');

  const keyFacilities = useMemo(
    () =>
      (building.nodes || []).filter(
        (n) => n.type === 'elevator' || n.type === 'stairs' || n.type === 'entrance' || n.type === 'exit'
      ),
    [building.nodes]
  );

  function isNodeClosed(nodeId: string): FacilityIncident | undefined {
    return activeIncidents.find((i) => i.targetType === 'node' && i.targetId === nodeId);
  }

  async function quickToggleNode(nodeId: string, nodeName: string) {
    const existing = isNodeClosed(nodeId);
    try {
      if (existing) {
        const res = await api.toggleIncidentStatus(building.id, existing.id, 'resolved');
        onBuildingUpdated(res.building);
        onNotify(`Re-opened "${nodeName}".`);
      } else {
        const res = await api.createIncident(building.id, {
          title: `${nodeName} out of service`,
          description: 'Marked closed from Live Facility Operations.',
          targetType: 'node',
          targetId: nodeId,
          severity: 'closed',
        });
        onBuildingUpdated(res.building);
        onNotify(`Marked "${nodeName}" closed — NavGuide routes will avoid it.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed');
    }
  }

  async function handleCreateIncident(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const edge = (building.edges || [])[edgeIdx];
      const res = await api.createIncident(building.id, {
        title: title.trim(),
        description: description.trim(),
        targetType,
        targetId: targetType === 'node' ? targetId : null,
        fromId: targetType === 'edge' && edge ? edge.from : null,
        toId: targetType === 'edge' && edge ? edge.to : null,
        severity,
        penaltyM: Number(penaltyM),
      });
      onBuildingUpdated(res.building);
      setTitle('');
      setDescription('');
      onNotify('Live facility alert published.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish incident');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleIncident(inc: FacilityIncident) {
    try {
      const nextStatus = inc.status === 'active' ? 'resolved' : 'active';
      const res = await api.toggleIncidentStatus(building.id, inc.id, nextStatus);
      onBuildingUpdated(res.building);
      onNotify(`Incident marked ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update incident');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="grid-2">
        {/* Quick Elevator / Stairs / Access Toggles */}
        <div className="card">
          <div className="card-title">
            <span>
              <Activity size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Elevators, Staircases &amp; Entrances (Quick Toggle)
            </span>
            <span className="pill">{keyFacilities.length} access points</span>
          </div>
          <div style={{ maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {keyFacilities.map((n) => {
              const closed = isNodeClosed(n.id);
              return (
                <div
                  key={n.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    background: 'var(--bg)',
                    border: `1px solid ${closed ? 'rgba(248,113,113,0.45)' : 'var(--border)'}`,
                    borderRadius: 8,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      F{n.floor} · {n.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {n.type} {n.beaconMinor != null ? `· Beacon #${n.beaconMinor}` : ''}
                    </div>
                  </div>
                  <button
                    className={`btn sm ${closed ? 'danger' : ''}`}
                    onClick={() => quickToggleNode(n.id, `F${n.floor} ${n.name}`)}
                  >
                    {closed ? 'Closed (Click to Reopen)' : 'Operational'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Publish New Corridor / Facility Incident */}
        <form className="card" onSubmit={handleCreateIncident}>
          <div className="card-title">
            <span>
              <ShieldAlert size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Publish Live Hazard / Closure
            </span>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Affect Target</label>
              <select
                className="select"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as 'node' | 'edge')}
              >
                <option value="node">Node / Room / Lift</option>
                <option value="edge">Corridor / Path Segment</option>
              </select>
            </div>
            <div className="field">
              <label>Severity</label>
              <select
                className="select"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as 'closed' | 'caution')}
              >
                <option value="closed">Closed (Block routing)</option>
                <option value="caution">Caution (Add detour penalty)</option>
              </select>
            </div>
          </div>

          {targetType === 'node' ? (
            <div className="field">
              <label>Target Location Node</label>
              <select className="select" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                {(building.nodes || []).map((n) => (
                  <option key={n.id} value={n.id}>
                    F{n.floor} · {n.name} ({n.type})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid-2">
              <div className="field">
                <label>Corridor Segment</label>
                <select
                  className="select"
                  value={edgeIdx}
                  onChange={(e) => setEdgeIdx(Number(e.target.value))}
                >
                  {(building.edges || []).map((ed, i) => {
                    const a = nodeById.get(ed.from);
                    const b = nodeById.get(ed.to);
                    return (
                      <option key={i} value={i}>
                        F{a?.floor ?? 1}: {a?.name || ed.from} ↔ {b?.name || ed.to} ({ed.m}m)
                      </option>
                    );
                  })}
                </select>
              </div>
              {severity === 'caution' && (
                <div className="field">
                  <label>Detour Penalty (meters)</label>
                  <input
                    className="input"
                    type="number"
                    min={5}
                    value={penaltyM}
                    onChange={(e) => setPenaltyM(Number(e.target.value))}
                  />
                </div>
              )}
            </div>
          )}

          <div className="field">
            <label>Alert Title *</label>
            <input
              className="input"
              required
              placeholder="e.g. Wet floor near Staircase 2 / Lift under maintenance"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Spoken / Responder Details</label>
            <input
              className="input"
              placeholder="Optional note spoken or shown in live status feed"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <button className="btn primary" type="submit" disabled={submitting}>
            <Plus size={14} /> {submitting ? 'Publishing…' : 'Publish Live Alert'}
          </button>
        </form>
      </div>

      {/* Active & Resolved Incidents */}
      <div className="card">
        <div className="card-title">
          <span>Active Live Advisories ({activeIncidents.length})</span>
          <span className="pill">{resolvedIncidents.length} resolved</span>
        </div>

        {incidents.length === 0 ? (
          <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>
            All corridors, elevators, and staircases are currently clear and operational.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {incidents.map((inc) => (
              <div
                key={inc.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  opacity: inc.status === 'resolved' ? 0.6 : 1,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className={`pill ${
                        inc.status === 'resolved' ? 'green' : inc.severity === 'closed' ? 'red' : 'amber'
                      }`}
                    >
                      {inc.status === 'resolved' ? (
                        <CheckCircle2 size={11} />
                      ) : (
                        <AlertOctagon size={11} />
                      )}
                      {inc.status === 'resolved' ? 'Resolved' : inc.severity.toUpperCase()}
                    </span>
                    <strong>{inc.title}</strong>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
                    {inc.targetType === 'node'
                      ? `Node: ${nodeById.get(inc.targetId || '')?.name || inc.targetId}`
                      : `Corridor: ${nodeById.get(inc.fromId || '')?.name || inc.fromId} ↔ ${
                          nodeById.get(inc.toId || '')?.name || inc.toId
                        }`}
                    {inc.description ? ` — ${inc.description}` : ''}
                  </div>
                </div>
                <button className="btn sm" onClick={() => toggleIncident(inc)}>
                  {inc.status === 'active' ? 'Mark Resolved' : 'Reopen'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
