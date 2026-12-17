import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import HeatControls from "./HeatControls.jsx";
import { formatEta, getRiskMeta } from "../utils.js";

const WORLD_SPAN = 56;
const PLANE_SIZE = 150;

function mercX(lng) {
  return (lng + 180) / 360;
}

function mercY(lat) {
  const clamped = Math.max(-85, Math.min(85, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function getProjection(bbox) {
  const [s, w, n, e] = bbox || [8, 68, 36, 92];
  const minX = mercX(w);
  const maxX = mercX(e);
  const minY = mercY(n);
  const maxY = mercY(s);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const span = Math.max(0.002, maxX - minX, maxY - minY);
  const scale = WORLD_SPAN / span;
  return { cx, cy, span, scale };
}

function projectCoord(lat, lng, proj) {
  const x = (mercX(lng) - proj.cx) * proj.scale;
  const z = (mercY(lat) - proj.cy) * proj.scale;
  return new THREE.Vector3(x, 0, z);
}

function buildMapTexture(proj, theme = "light", mapStyle = "street", onReady) {
  const canvasSize = 1024;
  const offscreen = document.createElement("canvas");
  offscreen.width = canvasSize;
  offscreen.height = canvasSize;
  const ctx = offscreen.getContext("2d");
  ctx.fillStyle = "#0b2632";
  ctx.fillRect(0, 0, canvasSize, canvasSize);

  const texture = new THREE.CanvasTexture(offscreen);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  const planeMercSpan = (PLANE_SIZE / WORLD_SPAN) * proj.span;
  const minMercX = proj.cx - planeMercSpan * 0.5;
  const maxMercX = proj.cx + planeMercSpan * 0.5;
  const minMercY = proj.cy - planeMercSpan * 0.5;
  const maxMercY = proj.cy + planeMercSpan * 0.5;

  // Pick zoom so ~4-6 tiles span the 3D ground plane
  let zoom = Math.round(Math.log2(5 / planeMercSpan));
  zoom = Math.max(2, Math.min(12, zoom));
  const nTiles = 2 ** zoom;

  const txMin = Math.floor(minMercX * nTiles);
  const txMax = Math.floor(maxMercX * nTiles);
  const tyMin = Math.max(0, Math.floor(minMercY * nTiles));
  const tyMax = Math.min(nTiles - 1, Math.floor(maxMercY * nTiles));

  let cancelled = false;
  const subdomains = ["a", "b", "c"];

  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
      const sub = subdomains[(wrappedX + ty) % 3];
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled) return;
        const tileMercX = tx / nTiles;
        const tileMercY = ty / nTiles;
        const tileMercW = 1 / nTiles;
        const px = ((tileMercX - minMercX) / planeMercSpan) * canvasSize;
        const py = ((tileMercY - minMercY) / planeMercSpan) * canvasSize;
        const pw = (tileMercW / planeMercSpan) * canvasSize;
        ctx.save();
        if (theme === "dark" && mapStyle !== "satellite") {
          ctx.filter = "invert(92%) hue-rotate(180deg) brightness(95%) contrast(90%)";
        }
        ctx.drawImage(img, px, py, pw + 0.8, pw + 0.8);
        ctx.restore();
        texture.needsUpdate = true;
        if (onReady) onReady();
      };
      img.src =
        mapStyle === "satellite"
          ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${wrappedX}`
          : `https://${sub}.tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`;
    }
  }

  return {
    texture,
    cancel: () => {
      cancelled = true;
    },
  };
}

function buildEarthGlobeTexture(theme = "light", mapStyle = "street") {
  const mercSize = 2048;
  const mercCanvas = document.createElement("canvas");
  mercCanvas.width = mercSize;
  mercCanvas.height = mercSize;
  const mCtx = mercCanvas.getContext("2d");
  mCtx.fillStyle = theme === "dark" ? "#061826" : "#1e4d6b";
  mCtx.fillRect(0, 0, mercSize, mercSize);

  const eqW = 2048;
  const eqH = 1024;
  const eqCanvas = document.createElement("canvas");
  eqCanvas.width = eqW;
  eqCanvas.height = eqH;
  const eCtx = eqCanvas.getContext("2d");
  eCtx.fillStyle = theme === "dark" ? "#061826" : "#1e4d6b";
  eCtx.fillRect(0, 0, eqW, eqH);

  const texture = new THREE.CanvasTexture(eqCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  let cancelled = false;
  const zoom = 3;
  const nTiles = 8;
  const tilePx = mercSize / nTiles;
  const subdomains = ["a", "b", "c"];
  let pendingUpdate = false;

  function projectMercToEquirect() {
    if (pendingUpdate || cancelled) return;
    pendingUpdate = true;
    requestAnimationFrame(() => {
      pendingUpdate = false;
      if (cancelled) return;
      for (let py = 0; py < eqH; py++) {
        const lat = 90 - (py / (eqH - 1)) * 180;
        const sy = Math.min(mercSize - 1, Math.max(0, Math.floor(mercY(lat) * mercSize)));
        eCtx.drawImage(mercCanvas, 0, sy, mercSize, 1, 0, py, eqW, 1);
      }
      texture.needsUpdate = true;
    });
  }

  for (let tx = 0; tx < nTiles; tx++) {
    for (let ty = 0; ty < nTiles; ty++) {
      const sub = subdomains[(tx + ty) % 3];
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled) return;
        mCtx.save();
        if (theme === "dark" && mapStyle !== "satellite") {
          mCtx.filter = "invert(90%) hue-rotate(195deg) saturate(155%) brightness(106%) contrast(114%)";
        } else if (mapStyle === "satellite") {
          mCtx.filter = "brightness(1.1) contrast(1.08) saturate(1.15)";
        }
        mCtx.drawImage(img, tx * tilePx, ty * tilePx, tilePx, tilePx);
        mCtx.restore();
        projectMercToEquirect();
      };
      img.src =
        mapStyle === "satellite"
          ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${tx}`
          : `https://${sub}.tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`;
    }
  }

  return {
    texture,
    cancel: () => {
      cancelled = true;
    },
  };
}

function latLngToSphere(lat, lng, radius) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

function buildCloudLayerTexture() {
  const w = 1024;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);

  // Soft procedural atmospheric cloud wisps
  for (let i = 0; i < 160; i++) {
    const cx = Math.random() * w;
    const cy = 40 + Math.random() * (h - 80);
    const rx = 24 + Math.random() * 75;
    const ry = 6 + Math.random() * 18;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.28)");
    grad.addColorStop(0.5, "rgba(224, 242, 254, 0.12)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function buildAsphaltTexture() {
  const w = 128;
  const h = 128;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");

  // Dark asphalt base
  ctx.fillStyle = "#2b3038";
  ctx.fillRect(0, 0, w, h);

  // Subtle asphalt grain
  for (let i = 0; i < 400; i++) {
    const gx = Math.random() * w;
    const gy = Math.random() * h;
    ctx.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.12)";
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp white shoulder edge lines (top & bottom of UV V-axis)
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(0, 6, w, 5);
  ctx.fillRect(0, h - 11, w, 5);

  // Dashed center lane divider along U-axis
  ctx.fillStyle = "#facc15";
  ctx.fillRect(14, h * 0.5 - 3, 44, 6);
  ctx.fillRect(78, h * 0.5 - 3, 36, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildRoadRibbonGeometry(points, width, yOffset) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const half = width * 0.5;
  let dist = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i > 0) {
      dist += p.distanceTo(points[i - 1]);
    }
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    // Perpendicular in XZ plane
    const nx = -tz;
    const nz = tx;

    positions.push(p.x + nx * half, yOffset, p.z + nz * half);
    positions.push(p.x - nx * half, yOffset, p.z - nz * half);

    const u = dist * 0.45;
    uvs.push(u, 0);
    uvs.push(u, 1);

    if (i > 0) {
      const b = (i - 1) * 2;
      indices.push(b, b + 1, b + 2);
      indices.push(b + 1, b + 3, b + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildTruckMesh() {
  const group = new THREE.Group();

  // Ground shadow halo
  const haloGeo = new THREE.CircleGeometry(1.7, 24);
  haloGeo.rotateX(-Math.PI / 2);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.25,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.position.y = 0.08;
  group.add(halo);

  // Chassis rails
  const chassisGeo = new THREE.BoxGeometry(0.9, 0.14, 4.4);
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  const chassis = new THREE.Mesh(chassisGeo, chassisMat);
  chassis.position.set(0, 0.3, -0.1);
  group.add(chassis);

  // Refrigerated Trailer
  const trailerGeo = new THREE.BoxGeometry(1.18, 1.12, 3.0);
  const trailerMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.28,
    metalness: 0.22,
  });
  const trailer = new THREE.Mesh(trailerGeo, trailerMat);
  trailer.position.set(0, 0.94, -0.85);
  group.add(trailer);

  // Brand side stripe
  const stripeGeo = new THREE.BoxGeometry(1.2, 0.22, 3.02);
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0x063d4d,
    emissive: 0x063d4d,
    emissiveIntensity: 0.25,
  });
  const stripe = new THREE.Mesh(stripeGeo, stripeMat);
  stripe.position.set(0, 0.92, -0.85);
  group.add(stripe);

  // Trailer Roof Trim, Ribs & Directional Roof Stripe (looks crisp from Top-Down)
  const roofTrimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.55,
    roughness: 0.28,
  });
  [-0.54, 0.54].forEach((xOff) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 3.0), roofTrimMat);
    rail.position.set(xOff, 1.52, -0.85);
    group.add(rail);
  });
  [-1.9, -1.3, -0.7, -0.1, 0.25].forEach((zOff) => {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.03, 0.08), roofTrimMat);
    rib.position.set(0, 1.51, zOff);
    group.add(rib);
  });

  // Top-down directional stripe & forward chevron on trailer roof
  const topStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.03, 2.55),
    new THREE.MeshStandardMaterial({ color: 0x063d4d, emissive: 0x0ea5e9, emissiveIntensity: 0.25 })
  );
  topStripe.position.set(0, 1.515, -0.95);
  group.add(topStripe);

  const arrowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const arrowCone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.42, 4), arrowMat);
  arrowCone.rotation.x = Math.PI * 0.5;
  arrowCone.rotation.y = Math.PI * 0.25;
  arrowCone.scale.set(1, 0.12, 1);
  arrowCone.position.set(0, 1.53, 0.42);
  group.add(arrowCone);

  // Rooftop Reefer / AC Cooling Pod on front of trailer
  const reefer = new THREE.Mesh(
    new THREE.BoxGeometry(0.74, 0.2, 0.52),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.3 })
  );
  reefer.position.set(0, 1.58, 0.48);
  group.add(reefer);
  const reeferVent = new THREE.Mesh(
    new THREE.BoxGeometry(0.54, 0.05, 0.28),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
  );
  reeferVent.position.set(0, 1.69, 0.48);
  group.add(reeferVent);

  // Trailer Roof Corner Marker Lights
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  const redMarkerMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  [-0.52, 0.52].forEach((xOff) => {
    const frontMk = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.08), amberMat);
    frontMk.position.set(xOff, 1.54, 0.6);
    group.add(frontMk);
    const rearMk = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.08), redMarkerMat);
    rearMk.position.set(xOff, 1.54, -2.3);
    group.add(rearMk);
  });

  // Sleeper Cab
  const cabGeo = new THREE.BoxGeometry(1.08, 0.98, 1.05);
  const cabMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x0369a1,
    emissiveIntensity: 0.4,
    roughness: 0.22,
    metalness: 0.5,
  });
  const cab = new THREE.Mesh(cabGeo, cabMat);
  cab.position.set(0, 0.85, 1.25);
  group.add(cab);

  // Aerodynamic Roof Deflector + Sunroof Skylight + Cab Clearance Lights
  const roofGeo = new THREE.BoxGeometry(1.0, 0.22, 0.82);
  const roof = new THREE.Mesh(roofGeo, cabMat);
  roof.position.set(0, 1.42, 1.12);
  roof.rotation.x = 0.24;
  group.add(roof);

  const skylight = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.05, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.7, roughness: 0.1 })
  );
  skylight.position.set(0, 1.52, 1.18);
  skylight.rotation.x = 0.24;
  group.add(skylight);

  [-0.3, 0, 0.3].forEach((xOff) => {
    const cabLight = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.07), amberMat);
    cabLight.position.set(xOff, 1.41, 1.64);
    group.add(cabLight);
  });

  // Side Mirrors (give authentic semi-truck silhouette from top view)
  const mirrorMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.8, roughness: 0.2 });
  [-0.64, 0.64].forEach((xOff) => {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.08), mirrorMat);
    mirror.position.set(xOff, 1.02, 1.68);
    group.add(mirror);
  });

  // Sloped Engine Hood
  const hoodGeo = new THREE.BoxGeometry(0.98, 0.6, 0.78);
  const hood = new THREE.Mesh(hoodGeo, cabMat);
  hood.position.set(0, 0.66, 2.05);
  group.add(hood);

  // Chrome Grille & Front Bumper
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.85,
    roughness: 0.18,
  });
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.46, 0.08), chromeMat);
  grille.position.set(0, 0.64, 2.45);
  group.add(grille);

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.16, 0.14), chromeMat);
  bumper.position.set(0, 0.34, 2.46);
  group.add(bumper);

  // Twin Vertical Chrome Exhaust Stacks
  const stackGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.15, 8);
  [-0.56, 0.56].forEach((xOff) => {
    const stack = new THREE.Mesh(stackGeo, chromeMat);
    stack.position.set(xOff, 1.18, 0.78);
    group.add(stack);
  });

  // Windshield
  const glassMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.34, 0.08), glassMat);
  glass.position.set(0, 1.06, 1.78);
  group.add(glass);

  // LED Headlights & Red Taillights
  const headLightMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  [-0.38, 0.38].forEach((xOff) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.06), headLightMat);
    hl.position.set(xOff, 0.48, 2.46);
    group.add(hl);
  });

  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  [-0.42, 0.42].forEach((xOff) => {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.06), tailLightMat);
    tl.position.set(xOff, 0.44, -2.36);
    group.add(tl);
  });

  // Rubber Tires + Alloy Hubs
  const tireGeo = new THREE.CylinderGeometry(0.24, 0.24, 1.26, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
  const hubGeo = new THREE.CylinderGeometry(0.12, 0.12, 1.29, 10);
  hubGeo.rotateZ(Math.PI / 2);

  [-2.0, -1.35, 0.85, 1.35, 2.05].forEach((zOff) => {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(0, 0.24, zOff);
    group.add(tire);
    const hub = new THREE.Mesh(hubGeo, chromeMat);
    hub.position.set(0, 0.24, zOff);
    group.add(hub);
  });

  return group;
}

export default function Corridor3DView({
  plan,
  previewLocations,
  selectedRouteId,
  onSelectRoute,
  focusedCheckpoint,
  theme = "light",
  mapStyle = "street",
  heatHour,
  onHeatHourChange,
  heatPlaying,
  onToggleHeatPlay,
  heatVisible,
  onToggleHeatVisible,
}) {
  const mountRef = useRef(null);
  const sceneStateRef = useRef({
    camera: null,
    controls: null,
    chaseCam: false,
    truckCurve: null,
    truckT: 0,
    heatMeshes: [],
    mapMesh: null,
    gridHelper: null,
    proj: null,
  });

  const [chaseCam, setChaseCam] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [truckPaused, setTruckPaused] = useState(false);
  const [truckSpeed, setTruckSpeed] = useState(1);
  const [hoveredCp, setHoveredCp] = useState(null);
  const [telemetry, setTelemetry] = useState(null);

  const selectedRoute = plan?.routes?.find((r) => r.id === selectedRouteId) || null;

  useEffect(() => {
    sceneStateRef.current.chaseCam = chaseCam;
  }, [chaseCam]);

  useEffect(() => {
    sceneStateRef.current.truckPaused = truckPaused;
    sceneStateRef.current.truckSpeed = truckSpeed;
  }, [truckPaused, truckSpeed]);

  // Toggle map texture vs dark tactical grid instantaneously without rebuilding 3D scene
  useEffect(() => {
    const { mapMesh, gridHelper } = sceneStateRef.current;
    if (mapMesh) mapMesh.visible = showMap;
    if (gridHelper) gridHelper.visible = !showMap;
  }, [showMap]);

  // Main Three.js scene lifecycle
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    // Compute active bbox: full plan bbox, or preview bbox around Origin (+ any stops/dest)
    let activeBbox = plan?.bbox || null;
    if (!activeBbox && previewLocations?.origin) {
      const pts = [previewLocations.origin, ...(previewLocations.stops || [])];
      if (previewLocations.destination) pts.push(previewLocations.destination);
      const lats = pts.map((p) => p.lat);
      const lngs = pts.map((p) => p.lng);
      const pad = pts.length === 1 ? 1.2 : 0.8;
      activeBbox = [
        Math.min(...lats) - pad,
        Math.min(...lngs) - pad,
        Math.max(...lats) + pad,
        Math.max(...lngs) + pad,
      ];
    }

    const showMapScene = Boolean(plan || previewLocations?.origin);
    const proj = getProjection(activeBbox);
    sceneStateRef.current.proj = proj;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1f29);
    scene.fog = new THREE.FogExp2(0x0b1f29, 0.0052);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 450);
    if (showMapScene) {
      camera.position.set(0, 38, 48);
    } else {
      camera.position.set(0, 11, 46);
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 8;
    controls.maxDistance = 135;

    sceneStateRef.current.camera = camera;
    sceneStateRef.current.controls = controls;

    // Lighting
    scene.add(new THREE.AmbientLight(0xffffff, 1.05));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight.position.set(35, 65, 30);
    scene.add(dirLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
    rimLight.position.set(-30, 25, -40);
    scene.add(rimLight);

    // 1. Idle 3D Earth Globe (when no Origin is selected yet) OR Corridor Map Ground
    let mapLoader = null;
    let globeMesh = null;
    let cloudMesh = null;
    let orbitalRing = null;
    const globePulses = [];

    if (!showMapScene) {
      mapLoader = buildEarthGlobeTexture(theme, mapStyle);
      const globeGroup = new THREE.Group();
      globeGroup.position.set(3.5, 0, 0); // Frame cleanly to the right of the floating drawer
      globeGroup.rotation.y = -2.15;
      globeGroup.rotation.z = 0.14;
      scene.add(globeGroup);

      const R = 14.8;
      const globeGeo = new THREE.SphereGeometry(R, 72, 54);
      const globeMat = new THREE.MeshPhongMaterial({
        map: mapLoader.texture,
        specular: new THREE.Color(0x38bdf8),
        shininess: 22,
      });
      globeGroup.add(new THREE.Mesh(globeGeo, globeMat));

      // Drifting translucent cloud layer for atmospheric parallax
      const cloudTex = buildCloudLayerTexture();
      const cloudGeo = new THREE.SphereGeometry(R * 1.022, 64, 48);
      const cloudMat = new THREE.MeshStandardMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        roughness: 1,
      });
      cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
      globeGroup.add(cloudMesh);

      // Subtle lat/lon graticule cage
      const gratGeo = new THREE.SphereGeometry(R + 0.08, 24, 16);
      const gratMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.055,
      });
      globeGroup.add(new THREE.Mesh(gratGeo, gratMat));

      // Global Weather Visual Indicators on the idle globe (Wind streams, Storm cells, Snow zones, Heat bands)
      const weatherHubs = [
        { lat: 41.0, lng: -104.0, type: "wind", color: 0x38bdf8 },   // High Plains Wind
        { lat: 64.0, lng: -18.0, type: "snow", color: 0xe0f2fe },    // North Atlantic Snow
        { lat: 25.0, lng: -78.0, type: "storm", color: 0xa855f7 },   // Atlantic Storm
        { lat: 24.0, lng: 54.0, type: "heat", color: 0xf97316 },     // Middle East Heat
        { lat: 13.0, lng: 80.2, type: "storm", color: 0x6366f1 },    // Bay of Bengal Storm
        { lat: 46.0, lng: 90.0, type: "wind", color: 0x38bdf8 },     // Central Asia Wind
      ];
      weatherHubs.forEach((wh, idx) => {
        const pos = latLngToSphere(wh.lat, wh.lng, R + 0.35);
        const normal = pos.clone().normalize();
        const ringGeo = new THREE.RingGeometry(0.45, 0.85, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: wh.color,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.78,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.copy(pos);
        ring.lookAt(pos.clone().add(normal));
        globeGroup.add(ring);

        const coreGeo =
          wh.type === "snow"
            ? new THREE.OctahedronGeometry(0.32, 0)
            : new THREE.SphereGeometry(0.28, 12, 12);
        const core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({ color: wh.color }));
        core.position.copy(pos.clone().addScaledVector(normal, 0.25));
        globeGroup.add(core);

        // Wind/jetstream arc for wind hubs
        if (wh.type === "wind") {
          const p2 = latLngToSphere(wh.lat + 4, wh.lng + 22, R + 0.35);
          const mid = pos.clone().add(p2).multiplyScalar(0.5).normalize().multiplyScalar(R + 1.4);
          const curve = new THREE.QuadraticBezierCurve3(pos, mid, p2);
          const arc = new THREE.Mesh(
            new THREE.TubeGeometry(curve, 20, 0.06, 6, false),
            new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65 })
          );
          globeGroup.add(arc);
          const pulse = new THREE.Mesh(
            new THREE.SphereGeometry(0.18, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xbae6fd })
          );
          globeGroup.add(pulse);
          globePulses.push({ mesh: pulse, curve, t: (idx * 0.25) % 1 });
        }
      });

      // Soft Fresnel Atmospheric Rim Shader
      const atmoGeo = new THREE.SphereGeometry(R * 1.13, 64, 48);
      const atmoMat = new THREE.ShaderMaterial({
        vertexShader: `
          varying vec3 vNormal;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vNormal;
          void main() {
            float intensity = pow(0.66 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.2);
            gl_FragColor = vec4(0.22, 0.74, 0.97, 1.0) * intensity * 0.9;
          }
        `,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
      });
      const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
      atmoMesh.position.copy(globeGroup.position);
      scene.add(atmoMesh);

      // Subtle aerospace orbital telemetry ring
      const ringGeo = new THREE.TorusGeometry(R * 1.24, 0.035, 8, 128);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.22,
      });
      orbitalRing = new THREE.Mesh(ringGeo, ringMat);
      orbitalRing.position.copy(globeGroup.position);
      orbitalRing.rotation.x = 1.15;
      orbitalRing.rotation.y = 0.25;
      scene.add(orbitalRing);

      // Crisp starfield around the globe
      const starGeo = new THREE.BufferGeometry();
      const starPos = new Float32Array(450 * 3);
      for (let i = 0; i < 450; i++) {
        const r = 65 + Math.random() * 65;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        starPos[i * 3 + 2] = r * Math.cos(phi);
      }
      starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
      scene.add(
        new THREE.Points(
          starGeo,
          new THREE.PointsMaterial({ color: 0xe2e8f0, size: 0.42, transparent: true, opacity: 0.78 })
        )
      );
      globeMesh = globeGroup;
      controls.target.copy(globeGroup.position);
      sceneStateRef.current.mapMesh = globeGroup;
      sceneStateRef.current.gridHelper = null;
    } else {
      // Real Map Ground Plane (OSM or Esri Satellite tiles mapped to exact Mercator bbox)
      mapLoader = buildMapTexture(proj, theme, mapStyle);
      const mapGeo = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
      mapGeo.rotateX(-Math.PI / 2);
      const mapMat = new THREE.MeshStandardMaterial({
        map: mapLoader.texture,
        roughness: 0.92,
        metalness: 0.05,
      });
      const mapMesh = new THREE.Mesh(mapGeo, mapMat);
      mapMesh.position.y = -0.05;
      mapMesh.visible = showMap;
      scene.add(mapMesh);
      sceneStateRef.current.mapMesh = mapMesh;

      // Dark Tactical Grid Fallback (visible when user turns off Map)
      const grid = new THREE.GridHelper(PLANE_SIZE, 48, 0x164e63, 0x0e3442);
      grid.position.y = -0.04;
      grid.visible = !showMap;
      scene.add(grid);
      sceneStateRef.current.gridHelper = grid;
    }

    // Dynamic groups
    const routeGroup = new THREE.Group();
    const heatGroup = new THREE.Group();
    const truck = buildTruckMesh();
    truck.visible = false;
    scene.add(routeGroup, heatGroup, truck);

    const pickables = [];
    const stopGems = [];
    const shatterShards = [];
    const shatterGroup = new THREE.Group();
    scene.add(shatterGroup);
    const asphaltTex = buildAsphaltTexture();

    // Preview pins when Origin (+ optional Stops/Dest) are picked before full plan loads
    if (!plan && previewLocations?.origin) {
      const addPreviewTeardrop = (pt, color, emissive) => {
        const pos = projectCoord(pt.lat, pt.lng, proj);
        const ringGeo = new THREE.RingGeometry(0.6, 0.92, 32);
        ringGeo.rotateX(-Math.PI / 2);
        const ring = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
        );
        ring.position.set(pos.x, 0.14, pos.z);
        routeGroup.add(ring);

        const pinMat = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0.45, roughness: 0.25 });
        const coneGeo = new THREE.ConeGeometry(0.56, 1.45, 20);
        coneGeo.rotateX(Math.PI);
        const cone = new THREE.Mesh(coneGeo, pinMat);
        cone.position.set(pos.x, 1.0, pos.z);
        routeGroup.add(cone);

        const head = new THREE.Mesh(new THREE.SphereGeometry(0.6, 20, 20), pinMat);
        head.position.set(pos.x, 1.85, pos.z);
        routeGroup.add(head);

        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        dot.position.set(pos.x, 1.85, pos.z);
        routeGroup.add(dot);
      };

      addPreviewTeardrop(previewLocations.origin, 0x0ea5e9, 0x0369a1);
      if (previewLocations.destination) {
        addPreviewTeardrop(previewLocations.destination, 0xdc2626, 0x991b1b);
      }
      (previewLocations.stops || []).forEach((stop) => {
        const pos = projectCoord(stop.lat, stop.lng, proj);
        const diamond = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.62, 0),
          new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.6 })
        );
        diamond.position.set(pos.x, 1.25, pos.z);
        routeGroup.add(diamond);
      });
    }

    function spawnGemShatter(originPos) {
      const shardGeo = new THREE.TetrahedronGeometry(0.24, 0);
      for (let i = 0; i < 28; i++) {
        const shardMat = new THREE.MeshStandardMaterial({
          color: i % 3 === 0 ? 0xfef08a : 0xf59e0b,
          emissive: 0xd97706,
          emissiveIntensity: 0.75,
          transparent: true,
          opacity: 1,
          roughness: 0.2,
        });
        const shard = new THREE.Mesh(shardGeo, shardMat);
        shard.position.set(originPos.x, 1.15, originPos.z);
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.08 + Math.random() * 0.18;
        shatterGroup.add(shard);
        shatterShards.push({
          mesh: shard,
          vx: Math.cos(angle) * speed,
          vy: 0.12 + Math.random() * 0.22,
          vz: Math.sin(angle) * speed,
          rx: (Math.random() - 0.5) * 0.3,
          ry: (Math.random() - 0.5) * 0.3,
          life: 1.0,
        });
      }
    }

    if (plan && plan.bbox && plan.routes) {
      // Non-selected routes: realistic 3D asphalt highway ribbons with lane markings
      plan.routes
        .filter((r) => r.id !== selectedRouteId)
        .forEach((route) => {
          const pts = route.segments
            .flatMap((s) => s.coords)
            .map(([lat, lng]) => projectCoord(lat, lng, proj));
          if (pts.length >= 2) {
            const roadGeo = buildRoadRibbonGeometry(pts, 0.56, 0.16);
            const roadMat = new THREE.MeshStandardMaterial({
              map: asphaltTex,
              roughness: 0.85,
              metalness: 0.05,
              transparent: true,
              opacity: 0.9,
              side: THREE.DoubleSide,
            });
            const mesh = new THREE.Mesh(roadGeo, roadMat);
            mesh.userData = { selectRouteId: route.id };
            routeGroup.add(mesh);
            pickables.push(mesh);
          }
        });

      // Selected route: wide asphalt highway bed + risk-colored center overlay
      if (selectedRoute) {
        const allTrackPts = [];
        selectedRoute.segments.forEach((seg) => {
          const pts = seg.coords.map(([lat, lng]) => {
            const p = projectCoord(lat, lng, proj);
            p.y = 0.24;
            return p;
          });
          allTrackPts.push(...pts);
          if (pts.length >= 2) {
            // Asphalt highway bed underneath
            const bedGeo = buildRoadRibbonGeometry(pts, 0.72, 0.19);
            const bedMat = new THREE.MeshStandardMaterial({
              map: asphaltTex,
              roughness: 0.8,
              metalness: 0.05,
              side: THREE.DoubleSide,
            });
            routeGroup.add(new THREE.Mesh(bedGeo, bedMat));

            // Sleek risk-colored ribbon along the road center
            const riskGeo = buildRoadRibbonGeometry(pts, 0.3, 0.23);
            const meta = getRiskMeta(seg.level);
            const riskMat = new THREE.MeshStandardMaterial({
              color: meta.color,
              emissive: meta.color,
              emissiveIntensity: 0.45,
              roughness: 0.3,
              transparent: true,
              opacity: 0.92,
              side: THREE.DoubleSide,
            });
            routeGroup.add(new THREE.Mesh(riskGeo, riskMat));
          }
        });

        if (allTrackPts.length >= 2) {
          sceneStateRef.current.truckCurve = new THREE.CatmullRomCurve3(allTrackPts);
          sceneStateRef.current.truckT = 0;
          truck.visible = true;
        }

        // Origin & Destination 3D Teardrop Pins (Teal for Origin, Red for Destination)
        const firstCp = selectedRoute.checkpoints[0];
        const lastCp = selectedRoute.checkpoints[selectedRoute.checkpoints.length - 1];
        [
          { cp: firstCp, color: 0x0ea5e9, emissive: 0x0369a1 },
          { cp: lastCp, color: 0xdc2626, emissive: 0x991b1b },
        ].forEach(({ cp, color, emissive }) => {
          if (!cp) return;
          const pos = projectCoord(cp.lat, cp.lng, proj);

          const ringGeo = new THREE.RingGeometry(0.6, 0.92, 32);
          ringGeo.rotateX(-Math.PI / 2);
          const ringMat = new THREE.MeshBasicMaterial({
            color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.set(pos.x, 0.14, pos.z);
          routeGroup.add(ring);

          const coneGeo = new THREE.ConeGeometry(0.56, 1.45, 20);
          coneGeo.rotateX(Math.PI);
          const pinMat = new THREE.MeshStandardMaterial({
            color,
            emissive,
            emissiveIntensity: 0.45,
            roughness: 0.25,
            metalness: 0.2,
          });
          const cone = new THREE.Mesh(coneGeo, pinMat);
          cone.position.set(pos.x, 1.0, pos.z);
          routeGroup.add(cone);

          const headGeo = new THREE.SphereGeometry(0.6, 20, 20);
          const head = new THREE.Mesh(headGeo, pinMat);
          head.position.set(pos.x, 1.85, pos.z);
          routeGroup.add(head);

          const dotGeo = new THREE.SphereGeometry(0.24, 12, 12);
          const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
          const dot = new THREE.Mesh(dotGeo, dotMat);
          dot.position.set(pos.x, 1.85, pos.z);
          routeGroup.add(dot);
        });

        // Intermediate Stop 3D Markers (Distinct Amber/Gold Diamond Waypoints)
        (plan.stops || []).forEach((stop) => {
          const pos = projectCoord(stop.lat, stop.lng, proj);

          const ringGeo = new THREE.RingGeometry(0.48, 0.76, 28);
          ringGeo.rotateX(-Math.PI / 2);
          const ringMat = new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.set(pos.x, 0.14, pos.z);
          routeGroup.add(ring);

          const puckGeo = new THREE.CylinderGeometry(0.32, 0.38, 0.18, 20);
          const puckMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
          const puck = new THREE.Mesh(puckGeo, puckMat);
          puck.position.set(pos.x, 0.2, pos.z);
          routeGroup.add(puck);

          const diamondGeo = new THREE.OctahedronGeometry(0.62, 0);
          const diamondMat = new THREE.MeshStandardMaterial({
            color: 0xf59e0b,
            emissive: 0xd97706,
            emissiveIntensity: 0.6,
            roughness: 0.18,
            metalness: 0.4,
          });
          const diamond = new THREE.Mesh(diamondGeo, diamondMat);
          diamond.position.set(pos.x, 1.25, pos.z);
          diamond.scale.set(0.95, 1.3, 0.95);
          diamond.userData = { stop };
          routeGroup.add(diamond);

          stopGems.push({ mesh: diamond, pos, collected: false });
          pickables.push(diamond);
        });

        // Clean Checkpoint Nodes (subtle sleek markers for Low, elevated glowing beacons for Moderate+)
        selectedRoute.checkpoints.forEach((cp) => {
          const pos = projectCoord(cp.lat, cp.lng, proj);
          const meta = getRiskMeta(cp.level);

          if (cp.level === 0) {
            const dotGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.12, 16);
            const dotMat = new THREE.MeshStandardMaterial({
              color: 0xffffff,
              emissive: meta.color,
              emissiveIntensity: 0.6,
            });
            const dot = new THREE.Mesh(dotGeo, dotMat);
            dot.position.set(pos.x, 0.34, pos.z);
            dot.userData = { cp, routeLabel: selectedRoute.label };
            routeGroup.add(dot);
            pickables.push(dot);
          } else {
            const towerH = 0.8 + cp.level * 1.45;
            const towerGeo = new THREE.CylinderGeometry(0.14, 0.24, towerH, 12);
            const towerMat = new THREE.MeshStandardMaterial({
              color: meta.color,
              emissive: meta.color,
              emissiveIntensity: 0.55,
              roughness: 0.2,
            });
            const tower = new THREE.Mesh(towerGeo, towerMat);
            tower.position.set(pos.x, 0.28 + towerH * 0.5, pos.z);
            tower.userData = { cp, routeLabel: selectedRoute.label };
            routeGroup.add(tower);

            const capGeo = new THREE.SphereGeometry(0.28, 12, 12);
            const cap = new THREE.Mesh(capGeo, towerMat);
            cap.position.set(pos.x, 0.28 + towerH, pos.z);
            cap.userData = { cp, routeLabel: selectedRoute.label };
            routeGroup.add(cap);

            pickables.push(tower, cap);
          }

          // 3D Weather Phenomenon Halos at checkpoints (Wind, Snow, Storm, Heat)
          if (cp.wind_mph >= 25) {
            const wRingGeo = new THREE.TorusGeometry(0.65, 0.05, 8, 24);
            wRingGeo.rotateX(Math.PI / 2);
            const wRing = new THREE.Mesh(
              wRingGeo,
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.8 })
            );
            wRing.position.set(pos.x, 1.35, pos.z);
            routeGroup.add(wRing);
          }
          if (cp.snow_in_hr >= 0.5) {
            const snowCrystal = new THREE.Mesh(
              new THREE.OctahedronGeometry(0.4, 0),
              new THREE.MeshStandardMaterial({ color: 0xe0f2fe, emissive: 0x7dd3fc, emissiveIntensity: 0.6 })
            );
            snowCrystal.position.set(pos.x, 2.2, pos.z);
            routeGroup.add(snowCrystal);
          }
          if (cp.rain_in_hr >= 0.25) {
            const stormRingGeo = new THREE.RingGeometry(0.55, 0.85, 20);
            stormRingGeo.rotateX(-Math.PI / 2);
            const stormRing = new THREE.Mesh(
              stormRingGeo,
              new THREE.MeshBasicMaterial({ color: 0x818cf8, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
            );
            stormRing.position.set(pos.x, 0.2, pos.z);
            routeGroup.add(stormRing);
          }
          if (cp.temp_f >= 90) {
            const heatRingGeo = new THREE.RingGeometry(0.6, 0.9, 20);
            heatRingGeo.rotateX(-Math.PI / 2);
            const heatRing = new THREE.Mesh(
              heatRingGeo,
              new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
            );
            heatRing.position.set(pos.x, 0.18, pos.z);
            routeGroup.add(heatRing);
          }
        });
      }

      // 3D Heatmap Discs
      const heatMeshes = [];
      if (plan.heatmap && plan.heatmap.points) {
        const discGeo = new THREE.CylinderGeometry(1.55, 1.55, 0.14, 16);
        plan.heatmap.points.forEach((pt, idx) => {
          const pos = projectCoord(pt.lat, pt.lng, proj);
          const mat = new THREE.MeshBasicMaterial({
            color: 0x2e9e5b,
            transparent: true,
            opacity: 0.42,
          });
          const mesh = new THREE.Mesh(discGeo, mat);
          mesh.position.set(pos.x, 0.08, pos.z);
          mesh.userData = { ptIndex: idx };
          heatGroup.add(mesh);
          heatMeshes.push(mesh);
        });
      }
      sceneStateRef.current.heatMeshes = heatMeshes;
    }

    // 3D Weather Particles: ONLY shown when actual rain or snow exists on the selected route
    const hasSnow = Boolean(
      selectedRoute?.checkpoints?.some((cp) => cp.snow_in_hr >= 0.5)
    );
    const hasRain = Boolean(
      selectedRoute?.checkpoints?.some((cp) => cp.rain_in_hr >= 0.1)
    );
    const showPrecip = hasSnow || hasRain;
    const particleCount = showPrecip ? 320 : 0;
    const pGeo = new THREE.BufferGeometry();
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      pPositions[i * 3] = (Math.random() - 0.5) * 95;
      pPositions[i * 3 + 1] = Math.random() * 28 + 1;
      pPositions[i * 3 + 2] = (Math.random() - 0.5) * 95;
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
    const pMat = new THREE.PointsMaterial({
      color: hasSnow ? 0xf8fafc : 0x60a5fa,
      size: hasSnow ? 0.34 : 0.24,
      transparent: true,
      opacity: 0.6,
    });
    const particles = new THREE.Points(pGeo, pMat);
    particles.visible = showPrecip;
    scene.add(particles);

    // Raycaster for checkpoint hover & alternative route click
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    function updatePointer(e) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return raycaster.intersectObjects(pickables, false);
    }

    function onPointerMove(e) {
      const hits = updatePointer(e);
      if (hits.length > 0 && hits[0].object.userData.cp) {
        const { cp, routeLabel } = hits[0].object.userData;
        setHoveredCp({ type: "cp", ...cp, routeLabel });
        renderer.domElement.style.cursor = "pointer";
      } else if (hits.length > 0 && hits[0].object.userData.stop) {
        const { stop } = hits[0].object.userData;
        setHoveredCp({ type: "stop", ...stop });
        renderer.domElement.style.cursor = "pointer";
      } else if (hits.length > 0 && hits[0].object.userData.selectRouteId) {
        setHoveredCp(null);
        renderer.domElement.style.cursor = "pointer";
      } else {
        setHoveredCp(null);
        renderer.domElement.style.cursor = "grab";
      }
    }

    function onClick(e) {
      const hits = updatePointer(e);
      if (hits.length > 0 && hits[0].object.userData.selectRouteId && onSelectRoute) {
        onSelectRoute(hits[0].object.userData.selectRouteId);
      }
    }

    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("click", onClick);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let animId = 0;
    let lastTelUpdate = 0;
    function animate() {
      animId = requestAnimationFrame(animate);
      if (document.hidden) return;

      if (globeMesh) {
        globeMesh.rotation.y += 0.0018;
      }
      if (cloudMesh) {
        cloudMesh.rotation.y += 0.0006;
      }
      if (orbitalRing) {
        orbitalRing.rotation.z += 0.0012;
      }
      globePulses.forEach((p) => {
        p.t = (p.t + 0.006) % 1;
        p.mesh.position.copy(p.curve.getPointAt(p.t));
      });

      const st = sceneStateRef.current;
      if (st.truckCurve && truck.visible) {
        const prevT = st.truckT;
        if (!st.truckPaused) {
          st.truckT = (st.truckT + 0.0014 * (st.truckSpeed || 1)) % 1;
        }
        if (st.truckT < prevT) {
          // Reset stop gems at start of each trip loop
          stopGems.forEach((g) => {
            g.collected = false;
            g.mesh.visible = true;
          });
        }

        const nowMs = performance.now();
        if (selectedRoute && nowMs - lastTelUpdate > 160) {
          lastTelUpdate = nowMs;
          const mile = st.truckT * selectedRoute.distance_mi;
          const cps = selectedRoute.checkpoints;
          const nearestCp = cps.reduce((best, cur) =>
            Math.abs(cur.mile - mile) < Math.abs(best.mile - mile) ? cur : best
          , cps[0]);
          setTelemetry({
            mile: mile.toFixed(1),
            total: selectedRoute.distance_mi.toFixed(1),
            pct: Math.round(st.truckT * 100),
            level: nearestCp?.level ?? 0,
            levelLabel: nearestCp?.level_label ?? "Low",
            wind: nearestCp?.wind_mph ?? 0,
            rain: nearestCp?.rain_in_hr ?? 0,
            snow: nearestCp?.snow_in_hr ?? 0,
            temp: nearestCp?.temp_f ?? 0,
            reasons: nearestCp?.reasons || [],
          });
        }

        const pos = st.truckCurve.getPointAt(st.truckT);
        const lookAtPos = st.truckCurve.getPointAt(Math.min(1, st.truckT + 0.01));
        truck.position.copy(pos);
        truck.lookAt(lookAtPos);

        // Rotate stop gems & shatter when truck passes through them
        const nowSec = performance.now() * 0.003;
        stopGems.forEach((g) => {
          if (g.collected) return;
          g.mesh.rotation.y += 0.035;
          g.mesh.position.y = 1.25 + Math.sin(nowSec) * 0.16;
          const dx = pos.x - g.pos.x;
          const dz = pos.z - g.pos.z;
          if (dx * dx + dz * dz < 2.5) {
            g.collected = true;
            g.mesh.visible = false;
            spawnGemShatter(g.pos);
          }
        });

        if (st.chaseCam) {
          const back = new THREE.Vector3().subVectors(pos, lookAtPos).normalize();
          const targetCam = pos.clone().addScaledVector(back, 9).add(new THREE.Vector3(0, 5.5, 0));
          camera.position.lerp(targetCam, 0.08);
          controls.target.lerp(pos, 0.12);
        }
      }

      // Animate shattering gem shards
      for (let i = shatterShards.length - 1; i >= 0; i--) {
        const s = shatterShards[i];
        s.mesh.position.x += s.vx;
        s.mesh.position.y += s.vy;
        s.mesh.position.z += s.vz;
        s.vy -= 0.012;
        s.mesh.rotation.x += s.rx;
        s.mesh.rotation.y += s.ry;
        s.life -= 0.024;
        s.mesh.material.opacity = Math.max(0, s.life);
        if (s.life <= 0 || s.mesh.position.y < -0.2) {
          shatterGroup.remove(s.mesh);
          s.mesh.material.dispose();
          shatterShards.splice(i, 1);
        }
      }

      const arr = pGeo.attributes.position.array;
      for (let i = 0; i < particleCount; i++) {
        arr[i * 3 + 1] -= 0.14;
        arr[i * 3] += 0.05;
        if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] = 28;
        if (arr[i * 3] > 47) arr[i * 3] = -47;
      }
      pGeo.attributes.position.needsUpdate = true;

      controls.update();
      renderer.render(scene, camera);
    }
    animate();

    return () => {
      cancelAnimationFrame(animId);
      mapLoader.cancel();
      mapLoader.texture.dispose();
      asphaltTex.dispose();
      ro.disconnect();
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose();
      renderer.dispose();
    };
  }, [plan, previewLocations, selectedRouteId, theme, mapStyle]);

  // Update 3D heatmap discs instantaneously on slider scrub
  useEffect(() => {
    const meshes = sceneStateRef.current.heatMeshes;
    if (!meshes || !meshes.length || !plan?.heatmap?.points) return;
    meshes.forEach((mesh) => {
      mesh.visible = heatVisible;
      if (!heatVisible) return;
      const pt = plan.heatmap.points[mesh.userData.ptIndex];
      const score = pt?.scores?.[heatHour] ?? 0;
      const wind = pt?.winds?.[heatHour] ?? 0;
      const meta = getRiskMeta(score);
      const windNorm = Math.min(1.0, wind / 35);
      mesh.material.color.set(meta.color);
      mesh.material.opacity = Math.min(0.92, 0.2 + score * 0.16 + windNorm * 0.35);
      const rScale = 0.55 + score * 0.35 + windNorm * 0.95;
      mesh.scale.set(rScale, 1 + score * 1.6 + windNorm * 0.8, rScale);
    });
  }, [plan, heatHour, heatVisible]);

  // Focus camera when user clicks a row in CheckpointTable
  useEffect(() => {
    const { controls, camera, proj } = sceneStateRef.current;
    if (!focusedCheckpoint || !proj || !controls || !camera) return;
    setChaseCam(false);
    const target = projectCoord(focusedCheckpoint.lat, focusedCheckpoint.lng, proj);
    controls.target.set(target.x, 1.5, target.z);
    camera.position.set(target.x + 8, 12, target.z + 12);
  }, [focusedCheckpoint]);

  function setCameraPreset(preset) {
    const { camera, controls } = sceneStateRef.current;
    if (!camera || !controls) return;
    if (preset === "chase") {
      setChaseCam(true);
      return;
    }
    setChaseCam(false);
    controls.target.set(0, 0, 0);
    if (preset === "iso") camera.position.set(0, 38, 48);
    if (preset === "top") camera.position.set(0, 72, 0.1);
  }

  return (
    <div className="map-wrapper">
      <div ref={mountRef} className="three-canvas-host" />

      <div className="three-hud-top-left">
        <button
          type="button"
          className={`hud-btn ${!chaseCam ? "is-active" : ""}`}
          onClick={() => setCameraPreset("iso")}
        >
          3D Orbit
        </button>
        <button
          type="button"
          className={`hud-btn ${chaseCam ? "is-active" : ""}`}
          onClick={() => setCameraPreset("chase")}
          disabled={!plan}
        >
          Chase Truck
        </button>
        <button
          type="button"
          className="hud-btn"
          onClick={() => setCameraPreset("top")}
        >
          Top-Down
        </button>
        <label className="hud-map-toggle">
          <input
            type="checkbox"
            checked={showMap}
            onChange={(e) => setShowMap(e.target.checked)}
          />
          <span>Show Map</span>
        </label>
      </div>

      {!plan && !previewLocations?.origin && (
        <div className="three-empty-overlay globe-overlay">
          <div className="three-empty-title">3D Weather Globe Ready</div>
          <div className="three-empty-sub">
            Drag to spin the Earth &bull; Select Origin to zoom in, then add Destination or Stops.
          </div>
        </div>
      )}

      {hoveredCp && (
        <div className="three-tooltip" role="status">
          {hoveredCp.type === "stop" ? (
            <>
              <div className="cp-popup-title">Intermediate Stop {hoveredCp.index}</div>
              <div>{hoveredCp.label}</div>
            </>
          ) : (
            <>
              <div className="cp-popup-title">
                {hoveredCp.routeLabel} &bull; Mile {hoveredCp.mile.toFixed(1)}
              </div>
              <div
                className="cp-popup-level"
                style={{ color: getRiskMeta(hoveredCp.level).color }}
              >
                Risk: {hoveredCp.level_label}
              </div>
              <div className="cp-popup-grid">
                <span>ETA:</span><span>{formatEta(hoveredCp.eta)}</span>
                <span>Wind:</span><span>{hoveredCp.wind_mph.toFixed(1)} mph</span>
                <span>Rain:</span><span>{hoveredCp.rain_in_hr.toFixed(2)} in/hr</span>
                <span>Snow:</span><span>{hoveredCp.snow_in_hr.toFixed(2)} in/hr</span>
                <span>Temp:</span><span>{hoveredCp.temp_f.toFixed(0)}°F</span>
              </div>
            </>
          )}
        </div>
      )}

      {plan && telemetry && telemetry.level >= 2 && (
        <div
          className="three-cab-alert"
          style={{ borderColor: getRiskMeta(telemetry.level).color }}
          role="alert"
        >
          <strong>Cab Hazard Alert ({telemetry.levelLabel})</strong> &bull; Mile {telemetry.mile}:{" "}
          {telemetry.reasons?.[0] || "Elevated weather risk ahead"}
        </div>
      )}

      {plan && telemetry && (
        <div className="three-telemetry-pill" role="status">
          <span
            className="advisor-dot"
            style={{ backgroundColor: getRiskMeta(telemetry.level).color }}
          />
          <span>
            Mile <strong>{telemetry.mile}</strong> / {telemetry.total} ({telemetry.pct}%)
          </span>
          <span className="wx-ind-strip">
            <span className={`wx-ind ${telemetry.wind >= 25 ? "is-hot" : ""}`} title="Wind">
              Wind {telemetry.wind.toFixed(0)}m
            </span>
            <span className={`wx-ind ${telemetry.snow >= 0.5 ? "is-snow" : ""}`} title="Snow">
              Snow {telemetry.snow.toFixed(1)}&quot;
            </span>
            <span className={`wx-ind ${telemetry.rain >= 0.25 ? "is-storm" : ""}`} title="Storm/Rain">
              Storm {telemetry.rain.toFixed(2)}&quot;
            </span>
            <span className={`wx-ind ${telemetry.temp >= 90 ? "is-heat" : ""}`} title="Heat/Temp">
              Heat {telemetry.temp.toFixed(0)}°F
            </span>
          </span>
          <button
            type="button"
            className="hud-mini-btn"
            onClick={() => setTruckPaused((p) => !p)}
            title={truckPaused ? "Resume truck" : "Pause truck"}
          >
            {truckPaused ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            className="hud-mini-btn"
            onClick={() => setTruckSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
            title="Cycle simulation speed"
          >
            {truckSpeed}x
          </button>
        </div>
      )}

      {plan?.heatmap && (
        <HeatControls
          heatmap={plan.heatmap}
          hour={heatHour}
          onHourChange={onHeatHourChange}
          playing={heatPlaying}
          onTogglePlay={onToggleHeatPlay}
          visible={heatVisible}
          onToggleVisible={onToggleHeatVisible}
        />
      )}
    </div>
  );
}
