import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cloud,
  Database,
  HardDrive,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api';
import type { Building, BuildingAnalytics, HealthInfo, Institution, SosAlert } from '../types';

interface Props {
  institution: Institution;
  building: Building;
  liveTick: number;
  onNotify: (msg: string) => void;
}

export const CloudOpsTab: React.FC<Props> = ({ institution, building, liveTick, onNotify }) => {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [analytics, setAnalytics] = useState<BuildingAnalytics | null>(null);
  const [loading, setLoading] = useState(false);

  async function refreshAll() {
    setLoading(true);
    try {
      const [h, s, a] = await Promise.all([
        api.health(),
        api.listSosAlerts(building.id),
        api.getAnalytics(building.id),
      ]);
      setHealth(h);
      setAlerts(s.alerts);
      setAnalytics(a);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load cloud telemetry');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [building.id, liveTick]);

  async function updateSos(sosId: string, status: 'acknowledged' | 'resolved') {
    try {
      const res = await api.updateSosStatus(building.id, sosId, status);
      setAlerts((prev) => prev.map((a) => (a.id === sosId ? res.alert : a)));
      onNotify(`SOS alert marked ${status}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update SOS alert');
    }
  }

  async function handleSimulateSos() {
    const sampleNode = building.nodes?.[0];
    try {
      const res = await api.triggerDemoSos({
        uuid: institution.uuid,
        major: building.major,
        nodeId: sampleNode?.id || null,
        nodeName: sampleNode?.name || 'Main Lobby',
        floor: sampleNode?.floor ?? 1,
        nearbyBeacons: sampleNode?.beaconMinor != null
          ? [{ minor: sampleNode.beaconMinor, rssi: -61, distanceM: 1.26 }]
          : [],
        batteryPct: 48,
        note: 'Simulated mobile SOS test from portal',
      });
      setAlerts((prev) => [res.alert, ...prev]);
      onNotify('Cloud SOS alert triggered and logged.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to simulate SOS');
    }
  }

  const activeSosCount = alerts.filter((a) => a.status === 'active').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Cloud Infrastructure Health */}
      <div className="card">
        <div className="card-title">
          <span>
            <Cloud size={14} style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--blue)' }} />
            Cloud Infrastructure &amp; Runtime Status
          </span>
          <button className="btn sm" onClick={refreshAll} disabled={loading}>
            <RefreshCw size={12} /> Refresh
          </button>
        </div>

        <div className="grid-4">
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              <Database size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Database Engine
            </div>
            <div className="pill blue mono" style={{ marginTop: 6 }}>
              {health?.dbMode || 'checking…'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              <HardDrive size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Object Storage
            </div>
            <div className="pill blue mono" style={{ marginTop: 6 }}>
              {health?.storageMode || 'checking…'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Stateless Auth</div>
            <div className="pill green mono" style={{ marginTop: 6 }}>
              {health?.authMode || 'jwt-hs256'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Real-Time SSE Streams</div>
            <div className="pill gold mono" style={{ marginTop: 6 }}>
              {health ? `${health.activePublicStreams} app · ${health.activeAdminStreams} admin` : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* SOS Security Dispatch Console */}
      <div className="card">
        <div className="card-title">
          <span>
            <ShieldAlert size={14} style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--red)' }} />
            Cloud SOS Emergency Escalation Console ({activeSosCount} active)
          </span>
          <button className="btn sm danger" onClick={handleSimulateSos}>
            <AlertTriangle size={12} /> Test Cloud SOS
          </button>
        </div>

        {alerts.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
            No SOS alerts recorded for {building.name}. When a blind visitor triggers SOS in the
            mobile app, their floor, nearest node, and visible beacon RSSIs appear here immediately.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {alerts.map((a) => (
              <div
                key={a.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg)',
                  border: `1px solid ${
                    a.status === 'active' ? 'rgba(248, 113, 113, 0.6)' : 'var(--border)'
                  }`,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      className={`pill ${
                        a.status === 'resolved'
                          ? 'green'
                          : a.status === 'acknowledged'
                          ? 'amber'
                          : 'red'
                      }`}
                    >
                      {a.status.toUpperCase()}
                    </span>
                    <strong>
                      {a.locationName} {a.floor != null ? `(Floor ${a.floor})` : ''}
                    </strong>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {new Date(a.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
                    {a.note}
                    {a.batteryPct != null ? ` · Battery ${a.batteryPct}%` : ''}
                    {a.nearbyBeacons?.length
                      ? ` · Nearby Beacons: ${a.nearbyBeacons
                          .map((b) => `#${b.minor} (${b.rssi} dBm)`)
                          .join(', ')}`
                      : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {a.status === 'active' && (
                    <button className="btn sm" onClick={() => updateSos(a.id, 'acknowledged')}>
                      Acknowledge
                    </button>
                  )}
                  {a.status !== 'resolved' && (
                    <button className="btn sm primary" onClick={() => updateSos(a.id, 'resolved')}>
                      <CheckCircle2 size={12} /> Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Navigation & IoT Telemetry Analytics */}
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-title">
            <span>
              <BarChart3 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Navigation &amp; Off-Route Analytics
            </span>
          </div>

          <div className="grid-3" style={{ marginBottom: 14 }}>
            <div style={{ background: 'var(--bg)', padding: 10, borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Completed Walks</div>
              <div className="kpi-value" style={{ fontSize: 20 }}>
                {analytics?.totalNavigations ?? 0}
              </div>
            </div>
            <div style={{ background: 'var(--bg)', padding: 10, borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Off-Route Events</div>
              <div className="kpi-value" style={{ fontSize: 20, color: 'var(--amber)' }}>
                {analytics?.totalOffRoute ?? 0}
              </div>
            </div>
            <div style={{ background: 'var(--bg)', padding: 10, borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Telemetry Pings</div>
              <div className="kpi-value" style={{ fontSize: 20, color: 'var(--blue)' }}>
                {analytics?.totalEvents ?? 0}
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 6 }}>
                Top Destinations
              </div>
              {analytics?.topDestinations?.length ? (
                analytics.topDestinations.map((d) => (
                  <div
                    key={d.id}
                    style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '4px 0' }}
                  >
                    <span>{d.name}</span>
                    <span className="pill mono">{d.count}</span>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>No completed routes yet.</div>
              )}
            </div>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 6 }}>
                Off-Route Hotspots
              </div>
              {analytics?.hotspots?.length ? (
                analytics.hotspots.map((h) => (
                  <div
                    key={h.id}
                    style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '4px 0' }}
                  >
                    <span>{h.name}</span>
                    <span className="pill amber mono">{h.count}</span>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>No off-route hotspots.</div>
              )}
            </div>
          </div>
        </div>

        {/* Live Beacon Telemetry Health */}
        <div className="card">
          <div className="card-title">
            <span>
              <Activity size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Crowdsourced BLE Beacon Telemetry
            </span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Minor</th>
                  <th>Location</th>
                  <th>Pings</th>
                  <th>Avg RSSI</th>
                  <th>Health</th>
                </tr>
              </thead>
              <tbody>
                {(analytics?.beaconTelemetry || []).map((b) => (
                  <tr key={b.minor}>
                    <td className="mono">#{b.minor}</td>
                    <td>
                      F{b.floor} · {b.nodeName}
                    </td>
                    <td className="mono">{b.pings}</td>
                    <td className="mono">{b.avgRssi != null ? `${b.avgRssi} dBm` : '—'}</td>
                    <td>
                      <span
                        className={`pill ${
                          b.telemetryHealth === 'online'
                            ? 'green'
                            : b.telemetryHealth === 'weak'
                            ? 'amber'
                            : ''
                        }`}
                      >
                        {b.telemetryHealth}
                      </span>
                    </td>
                  </tr>
                ))}
                {!analytics?.beaconTelemetry?.length && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
                      No beacons mapped yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
