import type {
  AuditResult,
  BeaconRecord,
  Building,
  BuildingAnalytics,
  FacilityIncident,
  FloorConfig,
  HealthInfo,
  Institution,
  MapEdge,
  MapNode,
  RfConfig,
  RoutePreviewResult,
  ScanReading,
  SosAlert,
} from './types';

const TOKEN_KEY = 'navguide_portal_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth
  register: (payload: {
    name: string;
    category: string;
    city: string;
    address: string;
    email: string;
    password: string;
    emergencyPhone: string;
    uuid?: string;
    initialBuildingName?: string;
    widthM?: number;
    heightM?: number;
    pxPerM?: number;
  }) =>
    request<{ token: string; institution: Institution }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; institution: Institution }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ institution: Institution }>('/api/auth/me'),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Institute Config
  updateInstitute: (payload: Partial<Institution>) =>
    request<{ institution: Institution }>('/api/institute', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Buildings & Floors
  createBuilding: (payload: {
    name: string;
    major?: number;
    widthM: number;
    heightM: number;
    pxPerM: number;
    floors: Partial<FloorConfig>[];
    rfConfig?: Partial<RfConfig>;
  }) =>
    request<{ building: Building }>('/api/buildings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBuilding: (buildingId: string, payload: Partial<Building>) =>
    request<{ building: Building }>(`/api/buildings/${buildingId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  uploadFloorImage: (buildingId: string, floorNum: number, dataUrl: string) =>
    request<{ imageUrl: string; floor: FloorConfig; building: Building }>(
      `/api/buildings/${buildingId}/floors/${floorNum}/image`,
      {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      }
    ),

  clearFloorImage: (buildingId: string, floorNum: number) =>
    request<{ building: Building }>(`/api/buildings/${buildingId}/floors/${floorNum}/image`, {
      method: 'DELETE',
    }),

  // Map & Beacons
  saveMap: (
    buildingId: string,
    payload: { nodes: MapNode[]; edges: MapEdge[]; floors?: FloorConfig[]; beacons?: BeaconRecord[] }
  ) =>
    request<{ building: Building; audit: AuditResult }>(`/api/buildings/${buildingId}/map`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  saveBeacons: (buildingId: string, beacons: BeaconRecord[]) =>
    request<{ beacons: BeaconRecord[]; building: Building }>(`/api/buildings/${buildingId}/beacons`, {
      method: 'PUT',
      body: JSON.stringify({ beacons }),
    }),

  importMapDoc: (buildingId: string, mapDoc: unknown) =>
    request<{ building: Building; audit: AuditResult }>(`/api/buildings/${buildingId}/import-mapdoc`, {
      method: 'POST',
      body: JSON.stringify({ mapDoc }),
    }),

  exportMapDocJson: (buildingId: string) =>
    request<unknown>(`/api/buildings/${buildingId}/export-mapdoc`),

  validateBuilding: (buildingId: string) =>
    request<AuditResult>(`/api/buildings/${buildingId}/validate`),

  getEsp32Sketch: (buildingId: string, minor: number) =>
    request<{ sketch: string }>(`/api/buildings/${buildingId}/beacons/${minor}/esp32`),

  // Live BLE Scan Bridge
  postScanPing: (
    buildingId: string,
    readings: Array<{
      uuid?: string;
      major?: number;
      minor: number;
      rssi: number;
      txPower?: number;
      macAddress?: string;
      hardwareType?: string;
      source?: string;
    }>
  ) =>
    request<{ accepted: number }>(`/api/buildings/${buildingId}/scan-ping`, {
      method: 'POST',
      body: JSON.stringify({ readings }),
    }),

  getScanFeed: (buildingId: string) =>
    request<{ readings: ScanReading[] }>(`/api/buildings/${buildingId}/scan-feed`),

  // Live Facility Status & Route Simulation
  createIncident: (
    buildingId: string,
    payload: {
      title: string;
      description: string;
      targetType: 'node' | 'edge';
      targetId?: string | null;
      fromId?: string | null;
      toId?: string | null;
      severity: 'closed' | 'caution';
      penaltyM?: number;
    }
  ) =>
    request<{ incident: FacilityIncident; building: Building }>(`/api/buildings/${buildingId}/incidents`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleIncidentStatus: (buildingId: string, incidentId: string, status: 'active' | 'resolved') =>
    request<{ incident: FacilityIncident; building: Building }>(
      `/api/buildings/${buildingId}/incidents/${incidentId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),

  previewRoute: (buildingId: string, startId: string, destId: string, strideM = 0.7) =>
    request<RoutePreviewResult>(`/api/buildings/${buildingId}/route-preview`, {
      method: 'POST',
      body: JSON.stringify({ startId, destId, strideM }),
    }),

  // Public Discovery
  discoverByUuid: (uuid: string, major?: number) =>
    request<unknown>(
      `/api/public/discover?uuid=${encodeURIComponent(uuid)}${major !== undefined ? `&major=${major}` : ''}`
    ),

  // Cloud Health, SOS & Telemetry Analytics
  health: () => request<HealthInfo>('/api/health'),

  listSosAlerts: (buildingId: string) =>
    request<{ alerts: SosAlert[] }>(`/api/buildings/${buildingId}/sos`),

  updateSosStatus: (buildingId: string, sosId: string, status: 'active' | 'acknowledged' | 'resolved') =>
    request<{ alert: SosAlert }>(`/api/buildings/${buildingId}/sos/${sosId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getAnalytics: (buildingId: string) =>
    request<BuildingAnalytics>(`/api/buildings/${buildingId}/analytics`),

  triggerDemoSos: (payload: {
    uuid: string;
    major: number;
    nodeId?: string | null;
    nodeName?: string;
    floor?: number;
    nearbyBeacons?: Array<{ minor: number; rssi: number; distanceM?: number }>;
    batteryPct?: number;
    note?: string;
  }) =>
    request<{ alert: SosAlert }>('/api/public/sos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
