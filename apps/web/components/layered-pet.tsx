/* A pet drawn from layers: its plain cut-out, then each outfit piece (lib/looks.ts layersFor), with a
   dye over the lot. It breathes like the live sprites do. */
export function LayeredPet({ layers, dye, aurora, alt, width = "100%", flip }: { layers: string[]; dye?: string | null; aurora?: boolean; alt: string; width?: string; flip?: boolean }) {
  return (
    <div className={`lp${aurora ? " pl-aurora" : ""}`} role="img" aria-label={alt} style={{ width, filter: !aurora && dye ? dye : undefined, transform: flip ? "scaleX(-1)" : undefined }}>
      {layers.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt="" draggable={false} style={i === 0 ? undefined : { position: "absolute", inset: 0 }} />
      ))}
    </div>
  );
}
