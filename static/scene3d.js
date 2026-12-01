// 3D view of the customer page (three.js r170, served from /static/vendor/three).
//
// Shows the venue and the robot where the robot says it is:
//   venue  /assets/site.glb (a 3D scan, placed on the lidar map with /assets/site_align.json),
//          or, without a scan, a floor and walls built from the lidar map
//   robot  /assets/robot.glb (the CAD model, fitted to the robot's size; robot.json corrects it),
//          or a stand-in built from boxes
//   carts  /assets/cart.glb or a stand-in wire cart
// World frame = the robot's map frame: x, y on the floor, z up.  glTF files are y-up and are
// turned to z-up when loaded.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const view = window.cartView;
const canvas = document.getElementById("scene");
const tags = document.getElementById("tags");

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
} catch (e) {
  view.fail("이 브라우저는 3D(WebGL)를 지원하지 않음");
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;            // cuts the ceiling off a room scan

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 400);
camera.up.set(0, 0, 1);
camera.position.set(-8, -10, 9);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.47;       // never under the floor
controls.minDistance = 1.5;
controls.maxDistance = 120;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.35;
let lastTouch = 0;
controls.addEventListener("start", () => { controls.autoRotate = false; lastTouch = performance.now(); });
controls.addEventListener("end", () => { lastTouch = performance.now(); });

// ---- light: soft sky + one sun that casts shadows
const hemi = new THREE.HemisphereLight(0xf2f5ff, 0x8a8170, 0.4);
hemi.position.set(0, 0, 1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff6e8, 1.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// ---- materials
const M = {
  floor: new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.55, metalness: 0.0 }),
  wall: new THREE.MeshStandardMaterial({ color: 0xe9e6e0, roughness: 0.85 }),
  wallTop: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.6 }),
  chassis: new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.45, metalness: 0.35 }),
  panel: new THREE.MeshStandardMaterial({ color: 0x3a424d, roughness: 0.35, metalness: 0.5 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.9 }),
  steel: new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.28, metalness: 0.95 }),
  station: new THREE.MeshStandardMaterial({ color: 0x5b3fb0, roughness: 0.5, metalness: 0.2 }),
};
const glow = (hex, intensity = 2.2) => new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: intensity, roughness: 0.3 });

// ---- helpers
const box = (sx, sy, sz, material, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
};
const rod = (a, b, r, material) => {                // a cylinder from point a to point b
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), material);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  m.castShadow = true;
  return m;
};
const yUpToZUp = (object) => { const g = new THREE.Group(); object.rotation.x = Math.PI / 2; g.add(object); return g; };
const colour = (cssVar) => new THREE.Color(view.css(cssVar) || "#888888");

// ---- stand-in models (used until /assets/*.glb exist)
function standInRobot(g) {
  const robot = new THREE.Group();
  const L = g.rear + g.front - 0.16, W = 2 * g.half_width;
  robot.add(box(L, W, 0.32, M.chassis, -g.rear + L / 2, 0, 0.3));
  robot.add(box(L * 0.92, W * 0.86, 0.06, M.panel, -g.rear + L / 2, 0, 0.49));
  robot.add(box(0.16, 0.56, 0.2, M.steel, g.front - 0.08, 0, 0.38));           // magnet holder
  for (const [a, b] of [[0, g.half_width], [0, -g.half_width], [0.73, g.half_width], [0.73, -g.half_width]]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.09, 24), M.rubber);
    wheel.position.set(a, b, 0.135);
    wheel.castShadow = true;
    robot.add(wheel);
  }
  return robot;
}

function standInCart(g, handleMaterial) {
  const cart = new THREE.Group();
  const L = g.cart_length, W = 2 * g.cart_half_width, z0 = 0.42, z1 = 0.95;
  const corners = (z, inset = 0) => [[inset, -W / 2 + inset, z], [L - inset, -W / 2 + inset, z], [L - inset, W / 2 - inset, z], [inset, W / 2 - inset, z]];
  const top = corners(z1), bottom = corners(z0, 0.04);
  for (let i = 0; i < 4; i++) {
    cart.add(rod(top[i], top[(i + 1) % 4], 0.012, M.steel));
    cart.add(rod(bottom[i], bottom[(i + 1) % 4], 0.01, M.steel));
    cart.add(rod(top[i], bottom[i], 0.01, M.steel));
  }
  for (let k = 1; k < 6; k++) {                     // basket wires
    const x = (L * k) / 6;
    cart.add(rod([x, -W / 2, z1], [x, -W / 2 + 0.03, z0], 0.005, M.steel));
    cart.add(rod([x, W / 2, z1], [x, W / 2 - 0.03, z0], 0.005, M.steel));
  }
  cart.add(rod([-0.05, -W / 2, z1 + 0.08], [-0.05, W / 2, z1 + 0.08], 0.018, handleMaterial));   // handle
  for (const [x, y] of [[0.06, -W / 2 + 0.05], [0.06, W / 2 - 0.05], [L - 0.06, -W / 2 + 0.05], [L - 0.06, W / 2 - 0.05]]) {
    cart.add(rod([x, y, z0], [x, y, 0.07], 0.012, M.steel));
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), M.rubber);
    wheel.position.set(x, y, 0.05);
    cart.add(wheel);
  }
  return cart;
}

function arucoTexture() {                            // looks like the printed marker
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, 64, 64);
  x.fillStyle = "#000"; x.fillRect(6, 6, 52, 52);
  const bits = [[1, 0, 1, 1], [0, 1, 0, 1], [1, 1, 0, 0], [0, 1, 1, 0]];
  x.fillStyle = "#fff";
  bits.forEach((row, r) => row.forEach((b, k) => b && x.fillRect(14 + k * 9, 14 + r * 9, 9, 9)));
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function standInStation() {
  const st = new THREE.Group();
  st.add(box(0.35, 1.0, 1.3, M.station, 0.175, 0, 0.65));
  const marker = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), new THREE.MeshBasicMaterial({ map: arucoTexture() }));
  marker.rotation.set(Math.PI / 2, -Math.PI / 2, 0);  // facing -x, upright
  marker.position.set(-0.002, 0, 0.9);
  st.add(marker);
  return st;
}

// ---- loading the real models
const loader = new GLTFLoader();
const loadGlb = (url) => new Promise((resolve, reject) => loader.load(url, (g) => resolve(g.scene), undefined, reject));
const assets = { site: null, robot: null, cart: null, align: null, robotCfg: {}, cartCfg: {} };
let robotModel = null, cartTemplate = null;

// Fit a model to a known footprint: longest horizontal side = length, rear end at ``rear``, sitting on the floor.
// With ``"fit": false`` the model is taken as it is: metres, origin = the reference point (rear axle on the
// floor for the robot), glTF +X forward; only yaw_deg / offset_* / scale from the json are applied.
function fitModel(object, length, rear, cfg) {
  if (cfg.fit === false) {
    const native = new THREE.Group();
    const inner = yUpToZUp(object);
    inner.scale.setScalar(cfg.scale || 1);
    inner.rotation.z = THREE.MathUtils.degToRad(cfg.yaw_deg || 0);
    inner.position.set(cfg.offset_x || 0, cfg.offset_y || 0, cfg.offset_z || 0);
    native.add(inner);
    native.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return native;
  }
  const holder = yUpToZUp(object);
  const turn = new THREE.Group();
  turn.add(holder);
  turn.rotation.z = THREE.MathUtils.degToRad(cfg.yaw_deg || 0);
  const outer = new THREE.Group();
  outer.add(turn);
  outer.updateMatrixWorld(true);
  let bb = new THREE.Box3().setFromObject(outer);
  const size = bb.getSize(new THREE.Vector3());
  if (!cfg.yaw_deg && size.y > size.x * 1.1) {       // modelled sideways: turn it so its long side points forward
    turn.rotation.z = Math.PI / 2;
    outer.updateMatrixWorld(true);
    bb = new THREE.Box3().setFromObject(outer);
    bb.getSize(size);
  }
  const s = cfg.scale || length / Math.max(size.x, 1e-6);
  turn.scale.setScalar(s);
  outer.updateMatrixWorld(true);
  bb = new THREE.Box3().setFromObject(outer);
  turn.position.set(-bb.min.x - rear + (cfg.offset_x || 0), -(bb.min.y + bb.max.y) / 2 + (cfg.offset_y || 0), -bb.min.z + (cfg.offset_z || 0));
  outer.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return outer;
}

async function loadAssets() {
  let listing = {};
  try { listing = await (await fetch(view.urls.listing, { cache: "no-store" })).json(); } catch (e) { /* no assets folder */ }
  assets.align = listing["site_align.json"] && listing["site_align.json"].data;
  assets.robotCfg = (listing["robot.json"] && listing["robot.json"].data) || {};
  assets.cartCfg = (listing["cart.json"] && listing["cart.json"].data) || {};
  const jobs = [];
  if (listing["site.glb"]) jobs.push(loadGlb(view.urls.asset("site.glb") + "?v=" + listing["site.glb"].mtime).then((o) => { assets.site = o; }));
  if (listing["robot.glb"]) jobs.push(loadGlb(view.urls.asset("robot.glb") + "?v=" + listing["robot.glb"].mtime).then((o) => { assets.robot = o; }));
  if (listing["cart.glb"]) jobs.push(loadGlb(view.urls.asset("cart.glb") + "?v=" + listing["cart.glb"].mtime).then((o) => { assets.cart = o; }));
  const results = await Promise.allSettled(jobs);
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length) console.warn("3D 모델을 일부 못 읽음", failed.map((r) => String(r.reason)));
  return listing;
}

// ---- the venue
const venue = new THREE.Group();
scene.add(venue);
let venueBounds = null;

// A scan's photo texture already holds the real light of the room: it is drawn unlit (as photographed),
// with everything above ``clip_top`` metres cut away so the room can be looked into from above.
// A transparent shadow catcher on the floor lets the robot still cast its shadow onto it.
function placeScan() {
  const a = assets.align || {};
  const holder = yUpToZUp(assets.site);
  const g = new THREE.Group();
  g.add(holder);
  g.scale.setScalar(a.scale || 1);
  g.rotation.z = THREE.MathUtils.degToRad(a.yaw_deg || 0);
  g.position.set(a.x || 0, a.y || 0, a.z || 0);
  const clip = [new THREE.Plane(new THREE.Vector3(0, 0, -1), a.clip_top == null ? 1.5 : a.clip_top)];
  g.traverse((o) => {
    if (!o.isMesh) return;
    const old = Array.isArray(o.material) ? o.material[0] : o.material;
    if (a.unlit !== false) {
      const map = old && old.map;
      if (map) map.colorSpace = THREE.SRGBColorSpace;
      o.material = new THREE.MeshBasicMaterial({ map, color: map ? 0xffffff : (old && old.color) || 0xcccccc, side: THREE.DoubleSide });
    } else {
      o.material = old.clone();
      o.material.side = THREE.DoubleSide;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    }
    o.material.clippingPlanes = clip;
    o.receiveShadow = false;
    o.castShadow = false;
  });
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  const size = bb.getSize(new THREE.Vector3()), centre = bb.getCenter(new THREE.Vector3());
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(size.x + 2, size.y + 2), new THREE.ShadowMaterial({ opacity: 0.28 }));
  catcher.position.set(centre.x, centre.y, 0.004);
  catcher.receiveShadow = true;
  const out = new THREE.Group();
  out.add(g, catcher);
  return out;
}

function buildFromMap() {
  // Floor + walls from the lidar map image: dark pixels become 1 m walls, merged along each row.
  const snap = view.snap, m = snap.map;
  const group = new THREE.Group();
  const W = m.width * m.resolution, H = m.height * m.resolution;
  const floorTex = tileTexture();
  floorTex.repeat.set(W / 0.6, H / 0.6);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.5 }));
  floor.position.set(m.x0 + W / 2, m.y0 + H / 2, 0);
  floor.receiveShadow = true;
  group.add(floor);
  const c = document.createElement("canvas");
  c.width = m.width; c.height = m.height;
  const x2 = c.getContext("2d");
  x2.drawImage(view.mapImg, 0, 0);
  const px = x2.getImageData(0, 0, m.width, m.height).data;
  const positions = [], normals = [];
  const unit = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const up = unit.attributes.position.array, un = unit.attributes.normal.array;
  const height = 1.0, res = m.resolution;
  let runs = 0;
  for (let row = 0; row < m.height && runs < 30000; row++) {
    let start = -1;
    for (let col = 0; col <= m.width; col++) {
      const dark = col < m.width && px[(row * m.width + col) * 4] < 100;
      if (dark && start < 0) start = col;
      if (!dark && start >= 0) {
        const x0 = m.x0 + start * res, x1 = m.x0 + col * res, yc = m.y0 + (m.height - row - 0.5) * res;
        for (let i = 0; i < up.length; i += 3) {
          positions.push((x0 + x1) / 2 + up[i] * (x1 - x0), yc + up[i + 1] * res, height / 2 + up[i + 2] * height);
          normals.push(un[i], un[i + 1], un[i + 2]);
        }
        runs++; start = -1;
      }
    }
  }
  if (positions.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    const walls = new THREE.Mesh(geo, M.wall);
    walls.castShadow = walls.receiveShadow = true;
    group.add(walls);
  }
  return group;
}

function tileTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const x = c.getContext("2d");
  x.fillStyle = "#d9d5cd"; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {                    // a little speckle so it does not look painted
    const v = 200 + Math.random() * 30;
    x.fillStyle = `rgba(${v},${v - 4},${v - 10},0.25)`;
    x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  x.strokeStyle = "rgba(120,115,105,0.35)"; x.lineWidth = 3;
  x.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

function rebuildVenue() {
  venue.clear();
  if (assets.site && view.scanFits()) venue.add(placeScan());
  else if (view.snap && view.snap.map && view.mapReady) venue.add(buildFromMap());
  venue.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(venue);
  venueBounds = bb.isEmpty() ? null : bb;
}

// ---- dynamic things
const robotGroup = new THREE.Group();
scene.add(robotGroup);
const carried = new THREE.Group();
robotGroup.add(carried);
const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.025), glow(0x2f6fdb, 1.6));
const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 16), glow(0x2f6fdb, 3));
const beaconLight = new THREE.PointLight(0x2f6fdb, 1.5, 4, 2);
robotGroup.add(beacon, beaconLight);
const stationGroup = new THREE.Group();
scene.add(stationGroup);
const stackGroup = new THREE.Group();
scene.add(stackGroup);
const waitingGroup = new THREE.Group();
scene.add(waitingGroup);

const ribbonMat = (hex, opacity) => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false });
const trailMesh = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMat(0x2f6fdb, 0.45));
const planMesh = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMat(0x2f6fdb, 0.9));
trailMesh.renderOrder = planMesh.renderOrder = 2;
scene.add(trailMesh, planMesh);
function setRibbon(mesh, pts, width, z) {
  const P = [];
  for (let i = 1; i < (pts || []).length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const l = Math.hypot(bx - ax, by - ay); if (l < 1e-6) continue;
    const nx = -(by - ay) / l * width / 2, ny = (bx - ax) / l * width / 2;
    P.push(ax + nx, ay + ny, z, ax - nx, ay - ny, z, bx - nx, by - ny, z, ax + nx, ay + ny, z, bx - nx, by - ny, z, bx + nx, by + ny, z);
  }
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry();
  if (P.length) mesh.geometry.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  mesh.visible = P.length > 0;
}

let builtFor = "";        // geometry signature the robot / carts were built for
let handleColours = {};
function cartModel(g, tint) {
  if (cartTemplate) return cartTemplate.clone(true);
  return standInCart(g, handleColours[tint] || (handleColours[tint] = new THREE.MeshStandardMaterial({ color: colour(tint), roughness: 0.5 })));
}
let ledMaterials = [];
function rebuildModels(g) {
  robotGroup.remove(...robotGroup.children.filter((c) => c !== carried && c !== beacon && c !== beaconLight));
  robotModel = assets.robot ? fitModel(assets.robot, g.rear + g.front, g.rear, assets.robotCfg) : standInRobot(g);
  robotGroup.add(robotModel);
  ledMaterials = [];
  if (assets.robot) {
    // The model's own LED part shows the status colour (named in robot.json "led_part", or anything called led*).
    const want = (assets.robotCfg.led_part || "led").toLowerCase();
    robotModel.traverse((o) => {
      if (!o.isMesh || !(o.name || "").toLowerCase().includes(want)) return;
      o.material = o.material.clone();
      ledMaterials.push(o.material);
      const bb = new THREE.Box3().setFromObject(o), c = bb.getCenter(new THREE.Vector3());
      robotGroup.worldToLocal(c);
      beaconLight.position.copy(c);
    });
  }
  beacon.visible = !assets.robot || !ledMaterials.length;
  if (!assets.robot) { lightStrip.position.set((g.front - g.rear - 0.16) / 2, 0, 0.53); robotGroup.add(lightStrip); }
  cartTemplate = assets.cart ? fitModel(assets.cart, g.cart_length, 0, assets.cartCfg) : null;
  carried.clear();
  carried.add(cartModel(g, "--c-carry"));
  carried.position.set(g.front, 0, 0);
  stationGroup.clear();
  stationGroup.add(standInStation());
  const top = new THREE.Box3().setFromObject(robotModel).max.z;
  beacon.position.set(0.15, 0, top + 0.08);
  if (!ledMaterials.length) beaconLight.position.copy(beacon.position);
}

// ---- labels
const stationTag = document.createElement("div");
stationTag.className = "tag3d"; stationTag.textContent = "스테이션";
tags.appendChild(stationTag);
function placeTag(el, worldPos, w, h) {
  const p = worldPos.clone().project(camera);
  const visible = p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2;
  el.hidden = !visible;
  if (visible) { el.style.left = ((p.x + 1) / 2) * w + "px"; el.style.top = ((1 - p.y) / 2) * h + "px"; }
}

// ---- per frame
let framed = false;
let sigCarts = "", sigStack = "";
function frame(dt) {
  const snap = view.snap;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || !snap) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x !== w || size.y !== h) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  const g = snap.geometry;
  const sig = JSON.stringify(g);
  if (sig !== builtFor) { builtFor = sig; rebuildModels(g); sigCarts = sigStack = ""; }
  if (!venue.children.length && ((assets.site && view.scanFits()) || (snap.map && view.mapReady))) rebuildVenue();

  // extent of the scene: the scan, else the map, else what is in it
  let [x0, y0, x1, y1] = view.worldBounds();
  if (venueBounds) [x0, y0, x1, y1] = [venueBounds.min.x, venueBounds.min.y, venueBounds.max.x, venueBounds.max.y];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, span = Math.max(x1 - x0, y1 - y0, 4);
  if (!framed) {
    framed = true;
    controls.target.set(cx, cy, 0);
    const d = span * (h > w ? 1.35 : 0.95);
    camera.position.set(cx - d * 0.55, cy - d * 0.75, d * 0.7);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -span * 0.75;
    sun.shadow.camera.right = sun.shadow.camera.top = span * 0.75;
    sun.shadow.camera.near = 0.5; sun.shadow.camera.far = span * 4;
    sun.shadow.camera.updateProjectionMatrix();
  }
  sun.position.set(cx + span * 0.35, cy - span * 0.5, span * 1.2);
  sun.target.position.set(cx, cy, 0);

  // robot
  const shown = view.shown;
  robotGroup.visible = !!(snap.robot && shown.ok);
  if (robotGroup.visible) {
    robotGroup.position.set(shown.x, shown.y, 0);
    robotGroup.rotation.z = shown.yaw;
    carried.visible = !!snap.robot.carrying;
  }
  const accent = colour("--c-" + (snap.status.colour || "idle"));
  const working = snap.connected && ["search", "attach", "carry", "warn"].includes(snap.status.colour);
  const pulse = working ? 0.6 + 0.4 * Math.sin(performance.now() / 260) : 0.5;
  for (const mat of [lightStrip.material, beacon.material]) { mat.color.copy(accent); mat.emissive.copy(accent); }
  for (const mat of ledMaterials) { mat.emissive.copy(accent); mat.color.copy(accent); mat.emissiveIntensity = 0.8 + 2.2 * pulse; }
  beacon.material.emissiveIntensity = 1 + 3 * pulse;
  lightStrip.material.emissiveIntensity = 0.8 + 1.2 * pulse;
  beaconLight.color.copy(accent);
  beaconLight.intensity = working ? 2.5 * pulse : 0.6;

  // station, carts in it, waiting carts
  if (snap.station) {
    stationGroup.visible = true;
    stationGroup.position.set(snap.station.x, snap.station.y, 0);
    stationGroup.rotation.z = snap.station.yaw;
  } else stationGroup.visible = false;
  const stacked = view.stackedCarts();
  const s1 = JSON.stringify(stacked);
  if (s1 !== sigStack) {
    sigStack = s1; stackGroup.clear();
    for (const [x, y, yaw] of stacked) { const c = cartModel(g, "--c-done"); c.position.set(x, y, 0); c.rotation.z = yaw; stackGroup.add(c); }
  }
  const s2 = JSON.stringify(snap.carts || []);
  if (s2 !== sigCarts) {
    sigCarts = s2; waitingGroup.clear();
    for (const [x, y, yaw] of snap.carts || []) { const c = cartModel(g, "--cart"); c.position.set(x, y, 0); c.rotation.z = yaw; waitingGroup.add(c); }
  }

  // paths
  const trail = (snap.trail || []).slice();
  if (shown.ok && trail.length) trail.push([shown.x, shown.y]);
  setRibbon(trailMesh, trail, 0.1, 0.012);
  setRibbon(planMesh, snap.plan, 0.08, 0.018);
  planMesh.material.color.copy(accent);
  trailMesh.material.color.copy(colour("--c-search"));

  // camera
  if (!controls.autoRotate && performance.now() - lastTouch > 12000 && !view.follow) controls.autoRotate = true;
  if (view.follow && shown.ok) {
    const k = 1 - Math.exp(-dt * 3);
    const t = controls.target;
    const dx = (shown.x - t.x) * k, dy = (shown.y - t.y) * k;
    t.x += dx; t.y += dy; camera.position.x += dx; camera.position.y += dy;
    const dist = camera.position.distanceTo(t);
    if (dist > 9) camera.position.lerp(t, 1 - 9 / dist);
    controls.autoRotate = false;
  }
  controls.update(dt);
  renderer.render(scene, camera);
  if (snap.station) placeTag(stationTag, new THREE.Vector3(snap.station.x, snap.station.y, 1.55), w, h);
  else stationTag.hidden = true;
}

function mapChanged() { if (!(assets.site && view.scanFits())) { venue.clear(); venueBounds = null; } }
// What is shown comes from somewhere else now (live <-> recording): build the venue again, look at all of it again.
function reset() { venue.clear(); venueBounds = null; framed = false; }

loadAssets().then((listing) => {
  const used = ["site.glb", "robot.glb", "cart.glb"].filter((n) => listing[n]);
  console.info("3D: " + (used.length ? "모델 " + used.join(", ") : "모델 없음 (대체 모형)"));
  view.register({ frame, mapChanged, reset, assets: () => ({ ...assets }) });
});
