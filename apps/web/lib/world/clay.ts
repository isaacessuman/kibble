import * as THREE from "three";

/* The clay finish (11 Nov): what turns the town's plain shapes into something that looks hand-made from modelling
   clay. Three things, added to any standard material through its shader:
   - a fine, uneven surface: two octaves of 3D noise in world space, read as a bump, so every wall and roof has the
     soft dents of a thumb-pressed surface; no textures or UVs needed, so it works on every shape the kit makes
   - a gentle mottling of the colour, as real clay is never one flat tone
   - a soft glow where a surface turns away from the camera, the way light creeps into the edge of clay or wax
   The level of detail follows the device: phones get the colour only. */

export type ClayOpts = { bump?: number; freq?: number; mottle?: number; rim?: number };
export type ClayLevel = 0 | 1 | 2;

const NOISE = /* glsl */ `
  // wrapped first: far from the middle of the map, sin() of a huge number is just noise in the low bits
  float clayH(vec3 p){ p = mod(p, 157.0); return fract(sin(dot(p, vec3(12.71, 31.17, 7.47))) * 43758.5453); }
  // value noise and its exact gradient: (value, d/dx, d/dy, d/dz)
  vec4 clayD(vec3 p){
    vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
    float a = clayH(i), b = clayH(i + vec3(1,0,0)), c = clayH(i + vec3(0,1,0)), d = clayH(i + vec3(1,1,0));
    float e = clayH(i + vec3(0,0,1)), f1 = clayH(i + vec3(1,0,1)), g = clayH(i + vec3(0,1,1)), h = clayH(i + vec3(1,1,1));
    float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + g, k6 = a - b - e + f1, k7 = -a + b + c - d + e - f1 - g + h;
    return vec4(a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z,
      du * vec3(k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z, k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x, k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y));
  }
  float clayN(vec3 p){ return clayD(p).x; }`;

let LEVEL: ClayLevel = 2;
/** The engine sets this once, before it builds the world, from the device's tier. */
export const setClayLevel = (l: ClayLevel) => { LEVEL = l; };
export const clayLevel = () => LEVEL;

/** Adds the clay finish to a material, after whatever shader changes it already makes. */
export function clay<T extends THREE.MeshStandardMaterial>(mat: T, o: ClayOpts = {}, level: ClayLevel = LEVEL): T {
  const u = { uClayBump: { value: level >= 2 ? (o.bump ?? 1) : 0 }, uClayFreq: { value: o.freq ?? 2.2 }, uClayMottle: { value: o.mottle ?? 0.1 }, uClayRim: { value: level >= 1 ? (o.rim ?? 0.12) : 0 } };
  const before = mat.onBeforeCompile.bind(mat), key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vClayW;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vec4 clayW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        clayW = instanceMatrix * clayW;
        #endif
        vClayW = (modelMatrix * clayW).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vClayW; uniform float uClayBump, uClayFreq, uClayMottle, uClayRim;\n${NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        diffuseColor.rgb *= 1.0 + (clayN(vClayW * 0.37) - 0.5) * uClayMottle * 1.6 + (clayN(vClayW * 2.3) - 0.5) * uClayMottle * 0.35;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        if (uClayBump > 0.0) {
          // the dents' slope, worked out exactly rather than from neighbouring pixels, so they stay smooth up close
          vec3 q = vClayW * uClayFreq;
          vec3 grad = (clayD(q).yzw * 0.7 + clayD(q * 2.9 + 11.0).yzw * 0.87) * uClayFreq;
          // fades out where the dents get smaller than a few pixels, so far walls stay calm instead of shimmering
          float near = 1.0 - smoothstep(0.1, 0.45, length(fwidth(q)));
          vec3 vg = mat3(viewMatrix) * grad;
          normal = normalize(normal - (vg - dot(vg, normal) * normal) * uClayBump * 0.045 * near);
        }`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        float clayRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * clayRim * uClayRim;`);
  };
  mat.customProgramCacheKey = () => `${key()}|clay${level}`;
  mat.needsUpdate = true;
  return mat;
}
