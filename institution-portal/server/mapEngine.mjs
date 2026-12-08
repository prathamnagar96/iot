/**
 * Pure MapDoc v1 validator, accessibility auditor, closure-aware A* router,
 * and ESP32 beacon config generator aligned with NavGuide Android's MapDoc.kt & NavGraph.kt.
 */

export const VALID_NODE_TYPES = [
  'entrance',
  'corridor',
  'intersection',
  'room',
  'stairs',
  'elevator',
  'exit',
];

export const FLOOR_TRANSITION_PENALTY_M = 25.0;
export const IMPLICIT_STAIR_LINK_M = 15.0;

export function isValidUuid(uuid) {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
    String(uuid || '').trim()
  );
}

/**
 * Builds an Android-compatible schemaVersion 1 MapDoc JSON from a building record.
 */
export function toMapDocV1(institution, building) {
  const firstFloor = building.floors?.[0];
  return {
    schemaVersion: 1,
    name: `${institution.name} — ${building.name}`,
    uuid: institution.uuid,
    floor: {
      widthM: Number(firstFloor?.widthM || building.widthM || 60),
      heightM: Number(firstFloor?.heightM || building.heightM || 40),
      pxPerM: Number(firstFloor?.pxPerM || building.pxPerM || 20),
      image: null,
    },
    nodes: (building.nodes || []).map((n) => {
      const node = {
        id: n.id,
        x: Number(n.x),
        y: Number(n.y),
        name: n.name,
        type: n.type,
        floor: Number(n.floor ?? 1),
      };
      if (n.beaconMinor !== null && n.beaconMinor !== undefined && n.beaconMinor !== '') {
        node.beaconMinor = Number(n.beaconMinor);
      }
      return node;
    }),
    edges: (building.edges || []).map((e) => ({
      from: e.from,
      to: e.to,
      m: Number(e.m),
    })),
  };
}

/**
 * Validates a building's map graph using the exact rules of NavGuide Android MapDoc.validate(),
 * plus accessibility/deployment warnings for institutions.
 */
export function validateAndAuditBuilding(institution, building) {
  const errors = [];
  const warnings = [];
  const nodes = building.nodes || [];
  const edges = building.edges || [];

  if (!isValidUuid(institution?.uuid)) {
    errors.push('Institution iBeacon UUID must be a valid 36-character UUID.');
  }
  if (!nodes.length) {
    errors.push('Map has no nodes.');
    return { valid: false, score: 0, errors, warnings, stats: computeStats(building) };
  }

  const nodeMap = new Map();
  const ids = new Set();
  const minors = new Set();

  for (const n of nodes) {
    if (!n.id || !String(n.id).trim()) {
      errors.push('Found a node with an empty ID.');
      continue;
    }
    if (ids.has(n.id)) errors.push(`Duplicate node id: ${n.id}`);
    ids.add(n.id);
    nodeMap.set(n.id, n);

    if (!n.name || !String(n.name).trim()) {
      errors.push(`Node ${n.id} has a blank name.`);
    }
    if (!VALID_NODE_TYPES.includes(n.type)) {
      warnings.push(`Node ${n.id} uses non-standard type "${n.type}".`);
    }
    if (n.beaconMinor !== null && n.beaconMinor !== undefined) {
      const m = Number(n.beaconMinor);
      if (!Number.isInteger(m) || m < 0 || m > 65535) {
        errors.push(`Node ${n.id} has invalid beaconMinor (${n.beaconMinor}). Must be 0–65535.`);
      } else if (minors.has(m)) {
        errors.push(`Duplicate beaconMinor: ${m}`);
      } else {
        minors.add(m);
      }
    } else {
      warnings.push(`Node "${n.name || n.id}" (F${n.floor ?? 1}) has no BLE beacon assigned.`);
    }
  }

  for (const e of edges) {
    if (!ids.has(e.from)) errors.push(`Edge references missing node: ${e.from}`);
    if (!ids.has(e.to)) errors.push(`Edge references missing node: ${e.to}`);
    if (!(Number(e.m) > 0)) errors.push(`Edge ${e.from}-${e.to} has non-positive length (${e.m}m).`);
    if (Number(e.m) > 15) {
      const fromName = nodeMap.get(e.from)?.name || e.from;
      const toName = nodeMap.get(e.to)?.name || e.to;
      warnings.push(`Long un-beaconed span (${e.m}m) between "${fromName}" and "${toName}" (>15m). Consider adding an intermediate beacon.`);
    }
  }

  // Connectivity BFS (explicit edges + implicit same-name/same-type stairs/elevator links)
  const adj = new Map();
  for (const id of ids) adj.set(id, []);
  for (const e of edges) {
    if (ids.has(e.from) && ids.has(e.to)) {
      adj.get(e.from).push(e.to);
      adj.get(e.to).push(e.from);
    }
  }
  const transitions = nodes.filter((n) => n.type === 'stairs' || n.type === 'elevator');
  for (let i = 0; i < transitions.length; i++) {
    for (let j = i + 1; j < transitions.length; j++) {
      const a = transitions[i];
      const b = transitions[j];
      if ((a.floor ?? 1) === (b.floor ?? 1)) continue;
      if (a.type !== b.type) continue;
      if (String(a.name).toLowerCase() !== String(b.name).toLowerCase()) continue;
      adj.get(a.id).push(b.id);
      adj.get(b.id).push(a.id);
    }
  }

  const firstId = nodes[0].id;
  const seen = new Set([firstId]);
  const q = [firstId];
  while (q.length) {
    const cur = q.shift();
    for (const nb of adj.get(cur) || []) {
      if (!seen.has(nb)) {
        seen.add(nb);
        q.push(nb);
      }
    }
  }
  if (seen.size !== ids.size) {
    const unreachable = nodes
      .filter((n) => !seen.has(n.id))
      .slice(0, 5)
      .map((n) => `${n.name} (F${n.floor ?? 1})`);
    errors.push(
      `Graph is not fully connected (${seen.size}/${ids.size} reachable). Unreachable sample: ${unreachable.join(', ')}`
    );
  }

  // Accessibility checks
  const hasEntranceOrExit = nodes.some((n) => n.type === 'entrance' || n.type === 'exit');
  if (!hasEntranceOrExit) {
    warnings.push('No entrance or exit node found. Mark at least one entrance so Auto-walk & emergency exits work.');
  }

  const beaconCoveragePct = nodes.length ? Math.round((minors.size / nodes.length) * 100) : 0;
  let score = 100;
  score -= errors.length * 25;
  score -= Math.min(30, warnings.length * 4);
  if (beaconCoveragePct < 80) score -= 10;
  score = Math.max(0, Math.min(100, score));

  return {
    valid: errors.length === 0,
    score,
    errors,
    warnings,
    stats: computeStats(building),
  };
}

export function computeStats(building) {
  const nodes = building.nodes || [];
  const edges = building.edges || [];
  const floors = Array.from(new Set(nodes.map((n) => Number(n.floor ?? 1)))).sort((a, b) => a - b);
  const beaconCount = nodes.filter((n) => n.beaconMinor !== null && n.beaconMinor !== undefined).length;
  const destinationCount = nodes.filter((n) =>
    ['room', 'entrance', 'stairs', 'exit', 'elevator'].includes(n.type)
  ).length;
  const activeIncidents = (building.incidents || []).filter((i) => i.status === 'active');
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    floorCount: Math.max(floors.length, (building.floors || []).length),
    floors,
    beaconCount,
    destinationCount,
    activeIncidentCount: activeIncidents.length,
  };
}

export function edgeKey(a, b) {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

/**
 * Live-status-aware A* pathfinder matching NavGraph.kt + Router.findRoute().
 * Respects active incidents that disable nodes or block/penalize edges.
 */
export function findRouteWithStatus(building, startId, destId, strideM = 0.7) {
  const nodes = building.nodes || [];
  const edges = building.edges || [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  if (!nodeById.has(startId) || !nodeById.has(destId)) return null;
  if (startId === destId) {
    return { path: [startId], totalMeters: 0, totalSteps: 0, floorChanges: 0, avoidedIncidents: [] };
  }

  const activeIncidents = (building.incidents || []).filter((i) => i.status === 'active');
  const blockedNodes = new Set();
  const blockedEdges = new Set();
  const edgePenalties = new Map();

  for (const inc of activeIncidents) {
    if (inc.targetType === 'node' && inc.targetId) {
      if (inc.severity === 'closed') blockedNodes.add(inc.targetId);
    } else if (inc.targetType === 'edge' && inc.fromId && inc.toId) {
      const k = edgeKey(inc.fromId, inc.toId);
      if (inc.severity === 'closed') blockedEdges.add(k);
      else edgePenalties.set(k, (edgePenalties.get(k) || 0) + Number(inc.penaltyM || 20));
    }
  }

  if (blockedNodes.has(startId) || blockedNodes.has(destId)) return null;

  const adj = new Map();
  for (const n of nodes) adj.set(n.id, []);

  const addLink = (from, to, meters) => {
    const list = adj.get(from);
    if (list && !list.some((x) => x.to === to)) list.push({ to, baseMeters: meters });
  };

  for (const e of edges) {
    if (!nodeById.has(e.from) || !nodeById.has(e.to)) continue;
    if (blockedNodes.has(e.from) || blockedNodes.has(e.to)) continue;
    if (blockedEdges.has(edgeKey(e.from, e.to))) continue;
    const penalty = edgePenalties.get(edgeKey(e.from, e.to)) || 0;
    addLink(e.from, e.to, Number(e.m) + penalty);
    addLink(e.to, e.from, Number(e.m) + penalty);
  }

  const transitions = nodes.filter((n) => (n.type === 'stairs' || n.type === 'elevator') && !blockedNodes.has(n.id));
  for (let i = 0; i < transitions.length; i++) {
    for (let j = i + 1; j < transitions.length; j++) {
      const a = transitions[i];
      const b = transitions[j];
      if ((a.floor ?? 1) === (b.floor ?? 1)) continue;
      if (a.type !== b.type) continue;
      if (String(a.name).toLowerCase() !== String(b.name).toLowerCase()) continue;
      if (blockedEdges.has(edgeKey(a.id, b.id))) continue;
      addLink(a.id, b.id, IMPLICIT_STAIR_LINK_M);
      addLink(b.id, a.id, IMPLICIT_STAIR_LINK_M);
    }
  }

  const destNode = nodeById.get(destId);
  const heuristic = (id) => {
    const n = nodeById.get(id);
    if (!n || !destNode) return 0;
    return Math.hypot(n.x - destNode.x, n.y - destNode.y);
  };

  const gScore = new Map([[startId, 0]]);
  const cameFrom = new Map();
  const closed = new Set();
  const open = [{ id: startId, f: heuristic(startId) }];

  while (open.length) {
    open.sort((a, b) => a.f - b.f);
    const current = open.shift().id;
    if (current === destId) {
      const path = [destId];
      let cur = destId;
      while (cur !== startId) {
        cur = cameFrom.get(cur);
        if (!cur) return null;
        path.push(cur);
      }
      path.reverse();

      let totalMeters = 0;
      let floorChanges = 0;
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i];
        const b = path[i + 1];
        const link = (adj.get(a) || []).find((l) => l.to === b);
        totalMeters += link ? link.baseMeters : 0;
        if ((nodeById.get(a)?.floor ?? 1) !== (nodeById.get(b)?.floor ?? 1)) {
          floorChanges++;
        }
      }
      return {
        path,
        totalMeters: Number(totalMeters.toFixed(1)),
        totalSteps: Math.max(1, Math.ceil(totalMeters / strideM)),
        floorChanges,
        avoidedIncidents: activeIncidents.map((i) => i.title),
      };
    }
    if (closed.has(current)) continue;
    closed.add(current);

    for (const nb of adj.get(current) || []) {
      const fa = nodeById.get(current)?.floor ?? 1;
      const fb = nodeById.get(nb.to)?.floor ?? 1;
      const stepCost = nb.baseMeters + (fa !== fb ? FLOOR_TRANSITION_PENALTY_M : 0);
      const tentative = gScore.get(current) + stepCost;
      if (tentative < (gScore.get(nb.to) ?? Infinity)) {
        cameFrom.set(nb.to, current);
        gScore.set(nb.to, tentative);
        open.push({ id: nb.to, f: tentative + heuristic(nb.to) });
      }
    }
  }
  return null;
}

/**
 * Generates ready-to-flash Arduino ESP32 firmware matching hardware/esp32-beacon/esp32-beacon.ino.
 */
export function generateEsp32Sketch({ uuid, major, minor, txPower = -59, intervalMs = 300, nodeName = 'Beacon' }) {
  const advUnits = Math.max(32, Math.round(intervalMs / 0.625));
  return `/*
 * NavGuide ESP32 iBeacon Emitter — ${nodeName}
 * Auto-generated by NavGuide Institution Portal
 */
#include <BLEDevice.h>
#include <BLEUtils.h>
#include <BLEBeacon.h>

#define BEACON_UUID   "${uuid}"
#define BEACON_MAJOR  ${major}
#define BEACON_MINOR  ${minor}
#define TX_POWER      ${txPower}
#define ADV_INTERVAL_UNITS ${advUnits} // ~${intervalMs} ms

void setup() {
  Serial.begin(115200);
  BLEDevice::init("NavGuide-${minor}");
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  BLEBeacon beacon;
  beacon.setManufacturerId(0x004C);
  beacon.setProximityUUID(BLEUUID(BEACON_UUID));
  beacon.setMajor((uint16_t)BEACON_MAJOR);
  beacon.setMinor((uint16_t)BEACON_MINOR);
  beacon.setSignalPower((int8_t)TX_POWER);

  BLEAdvertisementData advData;
  advData.setFlags(0x1A);
  advData.setManufacturerData(beacon.getData());

  adv->setAdvertisementData(advData);
  adv->setMinInterval(ADV_INTERVAL_UNITS);
  adv->setMaxInterval(ADV_INTERVAL_UNITS);
  adv->setScanResponse(false);
  adv->start();
}

void loop() {
  delay(2000);
}
`;
}
