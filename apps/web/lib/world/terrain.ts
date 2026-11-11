import * as THREE from "three";
import { BOXES, FOUNTAIN, ISLANDS, PATHS, SOLIDS, WORLD_BOUNDS as B, fbm, heightAt, landSd, hyp, hyp3 } from "./layout";
import type { Look } from "./looks";
import { ROAD_HW, TRACK } from "./track";

/* The ground, the sea and the sky, all made in code. The ground's colour is painted once into a canvas (grass,
   sand, cobbled paths), so a path has a crisp edge however coarse the mesh is. */

const W = B.x1 - B.x0, D = B.z1 - B.z0;
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
function rnd(a: number) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const c3 = (n: number) => new THREE.Color(n);

/** The land's colours, worked out once at low resolution; everything sharper is drawn over it. */
function paintBase(look: Look, width: number) {
  const small = document.createElement("canvas"); small.width = width; small.height = Math.round(width * (D / W));
  const sg = small.getContext("2d")!, img = sg.createImageData(small.width, small.height);
  const grassA = c3(look.grassA), grassB = c3(look.grassB), sand = c3(look.sand), rock = c3(look.rock), wood = c3(look.grassA).multiplyScalar(0.72), moss = c3(look.grassA).lerp(c3(0x3d6a55), 0.62), heather = c3(look.grassB).lerp(c3(0xa77f9a), 0.34), crop = c3(look.grassB).lerp(c3(0xe8c15a), 0.55), snow = c3(0xfff3e6), tmp = new THREE.Color();
  const inI = (i: (typeof ISLANDS)[number], x: number, z: number) => hyp((x - i.cx) / i.rx, (z - i.cz) / i.rz) < 1.1;
  const isle = (id: string) => ISLANDS.find((i) => i.id === id)!, woodI = isle("wood"), peak = isle("peak"), fen = isle("fen"), coral = isle("coral"), orchard = isle("orchard");
  for (let j = 0; j < small.height; j++) for (let i = 0; i < small.width; i++) {
    const x = B.x0 + (i + 0.5) * (W / small.width), z = B.z0 + (j + 0.5) * (D / small.height), h = heightAt(x, z), n = fbm(x * 0.09, z * 0.09);
    tmp.copy(grassA).lerp(grassB, THREE.MathUtils.smoothstep(n, 0.32, 0.68));
    if (inI(woodI, x, z)) tmp.lerp(wood, 0.55);
    else if (inI(peak, x, z)) tmp.lerp(heather, 0.6);
    else if (inI(fen, x, z)) tmp.lerp(moss, 0.42 + THREE.MathUtils.smoothstep(n, 0.42, 0.62) * 0.5);
    else if (inI(coral, x, z)) tmp.lerp(sand, 0.62);
    else if (inI(orchard, x, z)) { const row = Math.sin((x + z) * 0.42) * 0.5 + 0.5; tmp.lerp(crop, THREE.MathUtils.smoothstep(n, 0.36, 0.55) * (0.35 + row * 0.5)); }
    if (h > 3.2) tmp.lerp(rock, THREE.MathUtils.smoothstep(h + n * 2, 4.2, 6.8) * 0.75);
    if (h > 13) tmp.lerp(snow, THREE.MathUtils.smoothstep(h + n * 3, 15, 20));
    tmp.lerp(sand, 1 - THREE.MathUtils.smoothstep(h + (n - 0.5) * 0.5, 0.55, 1.0));
    const o = (i + j * small.width) * 4, c = (v: number) => Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
    img.data[o] = c(tmp.r); img.data[o + 1] = c(tmp.g); img.data[o + 2] = c(tmp.b); img.data[o + 3] = 255;
  }
  sg.putImageData(img, 0, 0);
  return small;
}

type Rect = { x0: number; z0: number; x1: number; z1: number };
const touches = (p: { a: { x: number; z: number }; b: { x: number; z: number } }, r: Rect, m: number) => Math.max(p.a.x, p.b.x) > r.x0 - m && Math.min(p.a.x, p.b.x) < r.x1 + m && Math.max(p.a.z, p.b.z) > r.z0 - m && Math.min(p.a.z, p.b.z) < r.z1 + m;
/** Paints one rectangle of the world: colours from the base, then roads, cobbles, paving and the shade round each building. */
function paintRect(look: Look, base: HTMLCanvasElement, width: number, r: Rect) {
  const rw = r.x1 - r.x0, rh = r.z1 - r.z0, cv = document.createElement("canvas"); cv.width = width; cv.height = Math.round(width * (rh / rw));
  const g = cv.getContext("2d")!, sx = cv.width / rw, sz = cv.height / rh, bk = base.width / W;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(base, (r.x0 - B.x0) * bk, (r.z0 - B.z0) * bk, rw * bk, rh * bk, 0, 0, cv.width, cv.height);
  const px = (x: number) => (x - r.x0) * sx, pz = (z: number) => (z - r.z0) * sz, here = PATHS.filter((p) => touches(p, r, 8));
  // soft shade at the foot of everything that stands up
  for (const [m, a] of [[3.4, 0.05], [2.2, 0.07], [1.1, 0.09]] as const) { g.fillStyle = `rgba(38,24,14,${a})`; for (const b of SOLIDS) g.fillRect(px(b.x0 - m), pz(b.z0 - m), (b.x1 - b.x0 + m * 2) * sx, (b.z1 - b.z0 + m * 2) * sz); }
  g.lineCap = "round"; g.lineJoin = "round";
  const stroke = (extra: number, style: string) => { g.strokeStyle = style; for (const p of here) { g.lineWidth = (p.hw * 2 + extra) * sx; g.beginPath(); g.moveTo(px(p.a.x), pz(p.a.z)); g.lineTo(px(p.b.x), pz(p.b.z)); g.stroke(); } };
  const edge = c3(look.path).multiplyScalar(0.62), c8 = (v: number) => Math.round(Math.pow(v, 1 / 2.2) * 255);
  stroke(1.6, `rgba(${c8(edge.r)},${c8(edge.g)},${c8(edge.b)},.22)`); stroke(0.8, `rgba(${c8(edge.r)},${c8(edge.g)},${c8(edge.b)},.5)`);
  stroke(0, hex(look.path));
  // the square round the fountain and the paved fronts of the buildings
  g.fillStyle = hex(look.path); g.beginPath(); g.arc(px(FOUNTAIN.x), pz(FOUNTAIN.z), 13 * sx, 0, 7); g.fill();
  for (const b of BOXES) g.fillRect(px(b.x0 - 1.2), pz(b.z0 - 1.2), (b.x1 - b.x0 + 2.4) * sx, (b.z1 - b.z0 + 2.4) * sz);
  if (sx >= 3) {
    const q = rnd(77), fleck = Math.min(1, sx / 12);
    for (const p of here) {
      const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = hyp(dx, dz), nx = -dz / len, nz = dx / len;
      for (let n = Math.round(len * p.hw * 12 * fleck); n > 0; n--) {
        const t = q(), o = (q() - 0.5) * 2 * p.hw * 0.95, x = p.a.x + dx * t + nx * o, z = p.a.z + dz * t + nz * o, v = q();
        g.fillStyle = v < 0.5 ? "rgba(255,255,255,.16)" : "rgba(70,50,30,.15)";
        g.beginPath(); g.ellipse(px(x), pz(z), (0.14 + q() * 0.22) * sx, (0.1 + q() * 0.16) * sx, q() * 3, 0, 7); g.fill();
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

/** The middle of the map, where people spend their time, gets its own sharper painting. */
const CORE: Rect = { x0: -128, z0: -64, x1: 128, z1: 160 }, CHUNK = 64;
const inRect = (r: Rect, x0: number, z0: number) => x0 >= r.x0 && z0 >= r.z0 && x0 + CHUNK <= r.x1 && z0 + CHUNK <= r.z1;

export function makeGround(look: Look, opts: { cell: number; paint: number; aniso: number }) {
  const base = paintBase(look, opts.paint >= 2048 ? 800 : 480);
  const detail = detailTexture();
  const material = (cv: HTMLCanvasElement) => {
    const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = opts.aniso;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.96, metalness: 0 });
    mat.envMapIntensity = 0.5;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uDetail = { value: detail };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vWxz;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWxz = position.xz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vWxz; uniform sampler2D uDetail;")
        .replace("#include <map_fragment>", "#include <map_fragment>\nfloat dA = texture2D(uDetail, vWxz * 0.41).r, dB = texture2D(uDetail, vWxz * 1.73).r, dC = texture2D(uDetail, vWxz * 0.073).r; diffuseColor.rgb *= 0.8 + 0.2 * dA + 0.1 * dB + 0.14 * dC;");
    };
    return mat;
  };
  const core = material(paintRect(look, base, opts.paint, CORE)), far = material(paintRect(look, base, Math.min(2048, opts.paint), B));
  const group = new THREE.Group(), fine = opts.cell < 2 ? 52 : 26;
  for (let cz = Math.floor(B.z0 / CHUNK) * CHUNK; cz < B.z1; cz += CHUNK) for (let cx = Math.floor(B.x0 / CHUNK) * CHUNK; cx < B.x1; cx += CHUNK) {
    // a patch of nothing but open sea is never built
    let wet = true;
    for (let a = 0; a <= 8 && wet; a++) for (let c = 0; c <= 8 && wet; c++) if (landSd(cx + (a / 8) * CHUNK, cz + (c / 8) * CHUNK) < 12) wet = false;
    if (wet) continue;
    const r = inRect(CORE, cx, cz) ? CORE : B, rw = r.x1 - r.x0, rh = r.z1 - r.z0, n = r === CORE ? fine : 26, cell = CHUNK / n, row = n + 3, hs = new Float32Array(row * row);
    for (let j = 0; j < row; j++) for (let i = 0; i < row; i++) {
      const x = cx + (i - 1) * cell, z = cz + (j - 1) * cell; let h = heightAt(x, z);
      // a bridge is a deck on legs: the ground doesn't follow it out over the water
      if (h > 0 && landSd(x, z) > 2) h = -0.6;
      hs[i + j * row] = h;
    }
    // the sharp middle of the map meets the coarser land around it without a crack
    if (n !== 26) for (let i = 2; i < n + 1; i += 2) { const a = 1, b = n + 1; hs[i + a * row] = (hs[i - 1 + a * row] + hs[i + 1 + a * row]) / 2; hs[i + b * row] = (hs[i - 1 + b * row] + hs[i + 1 + b * row]) / 2; hs[a + i * row] = (hs[a + (i - 1) * row] + hs[a + (i + 1) * row]) / 2; hs[b + i * row] = (hs[b + (i - 1) * row] + hs[b + (i + 1) * row]) / 2; }
    const v = n + 1, count = v * v, pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2), idx = new Uint32Array(n * n * 6);
    for (let j = 0; j < v; j++) for (let i = 0; i < v; i++) {
      const k = i + j * v, h = (a: number, c: number) => hs[i + 1 + a + (j + 1 + c) * row], x = cx + i * cell, z = cz + j * cell;
      pos[k * 3] = x; pos[k * 3 + 1] = h(0, 0); pos[k * 3 + 2] = z;
      const nx = h(-1, 0) - h(1, 0), ny = 2 * cell, nz = h(0, -1) - h(0, 1), l = hyp3(nx, ny, nz);
      nor[k * 3] = nx / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nz / l;
      uv[k * 2] = (x - r.x0) / rw; uv[k * 2 + 1] = 1 - (z - r.z0) / rh;
    }
    for (let j = 0, t = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = i + j * v, b = a + 1, c = a + v, d = c + 1; idx[t++] = a; idx[t++] = c; idx[t++] = b; idx[t++] = b; idx[t++] = c; idx[t++] = d; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.Mesh(geo, r === CORE ? core : far); m.receiveShadow = true; group.add(m);
  }
  group.userData.base = base;
  return group;
}

export function makeSea(look: Look) {
  // how far from the coast each spot is, for the shallows and the foam
  const nx = 640, nz = Math.round(640 * (D / W)), data = new Uint8Array(nx * nz * 4);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const v = Math.max(0, Math.min(255, Math.round(((landSd(B.x0 + (i + 0.5) * (W / nx), B.z0 + (j + 0.5) * (D / nz)) + 16) / 64) * 255)));
    const o = (i + j * nx) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  const shore = new THREE.DataTexture(data, nx, nz); shore.magFilter = shore.minFilter = THREE.LinearFilter; shore.needsUpdate = true;
  const uniforms = {
    uT: { value: 0 }, uShore: { value: shore }, uDeep: { value: c3(look.deep) }, uShallow: { value: c3(look.shallow) }, uFoam: { value: c3(look.foam) }, uSky: { value: c3(look.horizon) }, uZen: { value: c3(look.zenith) },
    uSun: { value: c3(look.sun) }, uFog: { value: c3(look.fog) }, uFogD: { value: look.fogD }, uSunDir: { value: new THREE.Vector3(...look.sunDir).normalize() }, uB: { value: new THREE.Vector4(B.x0, B.z0, B.x1, B.z1) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform float uT, uFogD; uniform sampler2D uShore; uniform vec3 uDeep, uShallow, uFoam, uSky, uZen, uSun, uFog, uSunDir; uniform vec4 uB; varying vec3 vW;
      vec2 wave(vec2 p, vec2 d, float f, float s, float a){ float ph = dot(p, d) * f + uT * s; return d * cos(ph) * a * f; }
      float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        vec2 p = vW.xz; vec2 uv = (p - uB.xy) / (uB.zw - uB.xy);
        float sd = (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ? texture2D(uShore, uv).r * 64.0 - 16.0 : 48.0;
        float d = length(cameraPosition - vW), near = smoothstep(240.0, 30.0, d);
        vec2 g = wave(p, vec2(0.8, 0.6), 0.32, 1.1, 0.16) + wave(p, vec2(-0.5, 0.86), 0.57, 1.6, 0.08) + wave(p, vec2(0.95, -0.3), 1.1, 2.3, 0.035) + wave(p, vec2(-0.2, -0.98), 2.3, 3.1, 0.016);
        g += near * vec2(vnoise(p * 0.9 + uT * 0.35) - 0.5, vnoise(p * 0.9 - uT * 0.3 + 17.0) - 0.5) * 0.16;
        g += near * vec2(vnoise(p * 2.7 - uT * 0.7 + 5.0) - 0.5, vnoise(p * 2.7 + uT * 0.6 + 31.0) - 0.5) * 0.08;
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y)); vec3 V = normalize(cameraPosition - vW);
        float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 4.0);
        float patchy = vnoise(p * 0.018 + uT * 0.01);
        vec3 c = mix(uShallow, uDeep * (0.82 + patchy * 0.36), smoothstep(0.0, 22.0, sd));
        c = mix(c, uShallow * 1.25, smoothstep(5.0, 0.2, sd) * 0.45);
        vec3 R = reflect(-V, N);
        // the real sky in the reflection: its gradient, and the glow round the sun
        vec3 sky = mix(uSky, uZen, pow(clamp(R.y, 0.0, 1.0), 0.55)); float sr = max(dot(R, uSunDir), 0.0); sky += uSun * (pow(sr, 24.0) * 0.3 + pow(sr, 5.0) * 0.08);
        c = mix(c, sky, 0.1 + fres * 0.72);
        // sunlight rippling over the sandy bottom in the shallows
        vec2 cq = p * 0.55 + vec2(vnoise(p * 0.21 + uT * 0.12), vnoise(p * 0.19 - uT * 0.1 + 7.0)) * 3.0;
        float caus = pow(abs(sin(cq.x + uT * 0.8) + sin(cq.y * 1.13 - uT * 0.65) + sin((cq.x + cq.y) * 0.71 + uT * 0.5)) / 3.0, 3.0);
        c += uSun * caus * smoothstep(12.0, 1.5, sd) * near * 0.32;
        vec3 H = normalize(V + uSunDir); float spec = max(dot(N, H), 0.0);
        c += uSun * (pow(spec, 340.0) * 2.4 + pow(spec, 40.0) * 0.16);
        float wob = sin(p.x * 0.31 + uT * 0.4) * 0.7 + sin(p.y * 0.27 - uT * 0.3) * 0.7;
        float ring = sin(sd * 1.5 - uT * 1.05 + wob) * 0.5 + 0.5;
        float lace = vnoise(p * 1.8 + uT * 0.2) * 0.6 + vnoise(p * 4.2 - uT * 0.3) * 0.4;
        float foam = smoothstep(0.8, 0.98, ring) * smoothstep(5.5, 0.8, sd) * 0.6 * smoothstep(0.32, 0.66, lace) + smoothstep(1.1, 0.2, sd) * (0.4 + lace * 0.6);
        foam += near * smoothstep(0.78, 0.92, lace) * smoothstep(0.24, 0.5, length(g)) * 0.2;
        c = mix(c, uFoam, clamp(foam, 0.0, 1.0) * 0.86);
        float f = 1.0 - exp(-uFogD * uFogD * d * d);
        gl_FragColor = vec4(mix(c, uFog, f), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.PlaneGeometry(3600, 3600); geo.rotateX(-Math.PI / 2);
  // drawn after the land: the sea lies under every island, and drawn first its whole dear shader ran for pixels the land
  // then covered
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 1;
  return { mesh, uniforms, tick: (t: number) => { uniforms.uT.value = t; } };
}

export function makeSky(look: Look) {
  const dir = new THREE.Vector3(...look.sunDir).normalize();
  // how much dawn or dusk is in the sky: a low sun sets the horizon on its side burning, never at night
  const glow = look.stars > 0 ? 0 : 1 - THREE.MathUtils.smoothstep(dir.y, 0.15, 0.85);
  const uniforms = { uZ: { value: c3(look.zenith) }, uH: { value: c3(look.horizon) }, uSun: { value: c3(look.sun) }, uDir: { value: dir }, uGlow: { value: glow }, uWarm: { value: c3(0xff9a5c) }, uHaze: { value: look.stars > 0 ? 0.18 : 0.38 } };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms,
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 uZ, uH, uSun, uDir, uWarm; uniform float uGlow, uHaze; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float k = pow(clamp(d.y, 0.0, 1.0), 0.55); vec3 c = mix(uH, uZ, k);
        float s = max(dot(d, uDir), 0.0), low = 1.0 - smoothstep(-0.02, 0.3, d.y);
        // clamped: on the line of sky exactly towards or away from the sun, rounding puts this a hair outside 0..1, and a
        // power of a negative number is not a number; one such pixel, smeared by the glow, blanked half the screen
        float side = clamp(dot(normalize(d.xz + vec2(1e-4)), normalize(uDir.xz + vec2(1e-4))) * 0.5 + 0.5, 0.0, 1.0);
        // the haze: a milky band along the horizon, a little brighter on the sun's side
        c = mix(c, mix(uH, vec3(1.0), 0.4 + side * 0.2), pow(low, 2.4) * uHaze);
        // dawn and dusk: orange low on the sun's side, a dusty pink belt opposite, a warm wash across the lower sky
        c = mix(c, uWarm, uGlow * pow(side, 2.4) * pow(low, 1.5) * 0.7);
        c = mix(c, vec3(0.9, 0.64, 0.76), uGlow * pow(1.0 - side, 2.2) * pow(low, 2.2) * 0.3);
        c = mix(c, c * vec3(1.06, 0.97, 0.9), uGlow * (1.0 - k) * 0.6);
        c += uSun * (pow(s, 900.0) * 2.4 + pow(s, 24.0) * 0.28 + pow(s, 5.0) * 0.1 + pow(s, 2.0) * 0.06 * (1.0 + uGlow * 2.0));
        vec2 q = d.xz / (0.18 + max(d.y, 0.0)); float cl = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { cl += a * (sin(q.x * 1.7 + sin(q.y * 1.3) * 1.2) * sin(q.y * 2.1 + q.x * 0.4) * 0.5 + 0.5); q = q * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
        c = mix(c, mix(uH, vec3(1.0), 0.55), smoothstep(0.55, 0.86, cl) * smoothstep(0.02, 0.2, d.y) * (1.0 - smoothstep(0.55, 0.95, d.y)) * 0.42);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1700, 32, 20), mat); dome.frustumCulled = false; dome.renderOrder = 2; // last of the solid things: it sits at the far end of the picture, so only the pixels nothing else covered are shaded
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
export function paintMap(look: Look, base: HTMLCanvasElement) {
  const cv = paintRect(look, base, 640, B), g = cv.getContext("2d")!, img = g.getImageData(0, 0, cv.width, cv.height), sea = c3(look.deep), s = (v: number) => Math.round(Math.pow(v, 1 / 2.2) * 255);
  for (let j = 0; j < cv.height; j++) for (let i = 0; i < cv.width; i++) {
    if (heightAt(B.x0 + (i + 0.5) * (W / cv.width), B.z0 + (j + 0.5) * (D / cv.height)) > 0.05) continue;
    const o = (i + j * cv.width) * 4; img.data[o] = s(sea.r); img.data[o + 1] = s(sea.g); img.data[o + 2] = s(sea.b);
  }
  g.putImageData(img, 0, 0);
  const k = cv.width / W;
  // the go-kart track on Kartwheel Cay
  g.lineJoin = "round"; g.strokeStyle = "#4b4e5a"; g.lineWidth = Math.max(3, ROAD_HW * 2 * k); g.beginPath(); TRACK.forEach((s, i) => (i ? g.lineTo((s.x - B.x0) * k, (s.z - B.z0) * k) : g.moveTo((s.x - B.x0) * k, (s.z - B.z0) * k))); g.closePath(); g.stroke();
  g.fillStyle = "rgba(60,40,30,.75)";
  for (const b of SOLIDS) g.fillRect((b.x0 - B.x0) * k, (b.z0 - B.z0) * k, (b.x1 - b.x0) * k, (b.z1 - b.z0) * k);
  return cv;
}
