import * as THREE from "three";
import { BOXES, FOUNTAIN, ISLANDS, PATHS, WORLD_BOUNDS as B, fbm, heightAt, landSd } from "./layout";
import type { Look } from "./looks";

/* The ground, the sea and the sky, all made in code. The ground's colour is painted once into a canvas (grass,
   sand, cobbled paths), so a path has a crisp edge however coarse the mesh is. */

const W = B.x1 - B.x0, D = B.z1 - B.z0;
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
function rnd(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const c3 = (n: number) => new THREE.Color(n);

/** The island colours as a map, used for the ground and, smaller, for the corner map. */
export function paintGround(look: Look, size: number) {
  const cv = document.createElement("canvas"); cv.width = size; cv.height = Math.round(size * (D / W));
  const g = cv.getContext("2d")!, sx = cv.width / W, sz = cv.height / D;
  const small = document.createElement("canvas"); small.width = 640; small.height = Math.round(640 * (D / W));
  const sg = small.getContext("2d")!, img = sg.createImageData(small.width, small.height);
  const grassA = c3(look.grassA), grassB = c3(look.grassB), sand = c3(look.sand), rock = c3(look.rock), wood = c3(look.grassA).multiplyScalar(0.72), tmp = new THREE.Color();
  for (let j = 0; j < small.height; j++) for (let i = 0; i < small.width; i++) {
    const x = B.x0 + (i + 0.5) * (W / small.width), z = B.z0 + (j + 0.5) * (D / small.height), h = heightAt(x, z), n = fbm(x * 0.09, z * 0.09);
    tmp.copy(grassA).lerp(grassB, THREE.MathUtils.smoothstep(n, 0.32, 0.68));
    const w = ISLANDS[0]; const inWood = Math.hypot((x - w.cx) / w.rx, (z - w.cz) / w.rz) < 1.1;
    if (inWood) tmp.lerp(wood, 0.55);
    if (h > 3.2) tmp.lerp(rock, THREE.MathUtils.smoothstep(h + n * 2, 4.2, 6.8) * 0.75);
    tmp.lerp(sand, 1 - THREE.MathUtils.smoothstep(h + (n - 0.5) * 0.5, 0.55, 1.0));
    const k = i + j * small.width, o = k * 4, s = (v: number) => Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
    img.data[o] = s(tmp.r); img.data[o + 1] = s(tmp.g); img.data[o + 2] = s(tmp.b); img.data[o + 3] = 255;
  }
  sg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(small, 0, 0, cv.width, cv.height);
  const px = (x: number) => (x - B.x0) * sx, pz = (z: number) => (z - B.z0) * sz;
  g.lineCap = "round"; g.lineJoin = "round";
  const stroke = (extra: number, style: string) => { g.strokeStyle = style; for (const p of PATHS) { g.lineWidth = (p.hw * 2 + extra) * sx; g.beginPath(); g.moveTo(px(p.a.x), pz(p.a.z)); g.lineTo(px(p.b.x), pz(p.b.z)); g.stroke(); } };
  const edge = c3(look.path).multiplyScalar(0.62);
  stroke(0.9, `rgba(${Math.round(Math.pow(edge.r, 1 / 2.2) * 255)},${Math.round(Math.pow(edge.g, 1 / 2.2) * 255)},${Math.round(Math.pow(edge.b, 1 / 2.2) * 255)},.55)`);
  stroke(0, hex(look.path));
  // the square round the fountain and the paved fronts of the buildings
  g.fillStyle = hex(look.path); g.beginPath(); g.arc(px(FOUNTAIN.x), pz(FOUNTAIN.z), 13 * sx, 0, 7); g.fill();
  for (const b of BOXES) { g.fillRect(px(b.x0 - 1.2), pz(b.z0 - 1.2), (b.x1 - b.x0 + 2.4) * sx, (b.z1 - b.z0 + 2.4) * sz); }
  // cobbles: flecks along every path
  if (size >= 1024) {
    const r = rnd(77);
    for (const p of PATHS) {
      const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = Math.hypot(dx, dz), nx = -dz / len, nz = dx / len;
      for (let n = Math.round(len * p.hw * 9); n > 0; n--) {
        const t = r(), o = (r() - 0.5) * 2 * p.hw * 0.95, x = p.a.x + dx * t + nx * o, z = p.a.z + dz * t + nz * o, v = r();
        g.fillStyle = v < 0.5 ? "rgba(255,255,255,.14)" : "rgba(70,50,30,.13)";
        g.beginPath(); g.ellipse(px(x), pz(z), (0.12 + r() * 0.2) * sx, (0.09 + r() * 0.14) * sx, r() * 3, 0, 7); g.fill();
      }
    }
  }
  return cv;
}

function detailTexture() {
  const size = 256, data = new Uint8Array(size * size * 4), r = rnd(9);
  for (let i = 0; i < size * size; i++) { const v = 90 + r() * 165; data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(data, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export function makeGround(look: Look, opts: { cell: number; paint: number; aniso: number }) {
  const nx = Math.round(W / opts.cell), nz = Math.round(D / opts.cell);
  const geo = new THREE.PlaneGeometry(W, D, nx, nz); geo.rotateX(-Math.PI / 2); geo.translate((B.x0 + B.x1) / 2, 0, (B.z0 + B.z1) / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const map = new THREE.CanvasTexture(paintGround(look, opts.paint)); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = opts.aniso;
  const detail = detailTexture();
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.96, metalness: 0 });
  mat.envMapIntensity = 0.5;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = { value: detail };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vWxz;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWxz = position.xz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vWxz; uniform sampler2D uDetail;")
      .replace("#include <map_fragment>", "#include <map_fragment>\nfloat dA = texture2D(uDetail, vWxz * 0.41).r, dB = texture2D(uDetail, vWxz * 1.73).r; diffuseColor.rgb *= 0.84 + 0.22 * dA + 0.1 * dB;");
  };
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true;
  return mesh;
}

export function makeSea(look: Look) {
  // how far from the coast each spot is, for the shallows and the foam
  const nx = 512, nz = Math.round(512 * (D / W)), data = new Uint8Array(nx * nz * 4);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const v = Math.max(0, Math.min(255, Math.round(((landSd(B.x0 + (i + 0.5) * (W / nx), B.z0 + (j + 0.5) * (D / nz)) + 16) / 64) * 255)));
    const o = (i + j * nx) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  const shore = new THREE.DataTexture(data, nx, nz); shore.magFilter = shore.minFilter = THREE.LinearFilter; shore.needsUpdate = true;
  const uniforms = {
    uT: { value: 0 }, uShore: { value: shore }, uDeep: { value: c3(look.deep) }, uShallow: { value: c3(look.shallow) }, uFoam: { value: c3(look.foam) }, uSky: { value: c3(look.horizon) },
    uSun: { value: c3(look.sun) }, uFog: { value: c3(look.fog) }, uFogD: { value: look.fogD }, uSunDir: { value: new THREE.Vector3(...look.sunDir).normalize() }, uB: { value: new THREE.Vector4(B.x0, B.z0, B.x1, B.z1) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform float uT, uFogD; uniform sampler2D uShore; uniform vec3 uDeep, uShallow, uFoam, uSky, uSun, uFog, uSunDir; uniform vec4 uB; varying vec3 vW;
      vec2 wave(vec2 p, vec2 d, float f, float s, float a){ float ph = dot(p, d) * f + uT * s; return d * cos(ph) * a * f; }
      void main(){
        vec2 p = vW.xz; vec2 uv = (p - uB.xy) / (uB.zw - uB.xy);
        float sd = (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ? texture2D(uShore, uv).r * 64.0 - 16.0 : 48.0;
        vec2 g = wave(p, vec2(0.8, 0.6), 0.32, 1.1, 0.16) + wave(p, vec2(-0.5, 0.86), 0.57, 1.6, 0.08) + wave(p, vec2(0.95, -0.3), 1.1, 2.3, 0.035) + wave(p, vec2(-0.2, -0.98), 2.3, 3.1, 0.016);
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y)); vec3 V = normalize(cameraPosition - vW);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 c = mix(uShallow, uDeep, smoothstep(0.0, 20.0, sd));
        c = mix(c, uSky, fres * 0.6);
        vec3 H = normalize(V + uSunDir); c += uSun * pow(max(dot(N, H), 0.0), 240.0) * 1.8;
        float wob = sin(p.x * 0.31 + uT * 0.4) * 0.7 + sin(p.y * 0.27 - uT * 0.3) * 0.7;
        float ring = sin(sd * 1.5 - uT * 1.05 + wob) * 0.5 + 0.5;
        float foam = smoothstep(0.62, 0.96, ring) * smoothstep(8.0, 0.8, sd) * 0.75 + smoothstep(1.5, 0.3, sd);
        c = mix(c, uFoam, clamp(foam, 0.0, 1.0) * 0.86);
        float d = length(cameraPosition - vW); float f = 1.0 - exp(-uFogD * uFogD * d * d);
        gl_FragColor = vec4(mix(c, uFog, f), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.PlaneGeometry(3600, 3600); geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
  return { mesh, uniforms, tick: (t: number) => { uniforms.uT.value = t; } };
}

export function makeSky(look: Look) {
  const uniforms = { uZ: { value: c3(look.zenith) }, uH: { value: c3(look.horizon) }, uSun: { value: c3(look.sun) }, uDir: { value: new THREE.Vector3(...look.sunDir).normalize() } };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms,
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 uZ, uH, uSun, uDir; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float k = pow(clamp(d.y, 0.0, 1.0), 0.55); vec3 c = mix(uH, uZ, k);
        float s = max(dot(d, uDir), 0.0); c += uSun * (pow(s, 900.0) * 2.4 + pow(s, 24.0) * 0.28);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1700, 32, 20), mat); dome.frustumCulled = false; dome.renderOrder = -1;
  const group = new THREE.Group(); group.add(dome); group.userData.u = uniforms;
  if (look.stars > 0) {
    const r = rnd(5), n = 1400, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const u = r() * Math.PI * 2, v = 0.05 + r() * 0.95, k = Math.sqrt(1 - v * v); p[i * 3] = Math.cos(u) * k * 1600; p[i * 3 + 1] = v * 1600; p[i * 3 + 2] = Math.sin(u) * k * 1600; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2.1, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false })); stars.frustumCulled = false;
    group.add(stars);
  }
  return group;
}

/** The corner map: land, paths and buildings over the sea. */
export function paintMap(look: Look) {
  const cv = paintGround(look, 480), g = cv.getContext("2d")!, img = g.getImageData(0, 0, cv.width, cv.height), sea = c3(look.deep), s = (v: number) => Math.round(Math.pow(v, 1 / 2.2) * 255);
  for (let j = 0; j < cv.height; j++) for (let i = 0; i < cv.width; i++) {
    if (heightAt(B.x0 + (i + 0.5) * (W / cv.width), B.z0 + (j + 0.5) * (D / cv.height)) > 0.05) continue;
    const o = (i + j * cv.width) * 4; img.data[o] = s(sea.r); img.data[o + 1] = s(sea.g); img.data[o + 2] = s(sea.b);
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = "rgba(60,40,30,.75)"; const k = cv.width / W;
  for (const b of BOXES) g.fillRect((b.x0 - B.x0) * k, (b.z0 - B.z0) * k, (b.x1 - b.x0) * k, (b.z1 - b.z0) * k);
  return cv;
}
