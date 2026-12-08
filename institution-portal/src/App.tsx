import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  Cloud,
  Compass,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Plus,
  Radio,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import type { Building, Institution } from './types';
import { AuthScreen } from './components/AuthScreen';
import { BuildingModal } from './components/BuildingModal';
import { OverviewTab } from './components/OverviewTab';
import { MapStudioTab } from './components/MapStudioTab';
import { BeaconRegistryTab } from './components/BeaconRegistryTab';
import { LiveStatusTab } from './components/LiveStatusTab';
import { DiscoveryPreviewTab } from './components/DiscoveryPreviewTab';
import { CloudOpsTab } from './components/CloudOpsTab';

type TabKey = 'overview' | 'studio' | 'beacons' | 'status' | 'cloud' | 'discover';

export const App: React.FC = () => {
  const [institution, setInstitution] = useState<Institution | null>(null);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('');
  const [tab, setTab] = useState<TabKey>('overview');
  const [checkingSession, setCheckingSession] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [openScannerSignal, setOpenScannerSignal] = useState(0);
  const [liveTick, setLiveTick] = useState(0);

  const [buildingModal, setBuildingModal] = useState<{ open: boolean; building: Building | null }>({
    open: false,
    building: null,
  });

  function notify(msg: string) {
    setToast(msg);
  }

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingSession(false);
      return;
    }
    api
      .me()
      .then((res) => {
        setInstitution(res.institution);
        setSelectedBuildingId(res.institution.buildings[0]?.id || '');
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setCheckingSession(false));
  }, []);

  // Subscribe to real-time SSE stream for SOS alerts and telemetry updates
  useEffect(() => {
    if (!institution) return;
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('sos_alert', (evt) => {
      try {
        const alert = JSON.parse((evt as MessageEvent).data);
        setLiveTick((n) => n + 1);
        notify(`EMERGENCY SOS: ${alert.locationName} (Floor ${alert.floor ?? '?'})`);
      } catch {
        setLiveTick((n) => n + 1);
      }
    });
    es.addEventListener('sos_updated', () => setLiveTick((n) => n + 1));
    es.addEventListener('telemetry_update', () => setLiveTick((n) => n + 1));
    return () => es.close();
  }, [institution?.id]);

  const activeBuilding = useMemo(
    () => institution?.buildings.find((b) => b.id === selectedBuildingId) || null,
    [institution, selectedBuildingId]
  );

  function handleBuildingUpdated(updated: Building) {
    setInstitution((prev) => {
      if (!prev) return prev;
      const exists = prev.buildings.some((b) => b.id === updated.id);
      return {
        ...prev,
        buildings: exists
          ? prev.buildings.map((b) => (b.id === updated.id ? updated : b))
          : [...prev.buildings, updated],
      };
    });
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setInstitution(null);
    setSelectedBuildingId('');
    setTab('overview');
  }

  const activeIncidentsCount = useMemo(
    () => (activeBuilding?.incidents || []).filter((i) => i.status === 'active').length,
    [activeBuilding]
  );

  if (checkingSession) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--text-dim)' }}>
        Restoring institute session…
      </div>
    );
  }

  if (!institution) {
    return (
      <AuthScreen
        onAuthenticated={(inst) => {
          setInstitution(inst);
          setSelectedBuildingId(inst.buildings[0]?.id || '');
          setTab('overview');
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-badge">
            <Compass size={18} />
          </div>
          <div>
            <h1>NavGuide Portal</h1>
            <p>Cloud Indoor Ops</p>
          </div>
        </div>

        <div className="sidebar-scroll">
          <div className="inst-card active" style={{ cursor: 'default' }}>
            <div className="inst-title">{institution.name}</div>
            <div className="inst-meta">
              <span>{institution.category}</span>
              {institution.city && <span>{institution.city}</span>}
            </div>
          </div>

          <div className="sidebar-section-head">
            <span>Buildings ({institution.buildings.length})</span>
            <button
              className="btn sm primary"
              onClick={() => setBuildingModal({ open: true, building: null })}
            >
              <Plus size={12} /> Add
            </button>
          </div>

          {institution.buildings.map((b) => (
            <button
              key={b.id}
              className={`bldg-item ${b.id === activeBuilding?.id ? 'active' : ''}`}
              onClick={() => setSelectedBuildingId(b.id)}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>{b.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                  Major {b.major} · {b.floors?.length || 1} floor(s) · {b.beacons?.length || 0} beacons
                </div>
              </div>
              <Building2 size={14} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
            </button>
          ))}
        </div>

        <div className="sidebar-footer">
          <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 3 }}>
            Auto-Discovery UUID
          </div>
          <div className="mono" style={{ fontSize: 10.5, wordBreak: 'break-all', marginBottom: 8 }}>
            {institution.uuid}
          </div>
          <button className="btn sm" style={{ width: '100%' }} onClick={handleSignOut}>
            <LogOut size={12} /> Sign Out ({institution.contactEmail})
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="main-area">
        {!activeBuilding ? (
          <div style={{ padding: 32 }}>
            <h2>No buildings configured yet</h2>
            <button
              className="btn primary"
              onClick={() => setBuildingModal({ open: true, building: null })}
            >
              <Plus size={14} /> Add First Building
            </button>
          </div>
        ) : (
          <>
            {/* Topbar */}
            <header className="topbar">
              <div className="topbar-title">
                <h2>
                  {activeBuilding.name}
                  <span className="pill blue mono">Major {activeBuilding.major}</span>
                  <span className="pill">v{activeBuilding.version || 1}</span>
                </h2>
                <div className="topbar-sub">
                  <span>{institution.name}</span>
                  <span>•</span>
                  <span>{activeBuilding.floors?.length || 0} floors</span>
                  <span>•</span>
                  <span>{activeBuilding.nodes?.length || 0} nodes</span>
                  <span>•</span>
                  <span>{activeBuilding.beacons?.length || 0} BLE beacons</span>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className={`pill ${activeIncidentsCount ? 'red' : 'green'}`}>
                  {activeIncidentsCount
                    ? `${activeIncidentsCount} Active Closure(s)`
                    : 'All Facilities Clear'}
                </span>
                <button
                  className="btn primary"
                  onClick={() => {
                    setTab('studio');
                    setOpenScannerSignal((n) => n + 1);
                  }}
                >
                  <Radio size={13} /> Scan &amp; Place Beacon
                </button>
                <button
                  className="btn"
                  onClick={() => setBuildingModal({ open: true, building: activeBuilding })}
                >
                  <SlidersHorizontal size={13} /> Building &amp; Floors
                </button>
              </div>
            </header>

            {/* Navigation Tabs */}
            <nav className="tabs" style={{ overflowX: 'auto' }}>
              <button
                className={`tab-btn ${tab === 'overview' ? 'active' : ''}`}
                onClick={() => setTab('overview')}
              >
                <LayoutDashboard size={14} /> Current Configuration
              </button>
              <button
                className={`tab-btn ${tab === 'studio' ? 'active' : ''}`}
                onClick={() => setTab('studio')}
              >
                <MapIcon size={14} /> Floor Mapping &amp; Scan
              </button>
              <button
                className={`tab-btn ${tab === 'beacons' ? 'active' : ''}`}
                onClick={() => setTab('beacons')}
              >
                <Radio size={14} /> BLE Beacons ({activeBuilding.beacons?.length || 0})
              </button>
              <button
                className={`tab-btn ${tab === 'status' ? 'active' : ''}`}
                onClick={() => setTab('status')}
              >
                <Activity size={14} /> Live Facility Status
                {activeIncidentsCount > 0 && (
                  <span className="pill red" style={{ padding: '1px 6px' }}>
                    {activeIncidentsCount}
                  </span>
                )}
              </button>
              <button
                className={`tab-btn ${tab === 'cloud' ? 'active' : ''}`}
                onClick={() => setTab('cloud')}
              >
                <Cloud size={14} /> Cloud Ops, SOS &amp; Telemetry
              </button>
              <button
                className={`tab-btn ${tab === 'discover' ? 'active' : ''}`}
                onClick={() => setTab('discover')}
              >
                <Settings2 size={14} /> User App Auto-Config
              </button>
            </nav>

            {/* Tab Content */}
            <section className="tab-body">
              {tab === 'overview' && (
                <OverviewTab
                  institution={institution}
                  building={activeBuilding}
                  onInstitutionUpdated={(updated) => setInstitution(updated)}
                  onEditBuilding={() => setBuildingModal({ open: true, building: activeBuilding })}
                  onOpenFloorMapping={() => setTab('studio')}
                  onOpenBeaconScan={() => {
                    setTab('studio');
                    setOpenScannerSignal((n) => n + 1);
                  }}
                  onNotify={notify}
                />
              )}
              {tab === 'studio' && (
                <MapStudioTab
                  institution={institution}
                  building={activeBuilding}
                  openScannerSignal={openScannerSignal}
                  onBuildingUpdated={handleBuildingUpdated}
                  onNotify={notify}
                />
              )}
              {tab === 'beacons' && (
                <BeaconRegistryTab
                  institution={institution}
                  building={activeBuilding}
                  onBuildingUpdated={handleBuildingUpdated}
                  onNotify={notify}
                />
              )}
              {tab === 'status' && (
                <LiveStatusTab
                  building={activeBuilding}
                  onBuildingUpdated={handleBuildingUpdated}
                  onNotify={notify}
                />
              )}
              {tab === 'cloud' && (
                <CloudOpsTab
                  institution={institution}
                  building={activeBuilding}
                  liveTick={liveTick}
                  onNotify={notify}
                />
              )}
              {tab === 'discover' && (
                <DiscoveryPreviewTab
                  institution={institution}
                  building={activeBuilding}
                  onNotify={notify}
                />
              )}
            </section>
          </>
        )}
      </main>

      {buildingModal.open && (
        <BuildingModal
          building={buildingModal.building}
          onClose={() => setBuildingModal({ open: false, building: null })}
          onSaved={(saved, isNew) => {
            setBuildingModal({ open: false, building: null });
            handleBuildingUpdated(saved);
            if (isNew) setSelectedBuildingId(saved.id);
            notify(isNew ? `Created building "${saved.name}".` : `Updated "${saved.name}".`);
          }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
