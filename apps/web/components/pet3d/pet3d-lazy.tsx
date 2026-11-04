"use client";
import { Suspense, forwardRef, lazy, type ComponentProps } from "react";
import type { Pet3D as Eager, Pet3DHandle } from "./pet3d";

/* The 3D viewer without three.js in the page's first load (4 Nov sweep: the pet page shipped about 700 KB
   of 3D code before anything on it answered, 3.5 to 7 s). The viewer arrives in its own chunk; until then
   its box is held empty so nothing moves. */
const Pet3DChunk = lazy(() => import("./pet3d").then((m) => ({ default: m.Pet3D })));

export type { Pet3DHandle };
export const Pet3D = forwardRef<Pet3DHandle, ComponentProps<typeof Eager>>(function Pet3DLazy(props, ref) {
  return (
    <Suspense fallback={<div className={props.className} aria-hidden="true" />}>
      <Pet3DChunk ref={ref} {...props} />
    </Suspense>
  );
});
