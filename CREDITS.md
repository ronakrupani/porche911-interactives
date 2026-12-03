# Credits

## 3D model

"[FREE 1975 Porsche 911 (930) Turbo](https://sketchfab.com/3d-models/free-1975-porsche-911-930-turbo-8568d9d14a994b9cae59499f0dbed21e)"
by [Lionsharp Studios](https://sketchfab.com/lionsharp), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Changes made: this site uses a modified version of the model.

- Removed all badges, decals and branded details: bonnet crest, "turbo" script, the wordmark in the rear reflector
  band, dealer strips, country oval, studio sticker, the crest embossed on the wheel centre caps, maker's marks on the
  headlamp lenses and tyre sidewalls, the air-freshener prop and the ground shadow plane.
- Number plates blanked.
- Removed the second transparent body shell (the site applies its own clearcoat paint) and the rear wiper arm;
  simplified the engine-lid grille; blanked texture areas that no remaining part uses.
- Scene graph renamed and regrouped (wheel pivots, separate head/tail light materials), rescaled to metres
  and re-centred with the tyres on the ground plane.
- Headlamp lens transmission removed; textures resized to 1024 px and converted to WebP; geometry Draco-compressed.
- Paint colour and light emission are changed at runtime by the site.

The vehicle design is the property of its manufacturer. This is an independent, unofficial project and is not
affiliated with or endorsed by Porsche AG.

## Software

Mesh decoding uses the [Draco](https://github.com/google/draco) decoder (Apache-2.0), as distributed with
[three.js](https://github.com/mrdoob/three.js) (MIT).
