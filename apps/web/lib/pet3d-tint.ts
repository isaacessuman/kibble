import type * as THREE from "three";

/* The colour turn a pet's birth colour or dye makes in the model's own shader, shared by the pet viewer and the 3D
   world so a pet is the same colour in both. */
export type TintUniforms = { uHue: { value: number }; uSat: { value: number }; uBri: { value: number }; uMask: { value: number }; uBase: { value: number } };
export function patchTint(sh: THREE.WebGLProgramParametersWithUniforms, u: TintUniforms) {
  Object.assign(sh.uniforms, u);
  sh.fragmentShader = "uniform float uHue; uniform float uSat; uniform float uBri; uniform float uMask; uniform float uBase;\n" + sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
          { vec3 c = diffuseColor.rgb; float a = uHue; float co = cos(a), si = sin(a);
            mat3 h = mat3(0.213+0.787*co-0.213*si, 0.213-0.213*co+0.143*si, 0.213-0.213*co-0.787*si,
                          0.715-0.715*co-0.715*si, 0.715+0.285*co+0.140*si, 0.715-0.715*co+0.715*si,
                          0.072-0.072*co+0.928*si, 0.072-0.072*co-0.283*si, 0.072+0.928*co+0.072*si);
            float w = 1.0;
            if (uMask > 0.5) {
              vec3 s = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
              float mx = max(s.r, max(s.g, s.b)), mn = min(s.r, min(s.g, s.b)), d = mx - mn;
              float sat = mx > 0.0 ? d / mx : 0.0, hh = 0.0;
              if (d > 0.0) { if (mx == s.r) hh = mod((s.g - s.b) / d, 6.0); else if (mx == s.g) hh = (s.b - s.r) / d + 2.0; else hh = (s.r - s.g) / d + 4.0; hh *= 60.0; }
              float dist = abs(hh - uBase); dist = min(dist, 360.0 - dist);
              float nearH = 1.0 - clamp((dist - 30.0) / 30.0, 0.0, 1.0);
              float lo = uBase < 60.0 ? 0.14 : 0.03, span = uBase < 60.0 ? 0.18 : 0.1; // as lib/palette.ts bodyWeight
              w = nearH * clamp((sat - lo) / span, 0.0, 1.0);
            }
            vec3 t = h * c; float l = dot(t, vec3(0.2126, 0.7152, 0.0722)); t = mix(vec3(l), t, uSat) * uBri;
            diffuseColor.rgb = mix(c, clamp(t, 0.0, 1.0), w); }`);
}
