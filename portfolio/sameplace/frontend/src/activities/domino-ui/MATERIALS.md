# Spain-2023 presentation assets

- `shuffle-hand.webp`: generated raster palm/wrist layer; alpha-composited. `shuffle-fingers.webp` is the overlapping finger layer; `shuffle-shadow.webp` is a separate derived shadow layer. These are original generated assets, not a photographic scan of a real hand.
- `slate-natural.jpg`: Poly Haven [Slab Tiles](https://polyhaven.com/a/slab_tiles), Dario Barresi / Dimitrios Savva, CC0. The 1K diffuse map is imported locally at installation, not at runtime.
- `leather-natural.jpg`: Poly Haven [Brown Leather](https://polyhaven.com/a/brown_leather), Rob Tuytel, CC0. The 1K diffuse map is imported locally at installation, not at runtime.

The material import checks the expected HTTPS download origin and the provider MD5 when supplied. Do not hotlink production assets. Both materials are darkened by the scene tint. The shuffle is a short local composited raster animation; it is not a skeletal hand simulation. Reduced-motion and animation-off settings disable it. Tile position identities are independent from the animation.
