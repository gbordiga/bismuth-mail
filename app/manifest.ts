import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bismuth Mail",
    short_name: "Bismuth",
    description: "Write campaigns, keep lists, and send from this browser.",
    start_url: "/campaigns",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#241820",
    theme_color: "#241820",
    categories: ["productivity", "business", "utilities"],
    lang: "en",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-192-maskable.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  }
}
