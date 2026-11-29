# RADIATION RACE — PBR Texture Library v1
8 material sets; 1024x1024 PNG maps (starter resolution, suitable for prototyping).

Folders:
01 Ark Hull Plates — blue-grey plated titanium.
02 Worn Metal — weathered steel with procedural scratches.
03 Technical Panels — dark mechanical panel material.
04 Glass Dome — tinted glass with subtle lattice, opacity and emissive maps.
05 Emissive Light Strips — orange light-strip pattern.
06 Biosphere Ground — mottled forest-floor material.
07 Tree Bark — warm bark with vertical grooves.
08 Tree Foliage — transparent leaf atlas and opacity map.

Maps: Albedo (sRGB); Normal (tangent-space OpenGL +Y); Roughness, Metallic, AO and Opacity (linear grayscale); Emissive (RGB).
Three.js: map=Albedo, normalMap=Normal, roughnessMap=Roughness, metalnessMap=Metallic, aoMap=AO, emissiveMap=Emissive. Foliage should use alphaTest/transparent and DoubleSide as needed. Glass needs MeshPhysicalMaterial with transmission/opacity tuned in-engine.
These are procedural starter textures, not scanned or hand-painted hero assets. Validate scale, tiling and normal-map orientation in the target scene. Upscale or replace selected hero materials with 2K/4K versions after visual review.
