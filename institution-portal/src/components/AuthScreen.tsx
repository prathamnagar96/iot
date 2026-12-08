import React, { useState } from 'react';
import { Building2, Compass, LogIn, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { Institution } from '../types';

interface Props {
  onAuthenticated: (institution: Institution) => void;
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

export const AuthScreen: React.FC<Props> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register state
  const [name, setName] = useState('');
  const [category, setCategory] = useState(VENUE_CATEGORIES[0]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [uuid, setUuid] = useState(() => crypto.randomUUID().toUpperCase());
  const [initialBuildingName, setInitialBuildingName] = useState('Main Building');
  const [widthM, setWidthM] = useState(50);
  const [heightM, setHeightM] = useState(35);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(loginEmail, loginPassword);
      setStoredToken(res.token);
      onAuthenticated(res.institution);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.register({
        name,
        category,
        email,
        password,
        city,
        address,
        emergencyPhone,
        uuid,
        initialBuildingName,
        widthM: Number(widthM),
        heightM: Number(heightM),
        pxPerM: 20,
      });
      setStoredToken(res.token);
      onAuthenticated(res.institution);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: 'minmax(320px, 480px) minmax(360px, 560px)',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 36,
        padding: '32px 24px',
        background: 'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.08), transparent 45%), var(--bg)',
      }}
    >
      {/* Left Hero */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-badge" style={{ width: 44, height: 44 }}>
            <Compass size={22} />
          </div>
          <div>
            <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
              NavGuide Institution Portal
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>
              Universal Indoor Accessibility &amp; BLE Operations Platform
            </div>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.65, color: '#cbd5e1' }}>
          Onboard any building—hospitals, transit stations, shopping malls, campuses, offices, or
          civic venues—and make it instantly navigable for visually impaired visitors using the
          NavGuide mobile app.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="card" style={{ padding: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 3 }}>
              1. Register Your Organization &amp; Floors
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
              Set building dimensions, upload floor plans, and get a dedicated iBeacon UUID for
              automatic mobile discovery.
            </div>
          </div>
          <div className="card" style={{ padding: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 3 }}>
              2. Stand, Scan &amp; Pin BLE Beacons
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
              Scan nearby BLE beacons right at each physical spot and set their exact location on
              your floor map.
            </div>
          </div>
          <div className="card" style={{ padding: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 3 }}>
              3. Publish Live Facility Status
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
              Mark broken elevators or blocked corridors in real time so blind visitors are routed
              around them automatically.
            </div>
          </div>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="card" style={{ padding: 24, borderColor: 'var(--border-bright)' }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
          <button
            type="button"
            className={`btn ${mode === 'register' ? 'primary' : ''}`}
            style={{ flex: 1, padding: '10px 12px' }}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            <UserPlus size={14} /> Register Institute
          </button>
          <button
            type="button"
            className={`btn ${mode === 'login' ? 'primary' : ''}`}
            style={{ flex: 1, padding: '10px 12px' }}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            <LogIn size={14} /> Sign In
          </button>
        </div>

        {mode === 'login' ? (
          <form onSubmit={handleLogin}>
            <div className="field">
              <label>Admin Email</label>
              <input
                className="input"
                type="email"
                required
                placeholder="admin@organization.org"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Password</label>
              <input
                className="input"
                type="password"
                required
                placeholder="Enter password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
              />
            </div>

            {error && (
              <div className="pill red" style={{ marginBottom: 12, width: '100%' }}>
                {error}
              </div>
            )}

            <button className="btn primary" style={{ width: '100%', padding: 11 }} disabled={loading}>
              <ShieldCheck size={15} /> {loading ? 'Signing In…' : 'Sign In to Portal'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister}>
            <div className="grid-2">
              <div className="field">
                <label>Organization / Venue Name *</label>
                <input
                  className="input"
                  required
                  placeholder="e.g. City General Hospital"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Venue Category</label>
                <select
                  className="select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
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
                <label>Admin Email *</label>
                <input
                  className="input"
                  type="email"
                  required
                  placeholder="ops@venue.org"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Password * (min 6 chars)</label>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={6}
                  placeholder="Create password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>City</label>
                <input
                  className="input"
                  placeholder="e.g. Bengaluru"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Helpdesk / SOS Phone</label>
                <input
                  className="input"
                  placeholder="+91XXXXXXXXXX"
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>Address</label>
              <input
                className="input"
                placeholder="Street address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Dedicated iBeacon UUID (Auto-discovered by NavGuide App)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  required
                  value={uuid}
                  onChange={(e) => setUuid(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => setUuid(crypto.randomUUID().toUpperCase())}
                >
                  <RefreshCw size={13} />
                </button>
              </div>
            </div>

            <div className="card" style={{ background: 'var(--bg)', marginBottom: 14, padding: 12 }}>
              <div className="card-title" style={{ marginBottom: 8 }}>
                <span>
                  <Building2 size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  First Building Setup
                </span>
                <span className="pill mono">{(widthM || 0) * (heightM || 0)} m²</span>
              </div>
              <div className="grid-3">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Building Name</label>
                  <input
                    className="input"
                    value={initialBuildingName}
                    onChange={(e) => setInitialBuildingName(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Width (m)</label>
                  <input
                    className="input"
                    type="number"
                    min={10}
                    value={widthM}
                    onChange={(e) => setWidthM(Number(e.target.value))}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Depth (m)</label>
                  <input
                    className="input"
                    type="number"
                    min={10}
                    value={heightM}
                    onChange={(e) => setHeightM(Number(e.target.value))}
                  />
                </div>
              </div>
            </div>

            {error && (
              <div className="pill red" style={{ marginBottom: 12, width: '100%' }}>
                {error}
              </div>
            )}

            <button className="btn primary" style={{ width: '100%', padding: 11 }} disabled={loading}>
              {loading ? 'Creating Portal Workspace…' : 'Create Institute & Open Portal'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
