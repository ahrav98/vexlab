import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Part, Robot, Rotation } from '../types';
import { COLS, ROWS, dims, getPart, nearestFree } from '../parts';

interface Props {
  robot: Robot;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMove: (instanceId: string, x: number, y: number) => void;
}

/* ------------------------------------------------------------------ */
/* Materials and 3D part models (1 unit = 1 grid cell)                 */
/* ------------------------------------------------------------------ */

function createPalette() {
  const std = (color: number, metalness = 0.35, roughness = 0.45, emissive = 0x000000, emissiveIntensity = 0) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity });
  // VEX hardware greys with one red accent, so the 3D view sits in the same light UI.
  return {
    control: std(0x2c323b, 0.45, 0.38),
    controlDark: std(0x171b20, 0.35, 0.5),
    motor: std(0x3d444e, 0.55, 0.34),
    sensor: std(0x4b5563, 0.4, 0.4),
    power: std(0x333a42, 0.4, 0.42),
    motion: std(0x6b7280, 0.45, 0.36),
    structure: std(0x9ca3af, 0.5, 0.4),
    dark: std(0x1c2128, 0.35, 0.5),
    steel: std(0xb6b0a3, 0.85, 0.28),
    screen: std(0x1c2128, 0.2, 0.3, 0xc8102e, 0.35),
    glow: std(0xf2d7da, 0.1, 0.3, 0xc8102e, 0.5),
    tire: std(0x1c2128, 0.1, 0.85),
    red: std(0xc8102e, 0.25, 0.45, 0x5a0a14, 0.25),
    white: std(0xf2f0eb, 0.2, 0.36),
    hole: new THREE.MeshBasicMaterial({ color: 0x3d444e }),
  };
}

type Palette = ReturnType<typeof createPalette>;

function addBox(g: THREE.Group, w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

function addCyl(
  g: THREE.Group,
  r: number,
  h: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  rz = 0,
  seg = 24,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rx;
  mesh.rotation.z = rz;
  g.add(mesh);
  return mesh;
}

const HALF_PI = Math.PI / 2;

function buildModel(part: Part, pal: Palette): { group: THREE.Group; topY: number } {
  const g = new THREE.Group();
  let topY = 0.5;

  switch (part.id) {
    case 'v5-brain':
    case 'iq-brain': {
      const w = part.w;
      const h = part.h;
      addBox(g, w - 0.24, 0.36, h - 0.24, pal.controlDark, 0, 0.18, 0);
      addBox(g, w - 0.36, 0.05, h - 0.36, pal.dark, 0, 0.385, 0);
      addBox(g, w * 0.48, 0.05, h * 0.46, pal.screen, -w * 0.17, 0.42, 0);
      for (let i = 0; i < 3; i += 1) {
        addCyl(g, 0.1, 0.06, i === 0 ? pal.glow : pal.steel, w / 2 - 0.56, 0.44, -h * 0.28 + i * 0.42, 0, 0, 18);
      }
      addBox(g, w - 0.5, 0.03, 0.08, pal.control, 0, 0.412, h / 2 - 0.3);
      topY = 0.47;
      break;
    }
    case 'v5-motor':
    case 'iq-motor': {
      addBox(g, 1.44, 0.82, 1.2, pal.motor, 0, 0.46, -0.22);
      addCyl(g, 0.5, 0.26, pal.steel, 0, 0.52, 0.46, HALF_PI);
      addCyl(g, 0.11, 0.36, pal.steel, 0, 0.52, 0.74, HALF_PI, 0, 18);
      addCyl(g, 0.3, 0.05, pal.dark, 0, 0.52, 0.61, HALF_PI);
      addBox(g, 0.14, 0.05, 0.1, pal.glow, 0.42, 0.9, -0.5);
      addBox(g, 1.44, 0.08, 0.12, pal.controlDark, 0, 0.16, 0.36);
      topY = 1.02;
      break;
    }
    case 'v5-motor-55w': {
      // Slimmer motor for light arms and intakes.
      addBox(g, 1.26, 0.66, 1.02, pal.motor, 0, 0.37, -0.18);
      addBox(g, 1.26, 0.07, 0.12, pal.controlDark, 0, 0.13, 0.3);
      addCyl(g, 0.42, 0.22, pal.steel, 0, 0.42, 0.4, HALF_PI);
      addCyl(g, 0.09, 0.32, pal.steel, 0, 0.42, 0.64, HALF_PI, 0, 18);
      addCyl(g, 0.25, 0.05, pal.dark, 0, 0.42, 0.52, HALF_PI);
      addBox(g, 0.12, 0.05, 0.09, pal.glow, 0.36, 0.73, -0.42);
      topY = 0.84;
      break;
    }
    case 'v5-inertial':
    case 'iq-gyro': {
      addBox(g, 0.78, 0.34, 0.78, pal.sensor, 0, 0.17, 0);
      addBox(g, 0.44, 0.14, 0.44, pal.steel, 0, 0.41, 0);
      addCyl(g, 0.06, 0.04, pal.glow, 0.24, 0.49, 0.24, 0, 0, 14);
      topY = 0.52;
      break;
    }
    case 'v5-distance':
    case 'iq-distance': {
      addBox(g, 0.8, 0.38, 0.8, pal.sensor, 0, 0.19, 0);
      for (const dx of [-0.2, 0.2]) {
        addCyl(g, 0.15, 0.1, pal.steel, dx, 0.43, 0.1, 0, 0, 20);
        addCyl(g, 0.085, 0.04, pal.hole, dx, 0.49, 0.1, 0, 0, 16);
      }
      topY = 0.52;
      break;
    }
    case 'v5-optical':
    case 'iq-optical': {
      addBox(g, 0.8, 0.4, 0.8, pal.sensor, 0, 0.2, 0);
      addCyl(g, 0.26, 0.08, pal.white, 0, 0.44, 0);
      addCyl(g, 0.15, 0.05, pal.glow, 0, 0.49, 0);
      topY = 0.54;
      break;
    }
    case 'v5-rotation': {
      addBox(g, 0.78, 0.32, 0.78, pal.sensor, 0, 0.16, 0);
      addBox(g, 0.62, 0.06, 0.62, pal.dark, 0, 0.35, 0);
      addCyl(g, 0.27, 0.09, pal.steel, 0, 0.41, 0, 0, 0, 24);
      addCyl(g, 0.18, 0.05, pal.white, 0, 0.46, 0, 0, 0, 20);
      addCyl(g, 0.11, 0.06, pal.hole, 0, 0.48, 0, 0, 0, 20);
      addBox(g, 0.1, 0.04, 0.06, pal.glow, 0.28, 0.35, 0.28);
      topY = 0.52;
      break;
    }
    case 'v5-gps': {
      addBox(g, 0.78, 0.3, 0.78, pal.sensor, 0, 0.15, 0);
      addBox(g, 0.52, 0.1, 0.52, pal.dark, 0, 0.35, 0);
      addCyl(g, 0.24, 0.1, pal.steel, 0, 0.42, 0, 0, 0, 24);
      addCyl(g, 0.2, 0.1, pal.glow, 0, 0.5, 0, 0, 0, 24);
      addCyl(g, 0.07, 0.18, pal.steel, 0.26, 0.5, 0.26, 0, 0, 14);
      topY = 0.66;
      break;
    }
    case 'v5-vision': {
      addBox(g, 0.78, 0.4, 0.78, pal.sensor, 0, 0.2, -0.04);
      addBox(g, 0.62, 0.06, 0.66, pal.dark, 0, 0.42, -0.04);
      // Camera lens on the front face.
      addCyl(g, 0.23, 0.1, pal.dark, 0, 0.26, 0.36, HALF_PI, 0, 28);
      addCyl(g, 0.17, 0.07, pal.steel, 0, 0.26, 0.42, HALF_PI, 0, 24);
      addCyl(g, 0.1, 0.05, pal.glow, 0, 0.26, 0.46, HALF_PI, 0, 20);
      addCyl(g, 0.045, 0.04, pal.hole, 0, 0.26, 0.48, HALF_PI, 0, 14);
      addBox(g, 0.12, 0.05, 0.06, pal.glow, 0.26, 0.45, 0.24);
      topY = 0.5;
      break;
    }
    case 'iq-touch': {
      addBox(g, 0.74, 0.26, 0.74, pal.dark, 0, 0.13, 0);
      addBox(g, 0.62, 0.08, 0.62, pal.sensor, 0, 0.3, 0);
      addCyl(g, 0.3, 0.08, pal.steel, 0, 0.37, 0, 0, 0, 28);
      addCyl(g, 0.24, 0.16, pal.glow, 0, 0.45, 0, 0, 0, 28);
      addCyl(g, 0.12, 0.05, pal.white, 0, 0.55, 0, 0, 0, 20);
      topY = 0.6;
      break;
    }
    case 'bumper': {
      addBox(g, 1.8, 0.3, 0.72, pal.dark, 0, 0.15, 0);
      addBox(g, 1.05, 0.16, 0.44, pal.red, 0, 0.37, 0);
      addCyl(g, 0.08, 0.05, pal.steel, -0.72, 0.32, 0, 0, 0, 14);
      addCyl(g, 0.08, 0.05, pal.steel, 0.72, 0.32, 0, 0, 0, 14);
      topY = 0.48;
      break;
    }
    case 'v5-battery': {
      addBox(g, 2.7, 0.5, 1.7, pal.power, 0, 0.28, 0);
      for (let i = 0; i < 3; i += 1) addBox(g, 2.2, 0.04, 0.1, pal.glow, 0, 0.55, -0.42 + i * 0.38);
      addBox(g, 0.36, 0.22, 0.5, pal.dark, 1.5, 0.3, 0);
      topY = 0.6;
      break;
    }
    case 'wheel': {
      addCyl(g, 0.92, 0.56, pal.tire, 0, 0.92, 0, 0, HALF_PI, 36);
      addCyl(g, 0.52, 0.6, pal.motion, 0, 0.92, 0, 0, HALF_PI, 24);
      addCyl(g, 0.2, 0.64, pal.steel, 0, 0.92, 0, 0, HALF_PI, 18);
      topY = 1.88;
      break;
    }
    case 'omni-wheel': {
      addCyl(g, 0.86, 0.42, pal.tire, 0, 0.92, 0, 0, HALF_PI, 36);
      addCyl(g, 0.5, 0.46, pal.motion, 0, 0.92, 0, 0, HALF_PI, 24);
      addCyl(g, 0.2, 0.52, pal.steel, 0, 0.92, 0, 0, HALF_PI, 18);
      // Small rollers around the rim, axis along the wheel axle.
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        addCyl(g, 0.14, 0.56, pal.steel, 0, 0.92 + Math.cos(a) * 0.82, Math.sin(a) * 0.82, 0, HALF_PI, 14);
      }
      topY = 1.78;
      break;
    }
    case 'mecanum-wheel': {
      addCyl(g, 0.82, 0.34, pal.tire, 0, 0.92, 0, 0, HALF_PI, 36);
      addCyl(g, 0.48, 0.44, pal.motion, 0, 0.92, 0, 0, HALF_PI, 24);
      addCyl(g, 0.2, 0.52, pal.steel, 0, 0.92, 0, 0, HALF_PI, 18);
      // Angled rollers around the rim for strafing.
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2;
        const roller = addCyl(g, 0.16, 0.58, pal.white, 0, 0.92 + Math.cos(a) * 0.74, Math.sin(a) * 0.74, 0, HALF_PI, 16);
        roller.rotation.set(0, 0.65, HALF_PI);
      }
      topY = 1.78;
      break;
    }
    case 'gear': {
      addCyl(g, 0.44, 0.14, pal.motion, 0, 0.07, 0, 0, 0, 28);
      for (let i = 0; i < 10; i += 1) {
        const a = (i / 10) * Math.PI * 2;
        const tooth = addBox(g, 0.12, 0.13, 0.1, pal.motion, Math.cos(a) * 0.46, 0.07, Math.sin(a) * 0.46);
        tooth.rotation.y = -a;
      }
      addCyl(g, 0.13, 0.07, pal.dark, 0, 0.16, 0, 0, 0, 16);
      topY = 0.22;
      break;
    }
    case 'sprocket': {
      addCyl(g, 0.4, 0.12, pal.dark, 0, 0.06, 0, 0, 0, 28);
      addCyl(g, 0.36, 0.1, pal.motion, 0, 0.13, 0, 0, 0, 28);
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        const tooth = addBox(g, 0.12, 0.12, 0.11, pal.motion, Math.cos(a) * 0.43, 0.13, Math.sin(a) * 0.43);
        tooth.rotation.y = -a;
      }
      addCyl(g, 0.2, 0.16, pal.steel, 0, 0.14, 0, 0, 0, 20);
      addCyl(g, 0.11, 0.18, pal.hole, 0, 0.14, 0, 0, 0, 16);
      topY = 0.22;
      break;
    }
    case 'beam-16':
    case 'beam-8':
    case 'beam-4': {
      const length = part.w - 0.2;
      addBox(g, length, 0.2, 0.62, pal.structure, 0, 0.1, 0);
      const holes = part.w * 2;
      const span = length - 0.52;
      for (let i = 0; i < holes; i += 1) {
        const x = -span / 2 + (holes === 1 ? 0 : (i / (holes - 1)) * span);
        addCyl(g, 0.1, 0.03, pal.hole, x, 0.21, 0, 0, 0, 16);
      }
      topY = 0.25;
      break;
    }
    default: {
      const w = part.w - 0.2;
      const h = part.h - 0.2;
      addBox(g, w, 0.4, h, pal.dark, 0, 0.2, 0);
      topY = 0.45;
    }
  }

  return { group: g, topY };
}

/* ------------------------------------------------------------------ */
/* Scene component                                                     */
/* ------------------------------------------------------------------ */

export function Scene3D({ robot, selectedId, onSelect, onMove }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const propsRef = useRef({ robot, selectedId, onSelect, onMove });
  propsRef.current = { robot, selectedId, onSelect, onMove };
  const rebuildRef = useRef<(() => void) | null>(null);
  const resetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError('The 3D view could not start in this browser. Use the 2D view.');
      return;
    }
    setError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xe9e5dc, 1);
    renderer.domElement.className = 'scene3d-canvas';
    wrap.appendChild(renderer.domElement);

    const labelRenderer = new CSS2DRenderer();
    labelRenderer.domElement.className = 'scene3d-labels';
    wrap.appendChild(labelRenderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    camera.position.set(0, 11.5, 12.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0.6);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 7;
    controls.maxDistance = 34;
    controls.minPolarAngle = 0.2;
    controls.maxPolarAngle = 1.38;
    controls.update();
    resetRef.current = () => {
      camera.position.set(0, 11.5, 12.5);
      controls.target.set(0, 0, 0.6);
      controls.update();
    };

    scene.add(new THREE.HemisphereLight(0xffffff, 0xc9c2b5, 1.15));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(9, 15, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xf2e8e3, 0.8);
    rimLight.position.set(-10, 7, -9);
    scene.add(rimLight);

    // Base plate, border, and grid lines.
    const plateMat = new THREE.MeshStandardMaterial({ color: 0xf8f6f1, metalness: 0.1, roughness: 0.9 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(COLS + 0.5, 0.24, ROWS + 0.5), plateMat);
    plate.position.set(0, -0.12, 0);
    scene.add(plate);
    const borderMat = new THREE.LineBasicMaterial({ color: 0xb6b0a3 });
    const border = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(COLS + 0.5, 0.24, ROWS + 0.5)), borderMat);
    border.position.set(0, -0.12, 0);
    scene.add(border);
    const linePts: number[] = [];
    for (let i = 0; i <= COLS; i += 1) {
      const x = -COLS / 2 + i;
      linePts.push(x, 0.012, -ROWS / 2, x, 0.012, ROWS / 2);
    }
    for (let j = 0; j <= ROWS; j += 1) {
      const z = -ROWS / 2 + j;
      linePts.push(-COLS / 2, 0.012, z, COLS / 2, 0.012, z);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
    const gridMat = new THREE.LineBasicMaterial({ color: 0xcfc9bd, transparent: true, opacity: 0.9 });
    scene.add(new THREE.LineSegments(gridGeo, gridMat));

    const pal = createPalette();
    const partsGroup = new THREE.Group();
    scene.add(partsGroup);

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const groundHit = new THREE.Vector3();
    interface DragState {
      instanceId: string;
      partId: string;
      rotation: Rotation;
      w: number;
      h: number;
      offsetX: number;
      offsetZ: number;
      startX: number;
      startZ: number;
      moved: boolean;
      group: THREE.Group;
      origX: number;
      origZ: number;
    }
    const drag: { current: DragState | null } = { current: null };
    const emptyDown: { current: { x: number; y: number } | null } = { current: null };

    // A click on empty space deselects a part. A drag on empty space orbits instead.
    function onEmptyUp(e: PointerEvent) {
      const start = emptyDown.current;
      emptyDown.current = null;
      window.removeEventListener('pointerup', onEmptyUp);
      window.removeEventListener('pointercancel', onEmptyUp);
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) {
        propsRef.current.onSelect(null);
      }
    }

    function setNdc(e: PointerEvent) {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    }

    function groundPoint(e: PointerEvent): THREE.Vector3 | null {
      setNdc(e);
      raycaster.setFromCamera(ndc, camera);
      return raycaster.ray.intersectPlane(groundPlane, groundHit) ? groundHit.clone() : null;
    }

    function findInstance(obj: THREE.Object3D | null): THREE.Group | null {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData && typeof cur.userData.instanceId === 'string') return cur as THREE.Group;
        cur = cur.parent;
      }
      return null;
    }

    const rebuild = () => {
      for (const child of [...partsGroup.children]) {
        partsGroup.remove(child);
        child.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          if (o.userData && o.userData.tempMat) {
            const mat = (o as THREE.LineSegments).material;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else mat.dispose();
          }
          if (o instanceof CSS2DObject) o.element.remove();
        });
      }
      const { robot: r, selectedId: sel } = propsRef.current;
      for (const pp of r.parts) {
        const part = getPart(pp.partId);
        if (!part) continue;
        const d = dims(part, pp.rotation);
        const model = buildModel(part, pal);
        const g = model.group;
        g.rotation.y = -THREE.MathUtils.degToRad(pp.rotation);
        g.position.set(pp.x + d.w / 2 - COLS / 2, 0, pp.y + d.h / 2 - ROWS / 2);
        g.userData.instanceId = pp.id;
        g.userData.partId = pp.partId;
        g.userData.rotation = pp.rotation;
        g.userData.w = d.w;
        g.userData.h = d.h;

        if (pp.id === sel) {
          const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(part.w - 0.04, model.topY + 0.16, part.h - 0.04));
          const outlineMat = new THREE.LineBasicMaterial({ color: 0x9f1024 });
          const outline = new THREE.LineSegments(outlineGeo, outlineMat);
          outline.position.set(0, (model.topY + 0.16) / 2, 0);
          outline.userData.tempMat = true;
          g.add(outline);
        }

        // Only the selected part shows a name label. This keeps the 3D view clean.
        if (pp.id === sel) {
          const el = document.createElement('div');
          el.className = 'part3d-label selected';
          el.textContent = pp.label;
          const label = new CSS2DObject(el);
          label.position.set(0, model.topY + 0.35, 0);
          g.add(label);
        }

        partsGroup.add(g);
      }
    };
    rebuildRef.current = rebuild;
    rebuild();

    function onDown(e: PointerEvent) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drag.current) return;
      setNdc(e);
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(partsGroup.children, true);
      let target: THREE.Group | null = null;
      for (const h of hits) {
        const inst = findInstance(h.object);
        if (inst) {
          target = inst;
          break;
        }
      }
      if (!target) {
        // Do not stop the event: OrbitControls uses it to orbit.
        emptyDown.current = { x: e.clientX, y: e.clientY };
        window.addEventListener('pointerup', onEmptyUp);
        window.addEventListener('pointercancel', onEmptyUp);
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      const instId = String(target.userData.instanceId);
      const gp = groundPoint(e);
      if (!gp) {
        propsRef.current.onSelect(instId);
        return;
      }
      drag.current = {
        instanceId: instId,
        partId: String(target.userData.partId),
        rotation: target.userData.rotation as Rotation,
        w: Number(target.userData.w),
        h: Number(target.userData.h),
        offsetX: gp.x - target.position.x,
        offsetZ: gp.z - target.position.z,
        startX: gp.x,
        startZ: gp.z,
        moved: false,
        group: target,
        origX: target.position.x,
        origZ: target.position.z,
      };
      controls.enabled = false;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }

    function onMove(e: PointerEvent) {
      const d = drag.current;
      if (!d) return;
      const gp = groundPoint(e);
      if (!gp) return;
      if (!d.moved && Math.hypot(gp.x - d.startX, gp.z - d.startZ) > 0.2) d.moved = true;
      if (!d.moved) return;
      const centerX = gp.x - d.offsetX;
      const centerZ = gp.z - d.offsetZ;
      let col = Math.round(centerX + COLS / 2 - d.w / 2);
      let row = Math.round(centerZ + ROWS / 2 - d.h / 2);
      col = Math.max(0, Math.min(COLS - d.w, col));
      row = Math.max(0, Math.min(ROWS - d.h, row));
      d.group.position.x = col + d.w / 2 - COLS / 2;
      d.group.position.z = row + d.h / 2 - ROWS / 2;
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const d = drag.current;
      drag.current = null;
      controls.enabled = true;
      if (!d) return;
      // Select on release. Selecting at pointerdown would rebuild the part groups in the middle of the drag.
      propsRef.current.onSelect(d.instanceId);
      if (!d.moved) return;
      const g = d.group;
      const col = Math.round(g.position.x + COLS / 2 - d.w / 2);
      const row = Math.round(g.position.z + ROWS / 2 - d.h / 2);
      const pos = nearestFree(propsRef.current.robot.parts, d.partId, d.rotation, col, row, d.instanceId);
      if (pos) {
        propsRef.current.onMove(d.instanceId, pos.x, pos.y);
      } else {
        g.position.x = d.origX;
        g.position.z = d.origZ;
      }
    }
    wrap.addEventListener('pointerdown', onDown, true);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
      labelRenderer.render(scene, camera);
    };
    animate();

    const resize = () => {
      const w = wrap.clientWidth || 640;
      const h = wrap.clientHeight || 480;
      renderer.setSize(w, h, false);
      labelRenderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('pointerup', onEmptyUp);
      window.removeEventListener('pointercancel', onEmptyUp);
      rebuildRef.current = null;
      resetRef.current = null;
      controls.dispose();
      // Dispose geometries and the selection-outline materials created for this scene.
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (o.userData && o.userData.tempMat) {
          const mat = (o as THREE.LineSegments).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      Object.values(pal).forEach((m) => m.dispose());
      plateMat.dispose();
      borderMat.dispose();
      gridMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === wrap) wrap.removeChild(renderer.domElement);
      if (labelRenderer.domElement.parentElement === wrap) wrap.removeChild(labelRenderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    rebuildRef.current?.();
  }, [robot.parts, selectedId]);

  return (
    <div className="scene3d-shell">
      <div className="scene3d-wrap" ref={wrapRef} role="img" aria-label="3D view of the robot. Drag empty space to orbit, drag a part to move it." />
      {error && <div className="scene3d-error">{error}</div>}
      {!error && <div className="scene3d-hint">Drag empty space to orbit · scroll or pinch to zoom · drag a part to move it</div>}
      <button type="button" className="scene3d-reset" onClick={() => resetRef.current?.()}>
        Reset view
      </button>
    </div>
  );
}
