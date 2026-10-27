import type { MetadataRoute } from "next";

/* Kibble as an app on a phone's home screen (Isaac, 27 Oct): no store, it opens full screen from its
   own icon. Android offers to install it (components/install-prompt.tsx); iPhone adds it from Share. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kibble",
    short_name: "Kibble",
    description: "A digital pet that is alive because it pays its own bills. Built on NEAR.",
    start_url: "/?source=app",
    scope: "/",
    display: "standalone",
    background_color: "#fbf7ef",
    theme_color: "#fbf7ef",
    orientation: "portrait",
    categories: ["games", "entertainment"],
    icons: [
      { src: "/app/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
