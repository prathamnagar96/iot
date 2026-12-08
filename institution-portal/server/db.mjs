import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config, isPostgresEnabled } from './config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');

let pool = null;

function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

function loadLocal() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const empty = {
      institutions: [],
      buildings: [],
      sosAlerts: [],
      telemetryEvents: [],
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  return {
    institutions: Array.isArray(parsed.institutions) ? parsed.institutions : [],
    buildings: Array.isArray(parsed.buildings) ? parsed.buildings : [],
    sosAlerts: Array.isArray(parsed.sosAlerts) ? parsed.sosAlerts : [],
    telemetryEvents: Array.isArray(parsed.telemetryEvents) ? parsed.telemetryEvents : [],
  };
}

function saveLocal(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export async function initDb() {
  if (!isPostgresEnabled()) {
    loadLocal();
    return;
  }
  const p = getPool();
  await p.query(`
    CREATE TABLE IF NOT EXISTS institutions (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      uuid TEXT NOT NULL,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_inst_uuid ON institutions (UPPER(uuid));

    CREATE TABLE IF NOT EXISTS buildings (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      major INT NOT NULL DEFAULT 1,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_bldg_inst ON buildings (institution_id);

    CREATE TABLE IF NOT EXISTS sos_alerts (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL,
      building_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sos_bldg ON sos_alerts (building_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_events (
      id BIGSERIAL PRIMARY KEY,
      institution_id TEXT NOT NULL,
      building_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      minor INT,
      rssi INT,
      node_id TEXT,
      dest_id TEXT,
      steps INT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_tel_bldg ON telemetry_events (building_id, created_at DESC);
  `);
}

export const db = {
  async getInstitutionById(id) {
    if (!isPostgresEnabled()) {
      return loadLocal().institutions.find((i) => i.id === id) || null;
    }
    const { rows } = await getPool().query('SELECT data FROM institutions WHERE id = $1', [id]);
    return rows[0]?.data || null;
  },

  async getInstitutionByEmail(email) {
    const norm = String(email).trim().toLowerCase();
    if (!isPostgresEnabled()) {
      return loadLocal().institutions.find((i) => i.contactEmail.toLowerCase() === norm) || null;
    }
    const { rows } = await getPool().query('SELECT data FROM institutions WHERE email = $1', [norm]);
    return rows[0]?.data || null;
  },

  async getInstitutionByUuid(uuid) {
    const norm = String(uuid).trim().toUpperCase();
    if (!isPostgresEnabled()) {
      return loadLocal().institutions.find((i) => i.uuid.toUpperCase() === norm) || null;
    }
    const { rows } = await getPool().query('SELECT data FROM institutions WHERE UPPER(uuid) = $1', [norm]);
    return rows[0]?.data || null;
  },

  async listAllInstitutions() {
    if (!isPostgresEnabled()) {
      return loadLocal().institutions;
    }
    const { rows } = await getPool().query('SELECT data FROM institutions ORDER BY created_at DESC');
    return rows.map((r) => r.data);
  },

  async createInstitution(inst) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      store.institutions.push(inst);
      saveLocal(store);
      return inst;
    }
    await getPool().query(
      'INSERT INTO institutions (id, email, uuid, data) VALUES ($1, $2, $3, $4)',
      [inst.id, inst.contactEmail.toLowerCase(), inst.uuid.toUpperCase(), JSON.stringify(inst)]
    );
    return inst;
  },

  async saveInstitution(inst) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      store.institutions = store.institutions.map((i) => (i.id === inst.id ? inst : i));
      saveLocal(store);
      return inst;
    }
    await getPool().query(
      'UPDATE institutions SET email = $2, uuid = $3, data = $4 WHERE id = $1',
      [inst.id, inst.contactEmail.toLowerCase(), inst.uuid.toUpperCase(), JSON.stringify(inst)]
    );
    return inst;
  },

  async listBuildingsForInstitution(institutionId) {
    if (!isPostgresEnabled()) {
      return loadLocal().buildings.filter((b) => b.institutionId === institutionId);
    }
    const { rows } = await getPool().query(
      'SELECT data FROM buildings WHERE institution_id = $1 ORDER BY major ASC',
      [institutionId]
    );
    return rows.map((r) => r.data);
  },

  async getBuildingById(buildingId) {
    if (!isPostgresEnabled()) {
      return loadLocal().buildings.find((b) => b.id === buildingId) || null;
    }
    const { rows } = await getPool().query('SELECT data FROM buildings WHERE id = $1', [buildingId]);
    return rows[0]?.data || null;
  },

  async createBuilding(building) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      store.buildings.push(building);
      saveLocal(store);
      return building;
    }
    await getPool().query(
      'INSERT INTO buildings (id, institution_id, major, data) VALUES ($1, $2, $3, $4)',
      [building.id, building.institutionId, Number(building.major || 1), JSON.stringify(building)]
    );
    return building;
  },

  async saveBuilding(building) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      store.buildings = store.buildings.map((b) => (b.id === building.id ? building : b));
      saveLocal(store);
      return building;
    }
    await getPool().query(
      'UPDATE buildings SET major = $2, data = $3, updated_at = NOW() WHERE id = $1',
      [building.id, Number(building.major || 1), JSON.stringify(building)]
    );
    return building;
  },

  async createSosAlert(alert) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      store.sosAlerts.unshift(alert);
      if (store.sosAlerts.length > 500) store.sosAlerts.length = 500;
      saveLocal(store);
      return alert;
    }
    await getPool().query(
      'INSERT INTO sos_alerts (id, institution_id, building_id, status, data) VALUES ($1, $2, $3, $4, $5)',
      [alert.id, alert.institutionId, alert.buildingId, alert.status, JSON.stringify(alert)]
    );
    return alert;
  },

  async listSosAlerts(buildingId) {
    if (!isPostgresEnabled()) {
      return loadLocal().sosAlerts.filter((a) => a.buildingId === buildingId);
    }
    const { rows } = await getPool().query(
      'SELECT data FROM sos_alerts WHERE building_id = $1 ORDER BY created_at DESC LIMIT 100',
      [buildingId]
    );
    return rows.map((r) => r.data);
  },

  async updateSosAlertStatus(buildingId, sosId, status) {
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      const target = store.sosAlerts.find((a) => a.id === sosId && a.buildingId === buildingId);
      if (!target) return null;
      target.status = status;
      target.updatedAt = new Date().toISOString();
      saveLocal(store);
      return target;
    }
    const { rows } = await getPool().query(
      'SELECT data FROM sos_alerts WHERE id = $1 AND building_id = $2',
      [sosId, buildingId]
    );
    const target = rows[0]?.data;
    if (!target) return null;
    target.status = status;
    target.updatedAt = new Date().toISOString();
    await getPool().query('UPDATE sos_alerts SET status = $2, data = $3 WHERE id = $1', [
      sosId,
      status,
      JSON.stringify(target),
    ]);
    return target;
  },

  async recordTelemetryBatch(institutionId, buildingId, events) {
    if (!events.length) return 0;
    if (!isPostgresEnabled()) {
      const store = loadLocal();
      const now = new Date().toISOString();
      for (const ev of events) {
        store.telemetryEvents.push({
          institutionId,
          buildingId,
          eventType: ev.type || 'beacon_seen',
          minor: ev.minor ?? null,
          rssi: ev.rssi ?? null,
          nodeId: ev.nodeId ?? null,
          destId: ev.destId ?? null,
          steps: ev.steps ?? null,
          createdAt: ev.timestamp || now,
        });
      }
      if (store.telemetryEvents.length > 5000) {
        store.telemetryEvents = store.telemetryEvents.slice(-5000);
      }
      saveLocal(store);
      return events.length;
    }
    const p = getPool();
    for (const ev of events) {
      await p.query(
        `INSERT INTO telemetry_events (institution_id, building_id, event_type, minor, rssi, node_id, dest_id, steps)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          institutionId,
          buildingId,
          ev.type || 'beacon_seen',
          ev.minor ?? null,
          ev.rssi ?? null,
          ev.nodeId ?? null,
          ev.destId ?? null,
          ev.steps ?? null,
        ]
      );
    }
    return events.length;
  },

  async listTelemetryEvents(buildingId) {
    if (!isPostgresEnabled()) {
      return loadLocal().telemetryEvents.filter((e) => e.buildingId === buildingId);
    }
    const { rows } = await getPool().query(
      `SELECT institution_id AS "institutionId", building_id AS "buildingId", event_type AS "eventType",
              minor, rssi, node_id AS "nodeId", dest_id AS "destId", steps, created_at AS "createdAt"
       FROM telemetry_events WHERE building_id = $1 ORDER BY created_at DESC LIMIT 2000`,
      [buildingId]
    );
    return rows;
  },
};
