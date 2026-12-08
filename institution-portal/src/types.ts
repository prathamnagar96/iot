export type NodeType =
  | 'entrance'
  | 'corridor'
  | 'intersection'
  | 'room'
  | 'stairs'
  | 'elevator'
  | 'exit';

export interface MapNode {
  id: string;
  x: number;
  y: number;
  name: string;
  type: NodeType;
  beaconMinor: number | null;
  floor: number;
}

export interface MapEdge {
  from: string;
  to: string;
  m: number;
}

export interface FloorConfig {
  floorNumber: number;
  label: string;
  widthM: number;
  heightM: number;
  pxPerM: number;
  areaSqM: number;
  imageUrl: string | null;
}

export interface RfConfig {
  snapDistanceM: number;
  snapRssiMin: number;
  hysteresisDb: number;
  confirmationsNeeded: number;
  floorTransitionPenaltyM: number;
}

export interface BeaconRecord {
  minor: number;
  nodeId: string;
  floor: number;
  hardwareType: string;
  macAddress: string;
  txPower: number;
  intervalMs: number;
  mountingNote: string;
  batteryStatus: 'healthy' | 'low' | 'offline';
  installedAt: string;
}

export interface FacilityIncident {
  id: string;
  title: string;
  description: string;
  targetType: 'node' | 'edge';
  targetId: string | null;
  fromId: string | null;
  toId: string | null;
  severity: 'closed' | 'caution';
  penaltyM: number;
  status: 'active' | 'resolved';
  createdAt: string;
  resolvedAt?: string | null;
}

export interface BuildingStats {
  nodeCount: number;
  edgeCount: number;
  floorCount: number;
  floors: number[];
  beaconCount: number;
  destinationCount: number;
  activeIncidentCount: number;
}

export interface Building {
  id: string;
  institutionId: string;
  name: string;
  major: number;
  widthM: number;
  heightM: number;
  pxPerM: number;
  floors: FloorConfig[];
  rfConfig: RfConfig;
  nodes: MapNode[];
  edges: MapEdge[];
  beacons: BeaconRecord[];
  incidents: FacilityIncident[];
  updatedAt: string;
  version: number;
  stats?: BuildingStats;
}

export interface Institution {
  id: string;
  name: string;
  category: string;
  city: string;
  address: string;
  contactEmail: string;
  emergencyPhone: string;
  uuid: string;
  createdAt: string;
  buildings: Building[];
}

export interface AuditResult {
  valid: boolean;
  score: number;
  errors: string[];
  warnings: string[];
  stats: BuildingStats;
}

export interface RoutePreviewResult {
  path: string[];
  totalMeters: number;
  totalSteps: number;
  floorChanges: number;
  avoidedIncidents: string[];
}

export interface ScanReading {
  key: string;
  uuid: string;
  major: number;
  minor: number;
  rssi: number;
  rawRssi?: number;
  txPower: number;
  distanceM: number;
  macAddress: string;
  hardwareType: string;
  source: string;
  lastSeenMs: number;
  alreadyMappedTo?: string | null;
}

export interface HealthInfo {
  status: string;
  service: string;
  dbMode: string;
  storageMode: string;
  authMode: string;
  activePublicStreams: number;
  activeAdminStreams: number;
  uptimeSec: number;
  timestamp: string;
}

export interface SosAlert {
  id: string;
  institutionId: string;
  buildingId: string;
  buildingName: string;
  nodeId: string | null;
  locationName: string;
  floor: number | null;
  nearbyBeacons: Array<{ minor: number; rssi: number; distanceM?: number }>;
  batteryPct: number | null;
  note: string;
  status: 'active' | 'acknowledged' | 'resolved';
  createdAt: string;
  updatedAt?: string;
}

export interface BuildingAnalytics {
  totalEvents: number;
  totalNavigations: number;
  totalOffRoute: number;
  topDestinations: Array<{ id: string; name: string; count: number }>;
  hotspots: Array<{ id: string; name: string; count: number }>;
  beaconTelemetry: Array<{
    minor: number;
    nodeName: string;
    floor: number;
    pings: number;
    avgRssi: number | null;
    lastSeenAt: string | null;
    telemetryHealth: 'online' | 'weak' | 'unverified';
  }>;
}

