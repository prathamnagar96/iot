import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Link2,
  MousePointer,
  PlusCircle,
  Radio,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type {
  AuditResult,
  BeaconRecord,
  Building,
  FloorConfig,
  Institution,
  MapEdge,
  MapNode,
  NodeType,
} from '../types';
import { BeaconScannerModal } from './BeaconScannerModal';

interface Props {
  institution: Institution;
  building: Building;
  openScannerSignal?: number;
  onBuildingUpdated: (b: Building) => void;
  onNotify: (msg: string) => void;
}

type ToolMode = 'select' | 'add' | 'scan' | 'connect' | 'delete';

const NODE_COLORS: Record<NodeType, string> = {
  entrance: '#34d399',
  exit: '#22d3ee',
  room: '#60a5fa',
  stairs: '#c084fc',
  elevator: '#a78bfa',
  intersection: '#94a3b8',
  corridor: '#64748b',
};

const NODE_TYPES: NodeType[] = [
  'entrance',
  'room',
  'intersection',
  'corridor',
  'stairs',
  'elevator',
  'exit',
];

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
  if (l2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2));
  return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
}

export const MapStudioTab: React.FC<Props> = ({
  institution,
  building,
  openScannerSignal = 0,
  onBuildingUpdated,
  onNotify,
}) => {
  const [nodes, setNodes] = useState<MapNode[]>(building.nodes || []);
  const [edges, setEdges] = useState<MapEdge[]>(building.edges || []);
  const [floors, setFloors] = useState<FloorConfig[]>(building.floors || []);
  const [activeFloor, setActiveFloor] = useState<number>(
    building.floors?.[0]?.floorNumber ?? building.nodes?.[0]?.floor ?? 1
  );
  const [mode, setMode] = useState<ToolMode>('select');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFirstId, setConnectFirstId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [imgOpacity, setImgOpacity] = useState<number>(0.45);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [audit, setAudit] = useState<AuditResult | null>(null);
  const [scannerCoords, setScannerCoords] = useState<{ x: number; y: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const fileImgRef = useRef<HTMLInputElement | null>(null);
  const fileJsonRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setNodes(building.nodes || []);
    setEdges(building.edges || []);
    setFloors(building.floors || []);
    const validFloors = (building.floors || []).map((f) => f.floorNumber);
    if (validFloors.length && !validFloors.includes(activeFloor)) {
      setActiveFloor(validFloors[0]);
    }
    setSelectedNodeId(null);
    setConnectFirstId(null);
    setDirty(false);
    setAudit(null);
  }, [building.id]);

  const currentFloorCfg = useMemo(() => {
    return (
      floors.find((f) => f.floorNumber === activeFloor) || {
        floorNumber: activeFloor,
        label: `Floor ${activeFloor}`,
        widthM: building.widthM || 50,
        heightM: building.heightM || 35,
        pxPerM: building.pxPerM || 20,
        areaSqM: (building.widthM || 50) * (building.heightM || 35),
        imageUrl: null,
      }
    );
  }, [floors, activeFloor, building]);

  useEffect(() => {
    if (openScannerSignal > 0) {
      setMode('scan');
      setScannerCoords({
        x: Number((currentFloorCfg.widthM / 2).toFixed(1)),
        y: Number((currentFloorCfg.heightM / 2).toFixed(1)),
      });
    }
  }, [openScannerSignal]);

  const pxPerM = (currentFloorCfg.pxPerM || 20) * zoom;
  const canvasW = Math.max(400, Math.round((currentFloorCfg.widthM || 50) * pxPerM));
  const canvasH = Math.max(300, Math.round((currentFloorCfg.heightM || 35) * pxPerM));

  const floorNodes = useMemo(
    () => nodes.filter((n) => Number(n.floor ?? 1) === activeFloor),
    [nodes, activeFloor]
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const closedNodeIds = useMemo(() => {
    const s = new Set<string>();
    (building.incidents || [])
      .filter((i) => i.status === 'active' && i.targetType === 'node' && i.targetId)
      .forEach((i) => s.add(i.targetId!));
    return s;
  }, [building.incidents]);

  useEffect(() => {
    if (!currentFloorCfg.imageUrl) {
      bgImgRef.current = null;
      drawCanvas();
      return;
    }
    const img = new Image();
    img.onload = () => {
      bgImgRef.current = img;
      drawCanvas();
    };
    img.src = currentFloorCfg.imageUrl;
  }, [currentFloorCfg.imageUrl, activeFloor]);

  function drawCanvas() {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, cv.width, cv.height);

    if (bgImgRef.current) {
      ctx.save();
      ctx.globalAlpha = imgOpacity;
      ctx.drawImage(bgImgRef.current, 0, 0, cv.width, cv.height);
      ctx.restore();
    }

    const step = pxPerM * 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= cv.width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cv.height);
      ctx.stroke();
    }
    for (let y = 0; y <= cv.height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cv.width, y);
      ctx.stroke();
    }

    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    for (const e of edges) {
      const a = nodeById.get(e.from);
      const b = nodeById.get(e.to);
      if (!a || !b) continue;
      if (Number(a.floor ?? 1) !== activeFloor || Number(b.floor ?? 1) !== activeFloor) continue;
      const ax = a.x * pxPerM;
      const ay = a.y * pxPerM;
      const bx = b.x * pxPerM;
      const by = b.y * pxPerM;
      const isHighlight = selectedNodeId && (a.id === selectedNodeId || b.id === selectedNodeId);

      ctx.strokeStyle = isHighlight ? '#facc15' : 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = isHighlight ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      ctx.fillStyle = '#93c5fd';
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText(`${Number(e.m).toFixed(1)}m`, mx + 4, my - 4);
    }

    for (const n of floorNodes) {
      const cx = n.x * pxPerM;
      const cy = n.y * pxPerM;
      const r = 10;
      const isSel = n.id === selectedNodeId;
      const isConn = n.id === connectFirstId;
      const hasBeacon = n.beaconMinor !== null && n.beaconMinor !== undefined;
      const hasIncident = closedNodeIds.has(n.id);

      if (hasBeacon) {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = hasIncident ? '#f87171' : 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = NODE_COLORS[n.type] || '#60a5fa';
      ctx.fill();
      ctx.lineWidth = isSel || isConn ? 3 : 1.5;
      ctx.strokeStyle = isSel ? '#ffffff' : isConn ? '#f87171' : '#090d14';
      ctx.stroke();

      ctx.fillStyle = '#f1f5f9';
      ctx.font = isSel ? 'bold 12px Inter, sans-serif' : '11.5px Inter, sans-serif';
      const label = hasBeacon ? `${n.name} [#${n.beaconMinor}]` : n.name;
      ctx.fillText(label, cx + r + 7, cy + 4);
    }
  }

  useEffect(() => {
    drawCanvas();
  }, [nodes, edges, activeFloor, selectedNodeId, connectFirstId, zoom, imgOpacity, canvasW, canvasH, closedNodeIds]);

  function getMouseCanvasPos(evt: React.MouseEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current!;
    const rect = cv.getBoundingClientRect();
    return {
      px: evt.clientX - rect.left,
      py: evt.clientY - rect.top,
    };
  }

  function findHitNode(px: number, py: number): MapNode | null {
    return (
      floorNodes.find((n) => Math.hypot(n.x * pxPerM - px, n.y * pxPerM - py) <= 15) || null
    );
  }

  function findHitEdge(px: number, py: number): MapEdge | null {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      if (!a || !b) continue;
      if (Number(a.floor ?? 1) !== activeFloor || Number(b.floor ?? 1) !== activeFloor) continue;
      if (distToSegment(px, py, a.x * pxPerM, a.y * pxPerM, b.x * pxPerM, b.y * pxPerM) < 7) {
        return e;
      }
    }
    return null;
  }

  function nextMinor(): number {
    const used = new Set(
      nodes.map((n) => n.beaconMinor).filter((m): m is number => m !== null && m !== undefined)
    );
    let candidate = activeFloor === 1 ? 1 : activeFloor * 100 + 1;
    while (used.has(candidate)) candidate++;
    return candidate;
  }

  function handleCanvasMouseDown(evt: React.MouseEvent<HTMLCanvasElement>) {
    const { px, py } = getMouseCanvasPos(evt);
    const hit = findHitNode(px, py);

    if (mode === 'scan') {
      const mx = Number((px / pxPerM).toFixed(2));
      const my = Number((py / pxPerM).toFixed(2));
      setScannerCoords({ x: mx, y: my });
      return;
    }

    if (mode === 'add') {
      const mx = Number((px / pxPerM).toFixed(2));
      const my = Number((py / pxPerM).toFixed(2));
      const id = `node_f${activeFloor}_${Date.now().toString().slice(-4)}`;
      const newNode: MapNode = {
        id,
        x: mx,
        y: my,
        name: `Location ${nodes.length + 1}`,
        type: 'room',
        beaconMinor: nextMinor(),
        floor: activeFloor,
      };
      setNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(id);
      setDirty(true);
      return;
    }

    if (mode === 'connect') {
      if (!hit) return;
      if (!connectFirstId) {
        setConnectFirstId(hit.id);
      } else if (connectFirstId === hit.id) {
        setConnectFirstId(null);
      } else {
        const exists = edges.some(
          (e) =>
            (e.from === connectFirstId && e.to === hit.id) ||
            (e.from === hit.id && e.to === connectFirstId)
        );
        if (!exists) {
          const first = nodes.find((n) => n.id === connectFirstId)!;
          const dist = Number(Math.hypot(first.x - hit.x, first.y - hit.y).toFixed(2)) || 1;
          setEdges((prev) => [...prev, { from: connectFirstId, to: hit.id, m: dist }]);
          setDirty(true);
        }
        setConnectFirstId(null);
      }
      return;
    }

    if (mode === 'delete') {
      if (hit) {
        setNodes((prev) => prev.filter((n) => n.id !== hit.id));
        setEdges((prev) => prev.filter((e) => e.from !== hit.id && e.to !== hit.id));
        if (selectedNodeId === hit.id) setSelectedNodeId(null);
        setDirty(true);
      } else {
        const hitE = findHitEdge(px, py);
        if (hitE) {
          setEdges((prev) => prev.filter((e) => e !== hitE));
          setDirty(true);
        }
      }
      return;
    }

    if (hit) {
      setSelectedNodeId(hit.id);
      dragRef.current = { id: hit.id, dx: px - hit.x * pxPerM, dy: py - hit.y * pxPerM };
    } else {
      setSelectedNodeId(null);
    }
  }

  function handleCanvasMouseMove(evt: React.MouseEvent<HTMLCanvasElement>) {
    if (!dragRef.current) return;
    const { px, py } = getMouseCanvasPos(evt);
    const newX = Number(Math.max(0, Math.min(currentFloorCfg.widthM, (px - dragRef.current.dx) / pxPerM)).toFixed(2));
    const newY = Number(Math.max(0, Math.min(currentFloorCfg.heightM, (py - dragRef.current.dy) / pxPerM)).toFixed(2));
    const dragId = dragRef.current.id;
    setNodes((prev) => prev.map((n) => (n.id === dragId ? { ...n, x: newX, y: newY } : n)));
    setDirty(true);
  }

  function handleCanvasMouseUp() {
    dragRef.current = null;
  }

  function updateSelectedNode(patch: Partial<MapNode>) {
    if (!selectedNodeId) return;
    setNodes((prev) => prev.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n)));
    setDirty(true);
  }

  async function handleSaveMap() {
    setSaving(true);
    try {
      const res = await api.saveMap(building.id, { nodes, edges, floors });
      onBuildingUpdated(res.building);
      setAudit(res.audit);
      setDirty(false);
      onNotify('Floor map & BLE assignments saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handlePlaceScannedBeacon(payload: {
    x: number;
    y: number;
    floor: number;
    name: string;
    type: NodeType;
    minor: number;
    txPower: number;
    macAddress: string;
    hardwareType: string;
    mountingNote: string;
    autoConnectNearest: boolean;
  }) {
    const existingByMinor = nodes.find((n) => n.beaconMinor === payload.minor);
    const nodeId = existingByMinor?.id || `node_f${payload.floor}_${Date.now().toString().slice(-4)}`;

    const nextNode: MapNode = {
      id: nodeId,
      x: payload.x,
      y: payload.y,
      name: payload.name,
      type: payload.type,
      beaconMinor: payload.minor,
      floor: payload.floor,
    };

    const nextNodes = existingByMinor
      ? nodes.map((n) => (n.id === nodeId ? nextNode : n))
      : [...nodes, nextNode];

    let nextEdges = [...edges];
    if (payload.autoConnectNearest) {
      const candidates = nextNodes.filter(
        (n) => n.id !== nodeId && Number(n.floor ?? 1) === payload.floor
      );
      if (candidates.length > 0) {
        let nearest = candidates[0];
        let bestDist = Math.hypot(nearest.x - payload.x, nearest.y - payload.y);
        for (const c of candidates.slice(1)) {
          const d = Math.hypot(c.x - payload.x, c.y - payload.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = c;
          }
        }
        const alreadyLinked = nextEdges.some(
          (e) =>
            (e.from === nodeId && e.to === nearest.id) ||
            (e.from === nearest.id && e.to === nodeId)
        );
        if (!alreadyLinked) {
          nextEdges.push({
            from: nearest.id,
            to: nodeId,
            m: Number(Math.max(1, bestDist).toFixed(2)),
          });
        }
      }
    }

    const prevBeacons = (building.beacons || []).filter((b) => b.minor !== payload.minor);
    const newBeacon: BeaconRecord = {
      minor: payload.minor,
      nodeId,
      floor: payload.floor,
      hardwareType: payload.hardwareType,
      macAddress: payload.macAddress,
      txPower: payload.txPower,
      intervalMs: 300,
      mountingNote: payload.mountingNote,
      batteryStatus: 'healthy',
      installedAt: new Date().toISOString().slice(0, 10),
    };

    try {
      const res = await api.saveMap(building.id, {
        nodes: nextNodes,
        edges: nextEdges,
        floors,
        beacons: [...prevBeacons, newBeacon],
      });
      setNodes(res.building.nodes);
      setEdges(res.building.edges);
      onBuildingUpdated(res.building);
      setAudit(res.audit);
      setSelectedNodeId(nodeId);
      setDirty(false);
      setScannerCoords(null);
      onNotify(`Placed Beacon #${payload.minor} at "${payload.name}" (${payload.x}m, ${payload.y}m).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to place beacon');
    }
  }

  async function handleValidate() {
    try {
      if (dirty) {
        const res = await api.saveMap(building.id, { nodes, edges, floors });
        onBuildingUpdated(res.building);
        setAudit(res.audit);
        setDirty(false);
      } else {
        const res = await api.validateBuilding(building.id);
        setAudit(res);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Validation failed');
    }
  }

  async function handleExportJson() {
    try {
      const doc = await api.exportMapDocJson(building.id);
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${building.id}_map.json`;
      a.click();
      onNotify('Exported Android-ready MapDoc v1 JSON.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed');
    }
  }

  function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api.uploadFloorImage(building.id, activeFloor, String(reader.result));
        onBuildingUpdated(res.building);
        setFloors(res.building.floors);
        onNotify(`Uploaded floor plan for F${activeFloor}.`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Image upload failed');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleClearImage() {
    try {
      const res = await api.clearFloorImage(building.id, activeFloor);
      onBuildingUpdated(res.building);
      setFloors(res.building.floors);
      onNotify(`Cleared floor plan image on F${activeFloor}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear image');
    }
  }

  function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const res = await api.importMapDoc(building.id, parsed);
        onBuildingUpdated(res.building);
        setAudit(res.audit);
        onNotify(`Imported ${res.building.nodes.length} nodes & ${res.building.edges.length} edges.`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Invalid MapDoc JSON file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function handleAddQuickFloor() {
    const maxF = floors.reduce((m, f) => Math.max(m, f.floorNumber), 0);
    const nextNum = maxF + 1;
    const updatedFloors = [
      ...floors,
      {
        floorNumber: nextNum,
        label: `Floor ${nextNum} (F${nextNum})`,
        widthM: building.widthM || 50,
        heightM: building.heightM || 35,
        pxPerM: building.pxPerM || 20,
        areaSqM: (building.widthM || 50) * (building.heightM || 35),
        imageUrl: null,
      },
    ];
    try {
      const res = await api.updateBuilding(building.id, { floors: updatedFloors });
      onBuildingUpdated(res.building);
      setFloors(res.building.floors);
      setActiveFloor(nextNum);
      onNotify(`Added Floor ${nextNum}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add floor');
    }
  }

  const nodeEdges = useMemo(() => {
    if (!selectedNode) return [];
    return edges.filter((e) => e.from === selectedNode.id || e.to === selectedNode.id);
  }, [edges, selectedNode]);

  return (
    <div className="studio-grid">
      {/* Left: Toolbar + Canvas */}
      <div className="studio-left">
        {/* Floor selector & image controls */}
        <div className="studio-toolbar">
          <div className="tool-group">
            {floors.map((f) => (
              <button
                key={f.floorNumber}
                className={`btn sm ${activeFloor === f.floorNumber ? 'primary' : ''}`}
                onClick={() => {
                  setActiveFloor(f.floorNumber);
                  setSelectedNodeId(null);
                  setConnectFirstId(null);
                }}
              >
                F{f.floorNumber}
              </button>
            ))}
            <button className="btn sm" onClick={handleAddQuickFloor} title="Add Floor">
              + Floor
            </button>
            <span className="pill mono">
              {currentFloorCfg.widthM}m × {currentFloorCfg.heightM}m ({Math.round(currentFloorCfg.areaSqM)} m²)
            </span>
          </div>

          <div className="tool-group">
            <input
              ref={fileImgRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleImageUpload}
            />
            <button className="btn sm" onClick={() => fileImgRef.current?.click()}>
              <ImageIcon size={13} /> Upload Floor Plan
            </button>
            {currentFloorCfg.imageUrl && (
              <>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={imgOpacity}
                  onChange={(e) => setImgOpacity(Number(e.target.value))}
                  title="Floor plan opacity"
                  style={{ width: 70 }}
                />
                <button className="btn sm danger" onClick={handleClearImage}>
                  Clear Img
                </button>
              </>
            )}
          </div>
        </div>

        {/* Drawing Tools + Scan & Place + Save/Export */}
        <div className="studio-toolbar">
          <div className="tool-group">
            <button
              className={`btn sm ${mode === 'scan' ? 'primary' : 'blue'}`}
              onClick={() => {
                setMode('scan');
                setConnectFirstId(null);
              }}
              title="Click anywhere on the floor map to scan & pin a beacon there"
            >
              <Radio size={13} /> {mode === 'scan' ? 'Click Map to Scan Spot…' : 'Scan & Place Beacon'}
            </button>
            <button
              className={`btn sm ${mode === 'select' ? 'primary' : ''}`}
              onClick={() => {
                setMode('select');
                setConnectFirstId(null);
              }}
            >
              <MousePointer size={13} /> Select / Drag
            </button>
            <button
              className={`btn sm ${mode === 'add' ? 'primary' : ''}`}
              onClick={() => {
                setMode('add');
                setConnectFirstId(null);
              }}
            >
              <PlusCircle size={13} /> Add Node
            </button>
            <button
              className={`btn sm ${mode === 'connect' ? 'primary' : ''}`}
              onClick={() => {
                setMode('connect');
                setConnectFirstId(null);
              }}
            >
              <Link2 size={13} /> {connectFirstId ? 'Click 2nd Node…' : 'Connect Path'}
            </button>
            <button
              className={`btn sm ${mode === 'delete' ? 'danger' : ''}`}
              onClick={() => {
                setMode('delete');
                setConnectFirstId(null);
              }}
            >
              <Trash2 size={13} /> Delete
            </button>
            <select
              className="select"
              style={{ width: 84, padding: '4px 6px', fontSize: 12 }}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            >
              <option value={0.75}>75%</option>
              <option value={1}>100%</option>
              <option value={1.25}>125%</option>
              <option value={1.5}>150%</option>
            </select>
          </div>

          <div className="tool-group">
            <input
              ref={fileJsonRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleImportJson}
            />
            <button className="btn sm" onClick={() => fileJsonRef.current?.click()}>
              <Upload size={13} /> Import JSON
            </button>
            <button className="btn sm blue" onClick={handleValidate}>
              <ShieldCheck size={13} /> Validate
            </button>
            <button className="btn sm" onClick={handleExportJson}>
              <Download size={13} /> Export JSON
            </button>
            <button className="btn sm primary" onClick={handleSaveMap} disabled={saving}>
              <Save size={13} /> {saving ? 'Saving…' : dirty ? 'Save*' : 'Saved'}
            </button>
          </div>
        </div>

        {/* Canvas */}
        <div className="canvas-frame">
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
            style={{
              display: 'block',
              cursor: mode === 'add' || mode === 'scan' ? 'crosshair' : 'default',
            }}
          />
        </div>
      </div>

      {/* Right: Node Inspector & Audit */}
      <div className="studio-right">
        <div className="card">
          <div className="card-title">
            <span>Location &amp; Beacon Inspector</span>
            {selectedNode && <span className="pill mono">F{selectedNode.floor}</span>}
          </div>

          {!selectedNode ? (
            <div style={{ color: 'var(--text-dim)', fontSize: 12.5, lineHeight: 1.55 }}>
              Click <strong>Scan &amp; Place Beacon</strong> then tap where you are standing on the
              floor plan to detect a nearby BLE beacon and pin it to the map—or click any existing
              node to edit it.
            </div>
          ) : (
            <>
              <div className="field">
                <label>Location Name</label>
                <input
                  className="input"
                  value={selectedNode.name}
                  onChange={(e) => updateSelectedNode({ name: e.target.value })}
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Location Type</label>
                  <select
                    className="select"
                    value={selectedNode.type}
                    onChange={(e) => updateSelectedNode({ type: e.target.value as NodeType })}
                  >
                    {NODE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Floor #</label>
                  <input
                    className="input"
                    type="number"
                    value={selectedNode.floor}
                    onChange={(e) => updateSelectedNode({ floor: Number(e.target.value) || 1 })}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>X (meters)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.25"
                    value={selectedNode.x}
                    onChange={(e) => updateSelectedNode({ x: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>Y (meters)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.25"
                    value={selectedNode.y}
                    onChange={(e) => updateSelectedNode({ y: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="field">
                <label>BLE Beacon Minor ID</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input mono"
                    type="number"
                    placeholder="Blank = no beacon"
                    value={selectedNode.beaconMinor ?? ''}
                    onChange={(e) =>
                      updateSelectedNode({
                        beaconMinor: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                  <button
                    className="btn sm"
                    type="button"
                    onClick={() => updateSelectedNode({ beaconMinor: nextMinor() })}
                    title="Auto-assign next minor"
                  >
                    <Radio size={12} /> Auto
                  </button>
                </div>
              </div>

              <div style={{ marginTop: 10 }}>
                <div className="card-title" style={{ marginBottom: 6 }}>
                  Connected Paths ({nodeEdges.length})
                </div>
                {nodeEdges.map((edge, idx) => {
                  const otherId = edge.from === selectedNode.id ? edge.to : edge.from;
                  const otherName = nodes.find((n) => n.id === otherId)?.name || otherId;
                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        ↔ {otherName}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input
                          className="input mono"
                          type="number"
                          step="0.5"
                          min="0.5"
                          style={{ width: 64, padding: '4px 6px' }}
                          value={edge.m}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setEdges((prev) => prev.map((x) => (x === edge ? { ...x, m: val } : x)));
                            setDirty(true);
                          }}
                        />
                        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>m</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Validation & Audit Box */}
        <div className="card">
          <div className="card-title">
            <span>Validation &amp; Accessibility Audit</span>
            {audit && (
              <span className={`pill ${audit.valid ? 'green' : 'red'}`}>
                {audit.valid ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                Score {audit.score}/100
              </span>
            )}
          </div>

          {!audit ? (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
              Click <strong>Validate</strong> to check graph connectivity, unique BLE minors,
              multi-floor stair/lift pairs, and corridor beacon density.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              {audit.errors.length === 0 && (
                <div className="pill green">All MapDoc v1 rules passed — ready for NavGuide app!</div>
              )}
              {audit.errors.map((err, i) => (
                <div key={i} className="pill red" style={{ borderRadius: 8, whiteSpace: 'normal' }}>
                  {err}
                </div>
              ))}
              {audit.warnings.slice(0, 6).map((w, i) => (
                <div key={i} className="pill amber" style={{ borderRadius: 8, whiteSpace: 'normal' }}>
                  {w}
                </div>
              ))}
              {audit.warnings.length > 6 && (
                <div style={{ color: 'var(--text-dim)' }}>
                  +{audit.warnings.length - 6} more advisory warnings
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scan & Place Beacon Modal */}
      {scannerCoords && (
        <BeaconScannerModal
          institution={institution}
          building={building}
          floorNumber={activeFloor}
          initialCoords={scannerCoords}
          onClose={() => setScannerCoords(null)}
          onPlaceBeacon={handlePlaceScannedBeacon}
        />
      )}
    </div>
  );
};
