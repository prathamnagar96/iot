import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, isPostgresEnabled, isS3Enabled } from './config.mjs';
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './auth.mjs';
import { db, initDb } from './db.mjs';
import { UPLOADS_DIR, getStoredObject, publishMapSnapshot, saveFloorPlanImage } from './storage.mjs';
import { generateUuid, sanitizeInstitution, syncBeaconsWithNodes } from './store.mjs';
import {
  computeStats,
  findRouteWithStatus,
  generateEsp32Sketch,
  isValidUuid,
  toMapDocV1,
  validateAndAuditBuilding,
} from './mapEngine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const startedAt = Date.now();

const app = express();
app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin }));
app.use(express.json({ limit: '25mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

app.get('/api/objects/*', async (req, res) => {
  try {
    const key = req.params[0];
    const obj = await getStoredObject(key);
    if (!obj || !obj.Body) return res.status(404).end();
    if (obj.ContentType) res.setHeader('Content-Type', obj.ContentType);
    if (obj.CacheControl) res.setHeader('Cache-Control', obj.CacheControl);
    const bytes = await obj.Body.transformToByteArray();
    res.send(Buffer.from(bytes));
  } catch {
    res.status(404).end();
  }
});

// In-memory live BLE scan buffer for on-site beacon placement
const liveScanBuffer = new Map();
const SCAN_TTL_MS = 20_000;

// Real-time Server-Sent Events (SSE) subscriber registries
const publicSseClients = new Set(); // { res, uuid, major }
const adminSseClients = new Set(); // { res, institutionId }

function sendSseEvent(res, eventName, payload) {
  try {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    // Broken pipe cleaned on close
  }
}

function broadcastFacilityUpdate(inst, building, reason = 'facility_update') {
  const uuidUpper = inst.uuid.toUpperCase();
  const payload = {
    reason,
    uuid: uuidUpper,
    major: building.major,
    buildingId: building.id,
    version: building.version || 1,
    updatedAt: building.updatedAt,
  };
  for (const client of publicSseClients) {
    if (
      client.uuid === uuidUpper &&
      (client.major === null || client.major === Number(building.major))
    ) {
      sendSseEvent(client.res, 'facility_update', payload);
    }
  }
  for (const client of adminSseClients) {
    if (client.institutionId === inst.id) {
      sendSseEvent(client.res, 'facility_update', payload);
    }
  }
}

function broadcastAdminEvent(institutionId, eventName, payload) {
  for (const client of adminSseClients) {
    if (client.institutionId === institutionId) {
      sendSseEvent(client.res, eventName, payload);
    }
  }
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  if (req.query?.token) return String(req.query.token).trim();
  return null;
}

async function getAuthContext(req) {
  const token = extractToken(req);
  if (!token) return null;
  const payload = verifyJwt(token);
  if (!payload?.sub) return null;
  const inst = await db.getInstitutionById(payload.sub);
  if (!inst) return null;
  return { token, inst };
}

async function requireAuth(req, res, next) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    req.auth = ctx;
    next();
  } catch (err) {
    next(err);
  }
}

async function findOwnedBuilding(instId, buildingId) {
  const b = await db.getBuildingById(buildingId);
  if (!b || b.institutionId !== instId) return null;
  return b;
}

async function enrichBuildingsForInst(instId) {
  const bldgs = await db.listBuildingsForInstitution(instId);
  return bldgs.map((b) => ({
    ...b,
    stats: computeStats(b),
  }));
}

function estimateDistanceM(rssi, txPower = -59) {
  return Number(Math.pow(10, (txPower - rssi) / 20.0).toFixed(2));
}

function buildDiscoveryPayload(inst, building) {
  const activeIncidents = (building.incidents || []).filter((i) => i.status === 'active');
  return {
    institution: {
      id: inst.id,
      name: inst.name,
      category: inst.category,
      city: inst.city,
      emergencyPhone: inst.emergencyPhone,
      uuid: inst.uuid,
    },
    building: {
      id: building.id,
      name: building.name,
      major: building.major,
      version: building.version || 1,
      updatedAt: building.updatedAt,
      floors: building.floors,
    },
    rfConfig: building.rfConfig,
    mapDoc: toMapDocV1(inst, building),
    liveStatus: {
      disabledNodeIds: activeIncidents
        .filter((i) => i.targetType === 'node' && i.severity === 'closed')
        .map((i) => i.targetId),
      edgeOverrides: activeIncidents
        .filter((i) => i.targetType === 'edge')
        .map((i) => ({
          from: i.fromId,
          to: i.toId,
          severity: i.severity,
          penaltyM: i.penaltyM,
          title: i.title,
        })),
      activeIncidents,
    },
  };
}

// -------------------- Cloud Health & Infrastructure Status --------------------

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'navguide-institution-portal',
    dbMode: isPostgresEnabled() ? 'postgresql' : 'local-json',
    storageMode: isS3Enabled() ? 's3-object-storage' : 'local-disk',
    authMode: 'stateless-jwt-hs256',
    activePublicStreams: publicSseClients.size,
    activeAdminStreams: adminSseClients.size,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  });
});

// -------------------- Authentication (Stateless JWT) --------------------

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const {
      name,
      category,
      city,
      address,
      email,
      password,
      emergencyPhone,
      uuid,
      initialBuildingName,
      widthM,
      heightM,
      pxPerM,
    } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Organization / institute name is required.' });
    }
    if (!email || !String(email).includes('@')) {
      return res.status(400).json({ error: 'A valid admin email is required.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const chosenUuid = uuid && String(uuid).trim() ? String(uuid).trim().toUpperCase() : generateUuid();
    if (!isValidUuid(chosenUuid)) {
      return res.status(400).json({ error: 'Invalid iBeacon UUID format (expected 8-4-4-4-12 hex).' });
    }

    const existing = await db.getInstitutionByEmail(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'An institute is already registered with this email. Please sign in.' });
    }

    const inst = {
      id: `inst_${Date.now()}`,
      name: String(name).trim(),
      category: String(category || 'Public Venue').trim(),
      city: String(city || '').trim(),
      address: String(address || '').trim(),
      contactEmail: normalizedEmail,
      emergencyPhone: String(emergencyPhone || '').trim(),
      uuid: chosenUuid,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    await db.createInstitution(inst);

    const w = Number(widthM || 50);
    const h = Number(heightM || 35);
    const ppm = Number(pxPerM || 20);
    const firstBldg = {
      id: `bldg_${Date.now()}`,
      institutionId: inst.id,
      name:
        initialBuildingName && String(initialBuildingName).trim()
          ? String(initialBuildingName).trim()
          : 'Main Building',
      major: 1,
      widthM: w,
      heightM: h,
      pxPerM: ppm,
      floors: [
        {
          floorNumber: 1,
          label: 'Ground Floor (F1)',
          widthM: w,
          heightM: h,
          pxPerM: ppm,
          areaSqM: Number((w * h).toFixed(1)),
          imageUrl: null,
        },
      ],
      rfConfig: {
        snapDistanceM: 3.0,
        snapRssiMin: -75,
        hysteresisDb: 6,
        confirmationsNeeded: 2,
        floorTransitionPenaltyM: 25.0,
      },
      nodes: [],
      edges: [],
      beacons: [],
      incidents: [],
      updatedAt: new Date().toISOString(),
      version: 1,
    };
    await db.createBuilding(firstBldg);

    const token = signJwt({ sub: inst.id, email: inst.contactEmail });
    res.status(201).json({
      token,
      institution: {
        ...sanitizeInstitution(inst),
        buildings: [{ ...firstBldg, stats: computeStats(firstBldg) }],
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const inst = await db.getInstitutionByEmail(email);
    if (!inst || !verifyPassword(password, inst.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signJwt({ sub: inst.id, email: inst.contactEmail });
    res.json({
      token,
      institution: {
        ...sanitizeInstitution(inst),
        buildings: await enrichBuildingsForInst(inst.id),
      },
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/me', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    res.json({
      institution: {
        ...sanitizeInstitution(inst),
        buildings: await enrichBuildingsForInst(inst.id),
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.json({ ok: true });
});

// -------------------- Admin Real-Time SSE Stream --------------------

app.get('/api/events', requireAuth, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const client = { res, institutionId: req.auth.inst.id };
  adminSseClients.add(client);
  sendSseEvent(res, 'connected', { institutionId: req.auth.inst.id, time: new Date().toISOString() });

  const heartbeat = setInterval(() => {
    sendSseEvent(res, 'ping', { t: Date.now() });
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    adminSseClients.delete(client);
  });
});

// -------------------- Current Institute Config --------------------

app.patch('/api/institute', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const fields = ['name', 'category', 'city', 'address', 'emergencyPhone', 'uuid'];
    for (const f of fields) {
      if (req.body?.[f] !== undefined) {
        if (f === 'uuid') {
          const nextUuid = String(req.body.uuid).trim().toUpperCase();
          if (!isValidUuid(nextUuid)) {
            return res.status(400).json({ error: 'Invalid UUID format.' });
          }
          inst.uuid = nextUuid;
        } else {
          inst[f] = String(req.body[f]).trim();
        }
      }
    }
    await db.saveInstitution(inst);
    res.json({
      institution: {
        ...sanitizeInstitution(inst),
        buildings: await enrichBuildingsForInst(inst.id),
      },
    });
  } catch (err) {
    next(err);
  }
});

// -------------------- Buildings & Floors --------------------

app.post('/api/buildings', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const existing = await db.listBuildingsForInstitution(inst.id);
    const nextMajor = existing.reduce((max, b) => Math.max(max, Number(b.major || 0)), 0) + 1;
    const widthM = Number(req.body?.widthM || 50);
    const heightM = Number(req.body?.heightM || 35);
    const pxPerM = Number(req.body?.pxPerM || 20);
    const floorsInput =
      Array.isArray(req.body?.floors) && req.body.floors.length
        ? req.body.floors
        : [{ floorNumber: 1, label: 'Ground Floor (F1)', widthM, heightM, pxPerM }];

    const floors = floorsInput.map((f) => {
      const w = Number(f.widthM || widthM);
      const h = Number(f.heightM || heightM);
      return {
        floorNumber: Number(f.floorNumber ?? 1),
        label: String(f.label || `Floor ${f.floorNumber ?? 1}`),
        widthM: w,
        heightM: h,
        pxPerM: Number(f.pxPerM || pxPerM),
        areaSqM: Number((w * h).toFixed(1)),
        imageUrl: f.imageUrl || null,
      };
    });

    const building = {
      id: `bldg_${Date.now()}`,
      institutionId: inst.id,
      name: String(req.body?.name || `Building ${nextMajor}`).trim(),
      major: Number(req.body?.major || nextMajor),
      widthM,
      heightM,
      pxPerM,
      floors,
      rfConfig: {
        snapDistanceM: Number(req.body?.rfConfig?.snapDistanceM ?? 3.0),
        snapRssiMin: Number(req.body?.rfConfig?.snapRssiMin ?? -75),
        hysteresisDb: Number(req.body?.rfConfig?.hysteresisDb ?? 6),
        confirmationsNeeded: Number(req.body?.rfConfig?.confirmationsNeeded ?? 2),
        floorTransitionPenaltyM: Number(req.body?.rfConfig?.floorTransitionPenaltyM ?? 25.0),
      },
      nodes: [],
      edges: [],
      beacons: [],
      incidents: [],
      updatedAt: new Date().toISOString(),
      version: 1,
    };

    await db.createBuilding(building);
    res.status(201).json({ building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

app.put('/api/buildings/:buildingId', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    if (req.body?.name !== undefined) building.name = String(req.body.name).trim();
    if (req.body?.major !== undefined) building.major = Number(req.body.major);
    if (req.body?.widthM !== undefined) building.widthM = Number(req.body.widthM);
    if (req.body?.heightM !== undefined) building.heightM = Number(req.body.heightM);
    if (req.body?.pxPerM !== undefined) building.pxPerM = Number(req.body.pxPerM);
    if (Array.isArray(req.body?.floors)) {
      building.floors = req.body.floors.map((f) => {
        const w = Number(f.widthM || building.widthM);
        const h = Number(f.heightM || building.heightM);
        return {
          floorNumber: Number(f.floorNumber ?? 1),
          label: String(f.label || `Floor ${f.floorNumber ?? 1}`),
          widthM: w,
          heightM: h,
          pxPerM: Number(f.pxPerM || building.pxPerM),
          areaSqM: Number((w * h).toFixed(1)),
          imageUrl: f.imageUrl ?? null,
        };
      });
    }
    if (req.body?.rfConfig) {
      building.rfConfig = { ...building.rfConfig, ...req.body.rfConfig };
    }
    building.updatedAt = new Date().toISOString();
    building.version = (building.version || 1) + 1;
    await db.saveBuilding(building);
    broadcastFacilityUpdate(inst, building, 'building_updated');
    res.json({ building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

app.post('/api/buildings/:buildingId/floors/:floorNum/image', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const floorNum = Number(req.params.floorNum);
    const { dataUrl } = req.body || {};
    const imageUrl = await saveFloorPlanImage(building.id, floorNum, dataUrl);
    let floor = building.floors.find((f) => Number(f.floorNumber) === floorNum);
    if (!floor) {
      floor = {
        floorNumber: floorNum,
        label: floorNum === 1 ? 'Ground Floor (F1)' : `Floor ${floorNum} (F${floorNum})`,
        widthM: building.widthM,
        heightM: building.heightM,
        pxPerM: building.pxPerM,
        areaSqM: Number((building.widthM * building.heightM).toFixed(1)),
        imageUrl,
      };
      building.floors.push(floor);
    } else {
      floor.imageUrl = imageUrl;
    }
    building.updatedAt = new Date().toISOString();
    await db.saveBuilding(building);
    res.json({ imageUrl, floor, building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/buildings/:buildingId/floors/:floorNum/image', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const floor = building.floors.find((f) => Number(f.floorNumber) === Number(req.params.floorNum));
    if (floor) floor.imageUrl = null;
    await db.saveBuilding(building);
    res.json({ building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

// -------------------- Map Graph & BLE Beacons --------------------

app.put('/api/buildings/:buildingId/map', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    if (Array.isArray(req.body?.nodes)) building.nodes = req.body.nodes;
    if (Array.isArray(req.body?.edges)) building.edges = req.body.edges;
    if (Array.isArray(req.body?.floors)) building.floors = req.body.floors;

    building.beacons = syncBeaconsWithNodes(building, req.body?.beacons || building.beacons);
    building.updatedAt = new Date().toISOString();
    building.version = (building.version || 1) + 1;

    const mapDoc = toMapDocV1(inst, building);
    const snapshotUrl = await publishMapSnapshot(building.id, building.version, mapDoc).catch(() => null);
    if (snapshotUrl) building.snapshotUrl = snapshotUrl;

    await db.saveBuilding(building);
    broadcastFacilityUpdate(inst, building, 'map_updated');

    const audit = validateAndAuditBuilding(inst, building);
    res.json({ building: { ...building, stats: computeStats(building) }, audit });
  } catch (err) {
    next(err);
  }
});

app.put('/api/buildings/:buildingId/beacons', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    if (!Array.isArray(req.body?.beacons)) {
      return res.status(400).json({ error: 'beacons array is required.' });
    }
    building.beacons = syncBeaconsWithNodes(building, req.body.beacons);
    building.updatedAt = new Date().toISOString();
    await db.saveBuilding(building);
    res.json({ beacons: building.beacons, building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

app.post('/api/buildings/:buildingId/import-mapdoc', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const mapDoc = req.body?.mapDoc;
    if (!mapDoc || !Array.isArray(mapDoc.nodes)) {
      return res.status(400).json({ error: 'Valid MapDoc v1 JSON with nodes array is required.' });
    }

    building.nodes = mapDoc.nodes;
    building.edges = mapDoc.edges || [];
    if (mapDoc.floor) {
      building.widthM = Number(mapDoc.floor.widthM || building.widthM);
      building.heightM = Number(mapDoc.floor.heightM || building.heightM);
      building.pxPerM = Number(mapDoc.floor.pxPerM || building.pxPerM);
    }
    const existingFloors = new Map((building.floors || []).map((f) => [Number(f.floorNumber), f]));
    const docFloors = Array.from(new Set(building.nodes.map((n) => Number(n.floor ?? 1)))).sort((a, b) => a - b);
    building.floors = (docFloors.length ? docFloors : [1]).map((num) => {
      const prev = existingFloors.get(num);
      return (
        prev || {
          floorNumber: num,
          label: num === 1 ? 'Ground Floor (F1)' : `Floor ${num} (F${num})`,
          widthM: building.widthM,
          heightM: building.heightM,
          pxPerM: building.pxPerM,
          areaSqM: Number((building.widthM * building.heightM).toFixed(1)),
          imageUrl: null,
        }
      );
    });
    building.beacons = syncBeaconsWithNodes(building, building.beacons);
    building.updatedAt = new Date().toISOString();
    building.version = (building.version || 1) + 1;
    await db.saveBuilding(building);
    broadcastFacilityUpdate(inst, building, 'map_imported');

    res.json({
      building: { ...building, stats: computeStats(building) },
      audit: validateAndAuditBuilding(inst, building),
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/buildings/:buildingId/export-mapdoc', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const mapDoc = toMapDocV1(inst, building);
    res.setHeader('Content-Disposition', `attachment; filename="${building.id}_map.json"`);
    res.json(mapDoc);
  } catch (err) {
    next(err);
  }
});

app.get('/api/buildings/:buildingId/validate', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    res.json(validateAndAuditBuilding(inst, building));
  } catch (err) {
    next(err);
  }
});

app.get('/api/buildings/:buildingId/beacons/:minor/esp32', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const minor = Number(req.params.minor);
    const beacon = (building.beacons || []).find((b) => Number(b.minor) === minor);
    const node = (building.nodes || []).find((n) => Number(n.beaconMinor) === minor);
    const sketch = generateEsp32Sketch({
      uuid: inst.uuid,
      major: building.major,
      minor,
      txPower: beacon?.txPower ?? -59,
      intervalMs: beacon?.intervalMs ?? 300,
      nodeName: node?.name || `Beacon ${minor}`,
    });
    res.json({ sketch });
  } catch (err) {
    next(err);
  }
});

// -------------------- Live Companion BLE Scan Bridge --------------------

app.post('/api/buildings/:buildingId/scan-ping', async (req, res, next) => {
  try {
    const building = await db.getBuildingById(req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const authCtx = await getAuthContext(req);
    const inst = await db.getInstitutionById(building.institutionId);
    const keyMatches = req.body?.uuid && String(req.body.uuid).toUpperCase() === inst?.uuid?.toUpperCase();
    if (!authCtx && !keyMatches) {
      return res.status(401).json({ error: 'Auth token or matching building UUID required.' });
    }

    const incoming = Array.isArray(req.body?.readings) ? req.body.readings : [req.body];
    let buf = liveScanBuffer.get(building.id);
    if (!buf) {
      buf = new Map();
      liveScanBuffer.set(building.id, buf);
    }

    const now = Date.now();
    let accepted = 0;
    for (const r of incoming) {
      if (!r || r.minor === undefined) continue;
      const minor = Number(r.minor);
      const major = Number(r.major ?? building.major);
      const rssi = Number(r.rssi ?? -65);
      const txPower = Number(r.txPower ?? -59);
      const uuid = String(r.uuid || inst?.uuid || '').toUpperCase();
      const macAddress = String(r.macAddress || '');
      const key = `${uuid}:${major}:${minor}`;
      const prev = buf.get(key);
      const smoothedRssi = prev ? Math.round((prev.rssi * 2 + rssi) / 3) : rssi;
      buf.set(key, {
        key,
        uuid,
        major,
        minor,
        rssi: smoothedRssi,
        rawRssi: rssi,
        txPower,
        distanceM: estimateDistanceM(smoothedRssi, txPower),
        macAddress: macAddress || prev?.macAddress || '',
        hardwareType: r.hardwareType || prev?.hardwareType || 'BLE iBeacon',
        source: r.source || 'companion-scanner',
        lastSeenMs: now,
      });
      accepted++;
    }

    res.json({ accepted });
  } catch (err) {
    next(err);
  }
});

app.get('/api/buildings/:buildingId/scan-feed', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const buf = liveScanBuffer.get(building.id);
    const now = Date.now();
    const readings = [];
    if (buf) {
      for (const [key, item] of buf.entries()) {
        if (now - item.lastSeenMs > SCAN_TTL_MS) {
          buf.delete(key);
        } else {
          const mappedNode = (building.nodes || []).find((n) => Number(n.beaconMinor) === item.minor);
          readings.push({
            ...item,
            alreadyMappedTo: mappedNode ? `${mappedNode.name} (F${mappedNode.floor})` : null,
          });
        }
      }
    }
    readings.sort((a, b) => b.rssi - a.rssi);
    res.json({ readings });
  } catch (err) {
    next(err);
  }
});

// -------------------- Live Facility Status & Route Simulation --------------------

app.post('/api/buildings/:buildingId/incidents', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const { title, description, targetType, targetId, fromId, toId, severity, penaltyM } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Incident title is required.' });
    }
    const incident = {
      id: `inc_${Date.now()}`,
      title: String(title).trim(),
      description: String(description || '').trim(),
      targetType: targetType === 'edge' ? 'edge' : 'node',
      targetId: targetId || null,
      fromId: fromId || null,
      toId: toId || null,
      severity: severity === 'caution' ? 'caution' : 'closed',
      penaltyM: Number(penaltyM || 25),
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    building.incidents = building.incidents || [];
    building.incidents.unshift(incident);
    building.updatedAt = new Date().toISOString();
    building.version = (building.version || 1) + 1;
    await db.saveBuilding(building);
    broadcastFacilityUpdate(inst, building, 'incident_created');
    res.status(201).json({ incident, building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/buildings/:buildingId/incidents/:incidentId', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const inc = (building.incidents || []).find((i) => i.id === req.params.incidentId);
    if (!inc) return res.status(404).json({ error: 'Incident not found.' });
    inc.status = req.body?.status === 'resolved' ? 'resolved' : 'active';
    inc.resolvedAt = inc.status === 'resolved' ? new Date().toISOString() : null;
    building.updatedAt = new Date().toISOString();
    building.version = (building.version || 1) + 1;
    await db.saveBuilding(building);
    broadcastFacilityUpdate(inst, building, 'incident_updated');
    res.json({ incident: inc, building: { ...building, stats: computeStats(building) } });
  } catch (err) {
    next(err);
  }
});

app.post('/api/buildings/:buildingId/route-preview', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const { startId, destId, strideM } = req.body || {};
    const result = findRouteWithStatus(building, startId, destId, Number(strideM || 0.7));
    if (!result) return res.status(404).json({ error: 'No reachable route found (check closures or connectivity).' });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// -------------------- Cloud SOS & Analytics (Admin) --------------------

app.get('/api/buildings/:buildingId/sos', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const alerts = await db.listSosAlerts(building.id);
    res.json({ alerts });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/buildings/:buildingId/sos/:sosId', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });
    const status = ['active', 'acknowledged', 'resolved'].includes(req.body?.status)
      ? req.body.status
      : 'resolved';
    const updated = await db.updateSosAlertStatus(building.id, req.params.sosId, status);
    if (!updated) return res.status(404).json({ error: 'SOS alert not found.' });
    broadcastAdminEvent(inst.id, 'sos_updated', updated);
    res.json({ alert: updated });
  } catch (err) {
    next(err);
  }
});

app.get('/api/buildings/:buildingId/analytics', requireAuth, async (req, res, next) => {
  try {
    const { inst } = req.auth;
    const building = await findOwnedBuilding(inst.id, req.params.buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const events = await db.listTelemetryEvents(building.id);
    const nodeById = new Map((building.nodes || []).map((n) => [n.id, n]));

    let totalNavigations = 0;
    let totalOffRoute = 0;
    const destCounts = new Map();
    const offRouteHotspots = new Map();
    const beaconStats = new Map();

    for (const ev of events) {
      if (ev.eventType === 'navigation_complete') {
        totalNavigations++;
        if (ev.destId) destCounts.set(ev.destId, (destCounts.get(ev.destId) || 0) + 1);
      } else if (ev.eventType === 'off_route') {
        totalOffRoute++;
        if (ev.nodeId) offRouteHotspots.set(ev.nodeId, (offRouteHotspots.get(ev.nodeId) || 0) + 1);
      } else if (ev.eventType === 'beacon_seen' && ev.minor !== null && ev.minor !== undefined) {
        const cur = beaconStats.get(Number(ev.minor)) || {
          minor: Number(ev.minor),
          pings: 0,
          rssiSum: 0,
          lastSeenAt: ev.createdAt,
        };
        cur.pings++;
        cur.rssiSum += Number(ev.rssi ?? -70);
        if (ev.createdAt > cur.lastSeenAt) cur.lastSeenAt = ev.createdAt;
        beaconStats.set(Number(ev.minor), cur);
      }
    }

    const topDestinations = Array.from(destCounts.entries())
      .map(([id, count]) => ({ id, name: nodeById.get(id)?.name || id, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const hotspots = Array.from(offRouteHotspots.entries())
      .map(([id, count]) => ({ id, name: nodeById.get(id)?.name || id, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const beaconTelemetry = (building.beacons || []).map((b) => {
      const st = beaconStats.get(Number(b.minor));
      const node = nodeById.get(b.nodeId);
      const avgRssi = st ? Math.round(st.rssiSum / st.pings) : null;
      return {
        minor: b.minor,
        nodeName: node?.name || b.nodeId,
        floor: b.floor,
        pings: st?.pings || 0,
        avgRssi,
        lastSeenAt: st?.lastSeenAt || null,
        telemetryHealth: !st ? 'unverified' : avgRssi < -86 ? 'weak' : 'online',
      };
    });

    res.json({
      totalEvents: events.length,
      totalNavigations,
      totalOffRoute,
      topDestinations,
      hotspots,
      beaconTelemetry,
    });
  } catch (err) {
    next(err);
  }
});

// -------------------- Public Android App APIs (Discovery, SSE, SOS, Telemetry) --------------------

app.get('/api/public/institutions', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const allInsts = await db.listAllInstitutions();
    const items = [];
    for (const inst of allInsts) {
      if (q && !inst.name.toLowerCase().includes(q) && !(inst.city || '').toLowerCase().includes(q)) {
        continue;
      }
      const bldgs = await db.listBuildingsForInstitution(inst.id);
      items.push({
        id: inst.id,
        name: inst.name,
        category: inst.category,
        city: inst.city,
        uuid: inst.uuid,
        buildings: bldgs.map((b) => ({
          id: b.id,
          name: b.name,
          major: b.major,
          version: b.version || 1,
          stats: computeStats(b),
        })),
      });
    }
    res.json({ institutions: items });
  } catch (err) {
    next(err);
  }
});

app.get('/api/public/discover', async (req, res, next) => {
  try {
    const uuid = String(req.query.uuid || '').trim().toUpperCase();
    const major = req.query.major !== undefined ? Number(req.query.major) : null;
    if (!uuid) {
      return res.status(400).json({ error: 'Query parameter ?uuid=... is required.' });
    }
    const inst = await db.getInstitutionByUuid(uuid);
    if (!inst) return res.status(404).json({ error: `No institution registered for UUID ${uuid}.` });

    const candidates = await db.listBuildingsForInstitution(inst.id);
    const building = major !== null ? candidates.find((b) => Number(b.major) === major) : candidates[0];
    if (!building) {
      return res.status(404).json({ error: `No building found for UUID ${uuid} and major ${major}.` });
    }

    res.json(buildDiscoveryPayload(inst, building));
  } catch (err) {
    next(err);
  }
});

app.get('/api/public/events', (req, res) => {
  const uuid = String(req.query.uuid || '').trim().toUpperCase();
  const major = req.query.major !== undefined ? Number(req.query.major) : null;
  if (!uuid) {
    return res.status(400).json({ error: 'Query parameter ?uuid=... is required.' });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const client = { res, uuid, major };
  publicSseClients.add(client);
  sendSseEvent(res, 'connected', { uuid, major, time: new Date().toISOString() });

  const heartbeat = setInterval(() => {
    sendSseEvent(res, 'ping', { t: Date.now() });
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    publicSseClients.delete(client);
  });
});

app.post('/api/public/sos', async (req, res, next) => {
  try {
    const { uuid, major, nodeId, nodeName, floor, nearbyBeacons, batteryPct, note } = req.body || {};
    if (!uuid) return res.status(400).json({ error: 'uuid is required.' });

    const inst = await db.getInstitutionByUuid(uuid);
    if (!inst) return res.status(404).json({ error: 'Institution not found for UUID.' });

    const candidates = await db.listBuildingsForInstitution(inst.id);
    const building =
      major !== undefined ? candidates.find((b) => Number(b.major) === Number(major)) : candidates[0];
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const matchedNode =
      (building.nodes || []).find((n) => n.id === nodeId) ||
      (nodeName ? (building.nodes || []).find((n) => n.name.toLowerCase() === String(nodeName).toLowerCase()) : null);

    const alert = {
      id: `sos_${Date.now()}`,
      institutionId: inst.id,
      buildingId: building.id,
      buildingName: building.name,
      nodeId: matchedNode?.id || nodeId || null,
      locationName: matchedNode?.name || nodeName || 'Unknown indoor spot',
      floor: matchedNode?.floor ?? floor ?? null,
      nearbyBeacons: Array.isArray(nearbyBeacons) ? nearbyBeacons.slice(0, 5) : [],
      batteryPct: batteryPct ?? null,
      note: String(note || 'Emergency SOS triggered from NavGuide mobile app'),
      status: 'active',
      createdAt: new Date().toISOString(),
    };

    await db.createSosAlert(alert);
    broadcastAdminEvent(inst.id, 'sos_alert', alert);

    if (config.sosWebhookUrl) {
      fetch(config.sosWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ institution: inst.name, alert }),
      }).catch(() => {});
    }

    res.status(201).json({ alert });
  } catch (err) {
    next(err);
  }
});

app.post('/api/public/telemetry', async (req, res, next) => {
  try {
    const { uuid, major, events } = req.body || {};
    if (!uuid || !Array.isArray(events)) {
      return res.status(400).json({ error: 'uuid and events array are required.' });
    }
    const inst = await db.getInstitutionByUuid(uuid);
    if (!inst) return res.status(404).json({ error: 'Institution not found.' });
    const candidates = await db.listBuildingsForInstitution(inst.id);
    const building =
      major !== undefined ? candidates.find((b) => Number(b.major) === Number(major)) : candidates[0];
    if (!building) return res.status(404).json({ error: 'Building not found.' });

    const recorded = await db.recordTelemetryBatch(inst.id, building.id, events.slice(0, 200));
    broadcastAdminEvent(inst.id, 'telemetry_update', { buildingId: building.id, recorded });
    res.json({ recorded });
  } catch (err) {
    next(err);
  }
});

// Serve production Vite build when present
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

// Central error handler
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

initDb()
  .then(() => {
    app.listen(config.port, () => {
      console.log(
        `NavGuide Cloud Portal API listening on :${config.port} [DB: ${
          isPostgresEnabled() ? 'PostgreSQL' : 'Local JSON'
        }, Storage: ${isS3Enabled() ? 'S3' : 'Local Disk'}]`
      );
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
