import React, { useEffect, useMemo, useState } from 'react';
import { Compass, Copy, Navigation, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { Building, Institution, RoutePreviewResult } from '../types';

interface Props {
  institution: Institution;
  building: Building;
  onNotify: (msg: string) => void;
}

export const DiscoveryPreviewTab: React.FC<Props> = ({ institution, building, onNotify }) => {
  const [payload, setPayload] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const [startId, setStartId] = useState(building.nodes?.[0]?.id || '');
  const [destId, setDestId] = useState(building.nodes?.[building.nodes.length - 1]?.id || '');
  const [strideM, setStrideM] = useState(0.7);
  const [routeResult, setRouteResult] = useState<RoutePreviewResult | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const nodeById = useMemo(
    () => new Map((building.nodes || []).map((n) => [n.id, n])),
    [building.nodes]
  );

  const discoverPath = `/api/public/discover?uuid=${institution.uuid}&major=${building.major}`;

  async function loadPayload() {
    setLoading(true);
    try {
      const data = await api.discoverByUuid(institution.uuid, building.major);
      setPayload(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Discovery query failed');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPayload();
    if (building.nodes?.length) {
      setStartId(building.nodes[0].id);
      setDestId(building.nodes[building.nodes.length - 1].id);
    }
    setRouteResult(null);
    setRouteError(null);
  }, [building.id, building.version, building.updatedAt]);

  async function runRoutePreview(e: React.FormEvent) {
    e.preventDefault();
    setRouteError(null);
    try {
      const res = await api.previewRoute(building.id, startId, destId, strideM);
      setRouteResult(res);
    } catch (err) {
      setRouteResult(null);
      setRouteError(err instanceof Error ? err.message : 'No route available');
    }
  }

  const jsonPreview = useMemo(() => JSON.stringify(payload, null, 2), [payload]);

  return (
    <div className="grid-2" style={{ alignItems: 'start' }}>
      {/* Left: Live Closure-Aware Route Simulator */}
      <div className="card">
        <div className="card-title">
          <span>
            <Navigation size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Blind User Route Simulator (Respects Live Closures)
          </span>
        </div>

        <form onSubmit={runRoutePreview}>
          <div className="field">
            <label>Start Location (Detected Beacon)</label>
            <select className="select" value={startId} onChange={(e) => setStartId(e.target.value)}>
              {(building.nodes || []).map((n) => (
                <option key={n.id} value={n.id}>
                  F{n.floor} · {n.name} {n.beaconMinor != null ? `[#${n.beaconMinor}]` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Destination</label>
              <select className="select" value={destId} onChange={(e) => setDestId(e.target.value)}>
                {(building.nodes || []).map((n) => (
                  <option key={n.id} value={n.id}>
                    F{n.floor} · {n.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>User Stride (m)</label>
              <input
                className="input"
                type="number"
                step="0.05"
                min="0.4"
                max="1.0"
                value={strideM}
                onChange={(e) => setStrideM(Number(e.target.value))}
              />
            </div>
          </div>
          <button className="btn primary" type="submit" disabled={!building.nodes?.length}>
            Compute Accessible Route
          </button>
        </form>

        {routeError && (
          <div className="pill red" style={{ marginTop: 12 }}>
            {routeError}
          </div>
        )}

        {routeResult && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <span className="pill green">{routeResult.totalSteps} steps</span>
              <span className="pill blue">{routeResult.totalMeters} m</span>
              <span className="pill">{routeResult.floorChanges} floor change(s)</span>
            </div>

            {routeResult.avoidedIncidents.length > 0 && (
              <div className="pill amber" style={{ marginBottom: 10, borderRadius: 8 }}>
                Active advisories applied: {routeResult.avoidedIncidents.join(', ')}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {routeResult.path.map((id, idx) => {
                const node = nodeById.get(id);
                return (
                  <div
                    key={`${id}-${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 10px',
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      borderRadius: 7,
                      fontSize: 12.5,
                    }}
                  >
                    <span className="pill mono">{idx + 1}</span>
                    <span style={{ fontWeight: 600 }}>
                      F{node?.floor ?? 1} · {node?.name || id}
                    </span>
                    <span style={{ color: 'var(--text-dim)', marginLeft: 'auto', fontSize: 11 }}>
                      {node?.type} {node?.beaconMinor != null ? `· #${node.beaconMinor}` : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Right: Auto-Config Discovery Payload */}
      <div className="card">
        <div className="card-title">
          <span>
            <Compass size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Android App Auto-Configuration Feed
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn sm" onClick={loadPayload} disabled={loading}>
              <RefreshCw size={12} /> Refresh
            </button>
            <button
              className="btn sm blue"
              onClick={() => {
                navigator.clipboard.writeText(jsonPreview);
                onNotify('Auto-config JSON copied.');
              }}
            >
              <Copy size={12} /> Copy
            </button>
          </div>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10 }}>
          When a blind student walks into <strong>{building.name}</strong> and detects iBeacon{' '}
          <span className="mono">{institution.uuid}</span> (Major {building.major}), the app fetches:
        </div>

        <div
          className="input mono"
          style={{ marginBottom: 10, fontSize: 11.5, background: '#090d14', overflowX: 'auto' }}
        >
          GET {discoverPath}
        </div>

        <pre className="code-block" style={{ maxHeight: 440 }}>
          {jsonPreview || 'Loading…'}
        </pre>
      </div>
    </div>
  );
};
