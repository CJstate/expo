---
'expo-router': patch
---

Prevent `Redirect` from repeating a successful navigation or an external URL open that is in progress when the focused screen rerenders or React replays effects, while allowing failed redirects to retry on a later render.
