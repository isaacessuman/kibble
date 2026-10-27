"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { placeItem } from "@/lib/pet3d";

/* A pet in real 3D (Isaac, 27 Oct): its own model (public/pets/3d/<species>.glb, made from the pet's
   art), lit like a studio with a soft contact shadow, turned by dragging, zoomed by pinch or wheel.
   It is alive: it breathes and looks about when idle, hops and spins when tapped, turns to show off
   anything new put on it, and naps when asleep. Outfits are 3D pieces fitted by lib/pet3d.ts; dyes
   shift its colours like the shop's 2D dyes. Movement stops for anyone who turned motion off. */

export type Pet3DHandle = { hop: () => void };
type Props = { species: string; wear?: string[]; dye?: string | null; mood?: string; autoRotate?: boolean; className?: string; label?: string; onTap?: () => void; src?: string };

// the shop's dyes (lib/looks.ts DYES) as a hue turn (degrees), saturation and brightness
const DYE: Record<string, [number, number, number]> = {
  "dye-rose": [-28, 1.25, 1], "dye-mint": [115, 1.05, 1], "dye-sky": [185, 1.1, 1], "dye-lilac": [245, 1.05, 1], "dye-ink": [0, 0.35, 0.78],
};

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
const load = (url: string) => {
  if (!cache.has(url)) cache.set(url, loader().loadAsync(url).then((g) => g.scene));
  return cache.get(url)!.then((g) => g.clone(true));
};

export const Pet3D = forwardRef<Pet3DHandle, Props>(function Pet3D({ species, wear = [], dye = null, mood = "content", autoRotate = true, className, label, onTap, src }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const live = useRef({ wear, dye, mood, hop: 0, show: 0, onTap });
  live.current.dye = dye; live.current.mood = mood; live.current.onTap = onTap;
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
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // the canvas fills the box and never sizes it (or each resize would grow the box, and the canvas)
    Object.assign(renderer.domElement.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block" });
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.75;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    camera.position.set(0, 0.45, 3.1);
    const key = new THREE.DirectionalLight(0xfff4e8, 1.6);
    key.position.set(0.9, 3, 1.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.radius = 6;
    scene.add(key, new THREE.HemisphereLight(0xfff8ef, 0xe9dccb, 0.6));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.ShadowMaterial({ opacity: 0.18 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 5;
    controls.minPolarAngle = Math.PI * 0.18;
    controls.maxPolarAngle = Math.PI * 0.52;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.1;
    controls.target.set(0, 0.48, 0);
    controls.addEventListener("start", () => { controls.autoRotate = false; });

    const pet = new THREE.Group(), body = new THREE.Group(), outfit = new THREE.Group();
    body.add(outfit);
    pet.add(body);
    scene.add(pet);

    // dyes: a hue turn, saturation and brightness on the pet's own colours (not its outfit's)
    const uHue = { value: 0 }, uSat = { value: 1 }, uBri = { value: 1 };
    const tintable = (m: THREE.Material) => {
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uHue = uHue; sh.uniforms.uSat = uSat; sh.uniforms.uBri = uBri;
        sh.fragmentShader = "uniform float uHue; uniform float uSat; uniform float uBri;\n" + sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
          { vec3 c = diffuseColor.rgb; float a = uHue; float co = cos(a), si = sin(a);
            mat3 h = mat3(0.213+0.787*co-0.213*si, 0.213-0.213*co+0.143*si, 0.213-0.213*co-0.787*si,
                          0.715-0.715*co-0.715*si, 0.715+0.285*co+0.140*si, 0.715-0.715*co+0.715*si,
                          0.072-0.072*co+0.928*si, 0.072-0.072*co-0.283*si, 0.072+0.928*co+0.072*si);
            c = h * c; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, uSat) * uBri;
            diffuseColor.rgb = clamp(c, 0.0, 1.0); }`);
      };
      m.needsUpdate = true;
    };
    const shadowed = (o: THREE.Object3D) => o.traverse((x) => { if ((x as THREE.Mesh).isMesh) (x as THREE.Mesh).castShadow = true; });

    load(src ?? `/pets/3d/${species}.glb`).then((model) => {
      if (!alive) return;
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) tintable(mat);
      });
      shadowed(model);
      body.add(model);
      setState("ready");
    }).catch(() => alive && setState("failed"));

    let wearing = "";
    const setWear = (list: string[]) => {
      const keyNow = list.slice().sort().join(",");
      if (keyNow === wearing) return;
      const added = list.some((s) => !wearing.split(",").includes(s));
      wearing = keyNow;
      outfit.clear();
      for (const sku of list) {
        const at = placeItem(species, sku);
        if (!at) continue;
        load(`/pets/3d/items/${sku}.glb`).then((item) => {
          if (!alive || !wearing.split(",").includes(sku)) return;
          item.scale.set(...at.scale);
          item.position.set(...at.pos);
          item.rotation.set(...at.rot);
          item.userData.sku = sku;
          shadowed(item);
          outfit.add(item);
        }).catch(() => undefined);
      }
      if (added) live.current.show = clock.getElapsedTime();
    };
    const hop = () => { live.current.hop = clock.getElapsedTime(); };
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
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const clock = new THREE.Clock();
    let raf = 0;
    const tick = () => {
      const t = clock.getElapsedTime();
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
      const d = L.dye && L.dye !== "dye-aurora" ? DYE[L.dye] : null;
      uHue.value = L.dye === "dye-aurora" ? (t * 0.6) % (Math.PI * 2) : d ? (d[0] * Math.PI) / 180 : 0;
      uSat.value = d ? d[1] : L.dye === "dye-aurora" ? 1.15 : 1;
      uBri.value = d ? d[2] : 1;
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
