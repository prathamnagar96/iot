import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findRouteWithStatus,
  generateEsp32Sketch,
  toMapDocV1,
  validateAndAuditBuilding,
} from './mapEngine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const demoPath = path.resolve(__dirname, '../../app/src/main/assets/demo_map.json');
const demo = JSON.parse(fs.readFileSync(demoPath, 'utf8'));

const sampleInstitution = {
  id: 'inst_test',
  name: 'KJSIT Sion',
  uuid: demo.uuid,
};

test('validates bundled demo_map.json as valid and connected', () => {
  const building = {
    id: 'bldg_test',
    name: 'Main',
    major: 1,
    widthM: 60,
    heightM: 40,
    pxPerM: 20,
    floors: [{ floorNumber: 1 }, { floorNumber: 7 }, { floorNumber: 8 }],
    nodes: demo.nodes,
    edges: demo.edges,
    incidents: [],
  };
  const audit = validateAndAuditBuilding(sampleInstitution, building);
  assert.equal(audit.valid, true);
  assert.equal(audit.errors.length, 0);
  assert.equal(audit.stats.nodeCount, demo.nodes.length);
  assert.equal(audit.stats.beaconCount, demo.nodes.length);
});

test('detects duplicate beaconMinor and disconnected nodes', () => {
  const building = {
    id: 'bldg_bad',
    name: 'Bad',
    major: 1,
    nodes: [
      { id: 'a', x: 0, y: 0, name: 'Entry', type: 'entrance', beaconMinor: 1, floor: 1 },
      { id: 'b', x: 5, y: 0, name: 'Room 101', type: 'room', beaconMinor: 1, floor: 1 },
    ],
    edges: [],
    incidents: [],
  };
  const audit = validateAndAuditBuilding(sampleInstitution, building);
  assert.equal(audit.valid, false);
  assert.ok(audit.errors.some((e) => e.includes('Duplicate beaconMinor: 1')));
  assert.ok(audit.errors.some((e) => e.includes('not fully connected')));
});

test('live-status A* reroutes around closed node/elevator', () => {
  const building = {
    id: 'bldg_route',
    name: 'MultiFloor',
    major: 1,
    nodes: [
      { id: 'r1', x: 0, y: 0, name: 'Lobby', type: 'entrance', beaconMinor: 1, floor: 1 },
      { id: 'lift1', x: 4, y: 0, name: 'Main Lift', type: 'elevator', beaconMinor: 2, floor: 1 },
      { id: 'stair1', x: 0, y: 6, name: 'Stair A', type: 'stairs', beaconMinor: 3, floor: 1 },
      { id: 'lift2', x: 4, y: 0, name: 'Main Lift', type: 'elevator', beaconMinor: 4, floor: 2 },
      { id: 'stair2', x: 0, y: 6, name: 'Stair A', type: 'stairs', beaconMinor: 5, floor: 2 },
      { id: 'dest', x: 4, y: 6, name: 'Lab 201', type: 'room', beaconMinor: 6, floor: 2 },
    ],
    edges: [
      { from: 'r1', to: 'lift1', m: 4 },
      { from: 'r1', to: 'stair1', m: 6 },
      { from: 'lift2', to: 'dest', m: 6 },
      { from: 'stair2', to: 'dest', m: 4 },
    ],
    incidents: [],
  };

  const normalRoute = findRouteWithStatus(building, 'r1', 'dest');
  assert.ok(normalRoute);
  assert.ok(normalRoute.path.includes('lift1'));

  building.incidents = [
    {
      id: 'inc1',
      title: 'Main Lift out of service',
      targetType: 'node',
      targetId: 'lift1',
      severity: 'closed',
      status: 'active',
    },
  ];
  const detourRoute = findRouteWithStatus(building, 'r1', 'dest');
  assert.ok(detourRoute);
  assert.ok(!detourRoute.path.includes('lift1'));
  assert.ok(detourRoute.path.includes('stair1'));
  assert.equal(detourRoute.floorChanges, 1);
});

test('exports MapDoc v1 JSON and ESP32 sketch', () => {
  const building = {
    id: 'bldg_exp',
    name: 'North Wing',
    major: 2,
    widthM: 40,
    heightM: 25,
    pxPerM: 20,
    floors: [{ floorNumber: 1, widthM: 40, heightM: 25, pxPerM: 20 }],
    nodes: [{ id: 'n1', x: 2, y: 4, name: 'Gate', type: 'entrance', beaconMinor: 11, floor: 1 }],
    edges: [],
  };
  const doc = toMapDocV1(sampleInstitution, building);
  assert.equal(doc.schemaVersion, 1);
  assert.equal(doc.uuid, sampleInstitution.uuid);
  assert.equal(doc.nodes[0].beaconMinor, 11);

  const sketch = generateEsp32Sketch({
    uuid: sampleInstitution.uuid,
    major: 2,
    minor: 11,
    txPower: -59,
    intervalMs: 300,
    nodeName: 'Gate',
  });
  assert.ok(sketch.includes(`#define BEACON_UUID   "${sampleInstitution.uuid}"`));
  assert.ok(sketch.includes('#define BEACON_MAJOR  2'));
  assert.ok(sketch.includes('#define BEACON_MINOR  11'));
});
