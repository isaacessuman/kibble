/* Three art directions for the same world, the default being Golden Harbour (Isaac's pick, 10 Nov). One grade over
   everything, which is what makes code-built buildings and the pets' vinyl models read as one place. */

export type LookId = "toybox" | "golden" | "lantern";
export type Look = {
  id: LookId; name: string; blurb: string;
  zenith: number; horizon: number; sun: number; sunDir: [number, number, number]; sunI: number; hemiSky: number; hemiGround: number; hemiI: number; env: number;
  fog: number; fogD: number; deep: number; shallow: number; foam: number;
  grassA: number; grassB: number; sand: number; path: number; rock: number;
  exposure: number; glow: number; clouds: number; stars: number;
};

export const LOOKS: Record<LookId, Look> = {
  toybox: {
    id: "toybox", name: "Toybox Noon", blurb: "Bright, soft and glossy, like the pets' own vinyl.",
    zenith: 0x62b4f2, horizon: 0xdff1fb, sun: 0xfff3dd, sunDir: [0.5, 0.82, 0.35], sunI: 2.15, hemiSky: 0xd8ecff, hemiGround: 0xb9c98a, hemiI: 0.8, env: 0.26,
    fog: 0xd6ecf8, fogD: 0.0024, deep: 0x2a9bd0, shallow: 0x72e0d6, foam: 0xffffff,
    grassA: 0x86c95a, grassB: 0xa9da6a, sand: 0xeed7a0, path: 0xcdb48c, rock: 0x9c9a92,
    exposure: 1.0, glow: 0.25, clouds: 0.75, stars: 0,
  },
  golden: {
    id: "golden", name: "Golden Harbour", blurb: "Late-afternoon warmth, long shadows, painterly.",
    zenith: 0x6d8fc9, horizon: 0xffcf9c, sun: 0xffc98a, sunDir: [-0.72, 0.36, 0.5], sunI: 2.75, hemiSky: 0xffdcc0, hemiGround: 0x9a8a5e, hemiI: 0.62, env: 0.22,
    fog: 0xf5c9a0, fogD: 0.0034, deep: 0x2e6f96, shallow: 0x6fbfa8, foam: 0xfff0dc,
    grassA: 0x8fae4a, grassB: 0xc2b85a, sand: 0xe6bf85, path: 0xbb9770, rock: 0xa08a78,
    exposure: 1.02, glow: 0.7, clouds: 0.85, stars: 0,
  },
  lantern: {
    id: "lantern", name: "Lantern Night", blurb: "Moonlit blues with every window and lamp glowing.",
    zenith: 0x0e1638, horizon: 0x33406f, sun: 0xaec4ff, sunDir: [0.42, 0.62, -0.5], sunI: 1.25, hemiSky: 0x5a70b8, hemiGround: 0x2a3050, hemiI: 0.85, env: 0.16,
    fog: 0x26315c, fogD: 0.0042, deep: 0x10264e, shallow: 0x246a80, foam: 0xbfd8ff,
    grassA: 0x35644f, grassB: 0x467a58, sand: 0x7d7f8e, path: 0x8b8393, rock: 0x565a70,
    exposure: 1.12, glow: 1.6, clouds: 0.4, stars: 1,
  },
};
export const lookOf = (s: string | null | undefined): Look => LOOKS[(s ?? "") as LookId] ?? LOOKS.golden;
