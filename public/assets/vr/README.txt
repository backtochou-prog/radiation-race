RADIATION RACE — NOMADE QUEST 2 COCKPIT KIT
Prototype GLB interior + texture references.

Files:
- Nomade_Quest2_Cockpit.glb: modular cockpit interior blockout, ready for Three.js GLTFLoader import.
- textures/: procedural starter texture maps for titanium, carbon, panoramic glass, flight displays and cyan emissive strips.

Coordinate convention:
- +Y is forward, +Z is up.
- Pilot seat is near origin; cockpit interior is sized in approximate metres.
- This is a functional visual blockout, not a finished production cockpit or a complete Nomade exterior ship.

Meta Quest 2 / WebXR implementation notes:
- Use Three.js WebXRManager with renderer.xr.enabled = true and VRButton or an immersive-vr session flow.
- Use XR controller grip spaces and controller input sources. Bind grip/trigger/squeeze/button inputs to virtual cockpit controls.
- Use ray or direct-interaction hit testing for tactile dashboard buttons. Provide clear hover/pressed feedback and audio/visual confirmation.
- Use controller haptics via the WebXR gamepad hapticActuators API when available; feature-detect and gracefully fall back. Haptic intensity/duration should be short and configurable.
- Physical controller tracking is not the same as hand tracking. The requested finger-button grab maps to the controller grip/squeeze input; don't claim individual finger tracking from standard Quest 2 controllers.
- For immersive cockpit: large panoramic front and side windows; layered screens around pilot; HUD; reachable throttle and twin flight grips.
- Optimize for Quest 2 standalone: mobile-friendly materials, limited draw calls, baked/static lighting where possible, compressed textures (KTX2/Basis), no expensive post-processing, target stable 72/90Hz as supported by runtime/device.
- Add comfort options: snap/smooth turning, vignette, horizon stabilization, seated mode, recenter button, adjustable acceleration and motion intensity.
- Keep gameplay controls accessible from both controllers; never require precise tiny button presses.

Textures are starter procedural maps. Tune alpha/transmission and emissive intensity in the target renderer; glass may need a custom MeshPhysicalMaterial in Three.js after GLB import.
