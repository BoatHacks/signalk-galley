# App icon

`public/icon.png` (512 x 512) is rendered from `docs/icon.svg`, a hand-drawn
stand-in in the house style of the `signalk-visuals` skill: navy `#002058`,
gold `#FDBB15`, white hat, brown spoon. To replace it with a generated icon,
use the prompt below, scale the result to 512 x 512 and save it as
`public/icon.png`.

```
New app icon, flat vector style, for a SignalK plugin called "signalk-galley", which plans
meals and provisioning for a boat trip and tracks what the galley uses from the stores.

Subject: a golden squirrel in a white chef's hat, stirring a gold cooking pot with a brown
wooden spoon.

Style: 4 colors only: navy blue background (#002058), gold (#FDBB15), white for the hat,
brown for the spoon. Flat colors, no shading, no gradients, no shadows, thick simple shapes.
No text, no letters, no numbers.

Composition: square canvas, background fills the whole square, no rounded corners, no border.
The squirrel is centered and fills about 70 percent of the frame. It must stay readable when
scaled down to 72 x 72 pixels, so leave out small details. Make sure it looks like a squirrel
(bushy tail, ear tufts).

Output: 1024 x 1024 PNG.
```

To render the SVG again: open `docs/icon.svg` in Chromium at a 512 x 512
viewport and take a screenshot, or use any SVG rasteriser.
