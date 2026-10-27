"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildItem } from "@/lib/pet3d-items";
import { DYE3D } from "@/lib/pet3d";
import { BASE_HUE_3D, paletteTint } from "@/lib/palette";

/* A pet in real 3D (Isaac, 27 Oct): its own model (public/pets/3d/<species>.glb, made from the pet's
   art), lit like a studio with a soft contact shadow, turned by dragging, zoomed by pinch or wheel.
   It is alive: it breathes and looks about when idle, hops and spins when tapped, turns to show off
   anything new put on it, and naps when asleep. Outfits are 3D pieces made and fitted by lib/pet3d-items.ts; dyes
   shift its colours like the shop's 2D dyes. Movement stops for anyone who turned motion off. */

export type Pet3DHandle = { hop: () => void };
type Props = { species: string; wear?: string[]; dye?: string | null; palette?: string | null; mood?: string; autoRotate?: boolean; className?: string; label?: string; onTap?: () => void; src?: string };


const loader = (() => {
  let l: GLTFLoader | null = null;
  return () => {
    if (l) return l;
    l = new GLTFLoader();
    // embedded textures through <img> (img-src allows blob:), not fetch(), which the site's connect-src
    // rightly refuses for blob: addresses: no loosening of the security policy needed
    l.register((parser) => { (parser as unknown as { textureLoader: THREE.Loader }).textureLoader = new THREE.TextureLoader(parser.options.manager); return { name: "kibble_img_textures" }; });
    return l;
  };
})();
const cache = new Map<string, Promise<THREE.Group>>();
/** A model from this site, decoded once and handed out as copies. */
export const loadModel = (url: string) => {
  if (!cache.has(url)) cache.set(url, loader().loadAsync(url).then((g) => g.scene));
  return cache.get(url)!.then((g) => g.clone(true));
};

export const Pet3D = forwardRef<Pet3DHandle, Props>(function Pet3D({ species, wear = [], dye = null, palette = null, mood = "content", autoRotate = true, className, label, onTap, src }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const live = useRef({ wear, dye, palette, mood, hop: 0, show: 0, onTap });
  live.current.dye = dye; live.current.palette = palette; live.current.mood = mood; live.current.onTap = onTap;
  const api = useRef<{ setWear: (w: string[]) => void; hop: () => void } | null>(null);
  useImperativeHandle(ref, () => ({ hop: () => api.current?.hop() }), []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // neutral tone mapping keeps the art's own colours (filmic washes the pastels out)
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // soft edges come from the light's shadow radius
    // the canvas fills the box and never sizes it (or each resize would grow the box, and the canvas)
    Object.assign(renderer.domElement.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block" });
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.9;
    const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 100);
    // a studio set like the art's: a soft warm key from the front right, a cool fill, a rim from behind
    const key = new THREE.DirectionalLight(0xfff1e3, 1.35);
    key.position.set(1.8, 3.4, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 8;
    key.shadow.bias = -0.0004;
    const fill = new THREE.DirectionalLight(0xe8f0ff, 0.45);
    fill.position.set(-3, 1.4, 2);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    rim.position.set(0, 2.2, -3.2);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xfffaf2, 0xeadfce, 0.55));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.ShadowMaterial({ opacity: 0.18 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 1.4;
    controls.maxDistance = 6;
    controls.minPolarAngle = Math.PI * 0.18;
    controls.maxPolarAngle = Math.PI * 0.52;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.1;
    // framed to fit the whole pet and anything it wears, from the front three-quarters, at any box shape
    const frame = () => {
      const box3 = new THREE.Box3().setFromObject(body);
      if (box3.isEmpty()) box3.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
      const size = box3.getSize(new THREE.Vector3()), mid = box3.getCenter(new THREE.Vector3());
      const vfov = (camera.fov * Math.PI) / 180, hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
      const dist = 1.5 * Math.max((size.y / 2) / Math.tan(vfov / 2), (Math.max(size.x, size.z) / 2) / Math.tan(hfov / 2)) + size.z / 2;
      controls.target.set(0, mid.y - size.y * 0.04, 0);
      const az = (22 * Math.PI) / 180, pol = (78 * Math.PI) / 180;
      camera.position.set(Math.sin(pol) * Math.sin(az) * dist, mid.y + Math.cos(pol) * dist, Math.sin(pol) * Math.cos(az) * dist);
      controls.update();
    };
    controls.addEventListener("start", () => { controls.autoRotate = false; });

    const pet = new THREE.Group(), body = new THREE.Group(), outfit = new THREE.Group();
    body.add(outfit);
    pet.add(body);
    scene.add(pet);

    // dyes and birth colours: a hue turn, saturation and brightness on the pet's own colours (not its
    // outfit's). A dye repaints the whole pet; a birth colour (lib/palette.ts) turns only the body's
    // own colour, leaving the belly, cheeks and eyes as made
    const uHue = { value: 0 }, uSat = { value: 1 }, uBri = { value: 1 }, uMask = { value: 0 }, uBase = { value: BASE_HUE_3D[species] ?? 0 };
    const tintable = (m: THREE.Material) => {
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uHue, uSat, uBri, uMask, uBase });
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
      };
      m.needsUpdate = true;
    };
    const shadowed = (o: THREE.Object3D) => o.traverse((x) => { if ((x as THREE.Mesh).isMesh) (x as THREE.Mesh).castShadow = true; });

    loadModel(src ?? `/pets/3d/${species}.glb`).then((model) => {
      if (!alive) return;
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // a glossy vinyl toy, as in the art: smooth, soft sheen, a light clear coat that catches the eyes
        const old = m.material as THREE.MeshStandardMaterial;
        const mat = new THREE.MeshPhysicalMaterial({ map: old.map, color: 0xffffff, roughness: 0.46, metalness: 0, clearcoat: 0.32, clearcoatRoughness: 0.28, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color(0xffffff) });
        if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = 8; }
        m.material = mat;
        tintable(mat);
      });
      shadowed(model);
      body.add(model);
      frame();
      setState("ready");
    }).catch(() => alive && setState("failed"));

    let wearing = "";
    const setWear = (list: string[]) => {
      const keyNow = list.slice().sort().join(",");
      if (keyNow === wearing) return;
      const added = list.some((s) => !wearing.split(",").includes(s));
      wearing = keyNow;
      outfit.traverse((x) => {
        const m = x as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        for (const mt of ([] as THREE.Material[]).concat(m.material)) mt.dispose();
      });
      outfit.clear();
      // each piece is built for this pet's shape (lib/pet3d-items.ts), so it is ready at once
      for (const sku of list) { const item = buildItem(species, sku); if (item) outfit.add(item); }
      if (added) live.current.show = clock.getElapsed();
    };
    const hop = () => { live.current.hop = clock.getElapsed(); };
    api.current = { setWear, hop };

    // a tap (not a drag) makes it hop and spin
    let down: { x: number; y: number } | null = null;
    const pd = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const pu = (e: PointerEvent) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) { hop(); live.current.onTap?.(); }
      down = null;
    };
    renderer.domElement.addEventListener("pointerdown", pd);
    renderer.domElement.addEventListener("pointerup", pu);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight || w;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      frame();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const clock = new THREE.Timer();
    let raf = 0;
    const tick = () => {
      clock.update();
      const t = clock.getElapsed();
      const L = live.current;
      const asleep = L.mood === "asleep", low = L.mood === "hungry" || L.mood === "sad";
      if (!reduce) {
        // breathing: slower and deeper asleep; a little bob and a look about when awake
        const speed = asleep ? 1.1 : 2.1, depth = asleep ? 0.02 : 0.012;
        const br = Math.sin(t * speed) * depth;
        body.scale.set(1 + br, 1 - br, 1 + br);
        body.rotation.x = asleep ? 0.12 : low ? 0.06 : 0;
        body.rotation.y = asleep ? 0 : Math.sin(t * 0.45) * 0.12;
        // a hop: up and down in 0.6 s, with a full turn
        const ht = t - L.hop;
        const hopping = L.hop > 0 && ht < 0.7;
        pet.position.y = hopping ? Math.sin((ht / 0.7) * Math.PI) * 0.22 : asleep ? 0 : Math.max(0, Math.sin(t * 1.05)) * 0.012;
        pet.rotation.y = hopping ? (ht / 0.7) * Math.PI * 2 : 0;
        // something new on: a slow turn to show it off
        const st = t - L.show;
        if (L.show > 0 && st < 1.4 && !hopping) pet.rotation.y = Math.sin((st / 1.4) * Math.PI) * 0.9;
      }
      // a halo bobs, sparkles twinkle, hearts float (lib/pet3d-items.ts marks them)
      if (!reduce) outfit.traverse((o) => {
        const a = o.userData.anim as { kind: string; phase: number } | undefined;
        if (!a) return;
        o.userData.base ??= { p: o.position.clone(), s: o.scale.clone() };
        const b = o.userData.base as { p: THREE.Vector3; s: THREE.Vector3 };
        if (a.kind === "bob") { o.position.y = b.p.y + Math.sin(t * 1.6 + a.phase) * 0.012; o.rotation.z = Math.sin(t * 0.9) * 0.06; }
        if (a.kind === "float") { o.position.y = b.p.y + Math.sin(t * 1.3 + a.phase) * 0.025; o.rotation.y = Math.sin(t * 0.8 + a.phase) * 0.5; }
        if (a.kind === "twinkle") { const k = 0.7 + 0.4 * Math.abs(Math.sin(t * 1.8 + a.phase)); o.scale.copy(b.s).multiplyScalar(k); o.rotation.z = t * 0.6 + a.phase; }
      });
      const d = L.dye && L.dye !== "dye-aurora" ? DYE3D[L.dye] : null;
      const birth = !L.dye ? paletteTint(species, L.palette, "model") : null;
      uMask.value = birth ? 1 : 0;
      uHue.value = L.dye === "dye-aurora" ? (t * 0.6) % (Math.PI * 2) : d ? (d[0] * Math.PI) / 180 : birth ? (birth.hue * Math.PI) / 180 : 0;
      uSat.value = d ? d[1] : L.dye === "dye-aurora" ? 1.15 : birth ? birth.sat : 1;
      uBri.value = d ? d[2] : birth ? birth.bri : 1;
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();
    setWear(live.current.wear);
    return () => {
      alive = false;
      api.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", pd);
      renderer.domElement.removeEventListener("pointerup", pu);
      controls.dispose();
      pmrem.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [species, src, autoRotate]);

  const wearKey = wear.slice().sort().join(",");
  useEffect(() => { live.current.wear = wear; api.current?.setWear(wear); }, [wearKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className={className} role="img" aria-label={label ?? `A ${species} in 3D: drag to turn it, tap to make it hop`} style={{ position: "relative", touchAction: "none" }}>
      {state !== "ready" && <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 13, opacity: 0.6 }}>{state === "failed" ? "3D model unavailable" : "Loading 3D…"}</span>}
    </div>
  );
});
