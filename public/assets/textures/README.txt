RADIATION RACE — COMPLETE PBR / EFFECTS LIBRARY
Version 1.0 — procedural starter asset pack.

Coverage based on the supplied asset-gap checklist:
THE ARK: hull plates, worn metal, technical panels, glass dome, emissive strips, biosphere floor.
TREE COLLECTION: bark; six species-specific leaf atlases (Monstera, Fern, Broadleaf, Maple, Wisteria, Lumina); opacity, normal and translucency maps; spring/summer/autumn/winter variants; moss and rock ground sets.
THE NOMADE: hull plating, ceramic composite, cockpit glass, engine nacelle metal.
ENVIRONMENTS: asteroid rock, industrial corridor walls and floor grating, hazard stripes, planet albedo/normal/height/cloud/night-light maps, space backdrop, water and foam.
EFFECTS/UI: engine flame, exhaust, sparks and shield sprite sheets; Ark and Nomade selection icons.

Map conventions:
- Albedo is sRGB.
- Normal is tangent-space RGB, OpenGL +Y convention.
- Roughness, Metallic, AO, Opacity, Height, Clouds, Foam and Translucency are linear data.
- Emissive is RGB and should be multiplied by material emissive intensity.
- Leaf Albedo PNGs contain alpha; Opacity.png is also supplied.
- SpriteSheet.png files are 4 columns x 2 rows (8 frames).

Three.js:
map=Albedo; normalMap=Normal; roughnessMap=Roughness; metalnessMap=Metallic; aoMap=AO; emissiveMap=Emissive.
Use MeshPhysicalMaterial for cockpit/dome glass with transmission, roughness and opacity adjusted in-scene.
Use alphaTest/transparent for leaves; DoubleSide where required.
Use DataTexture/CanvasTexture or UV frame offsets for sprite sheets.
For planet use Clouds and Night_Lights as separate overlay/emissive layers.

IMPORTANT LIMITATIONS:
These are procedural starter maps and effect sprites, not scanned photogrammetry or finished hand-painted hero assets. Resolution is 768x768 for material maps to keep the pack compact and quick to test. Use them to replace flat code colours and validate material assignments; upgrade hero surfaces to 2K/4K after visual review. Some maps (especially leaf normals/translucency and glass) are neutral/approximate and require tuning in the actual shader and lighting.
