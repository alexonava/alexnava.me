# Assets

Every binary file the site ships or builds from: what it is, its size and limits, how it is made and how to replace it. Sizes are bytes, read from the files. Provenance and rights are in [Credits](CREDITS.md); how the scene loads and releases models is in [Architecture](ARCHITECTURE.md#scene-lifecycle).

## The wet plain

`images/materials/`: the film's ground. Six pictures and two gzipped files for each tier, made by this project in Blender and NumPy with no other maker's material (`Assets/Film standard 20261222/ground/source`, private). The pictures hold numbers, so they load with no colour space, unflipped and unmultiplied ([plain-ground.js](../src/scene/plain-ground.js) `readyPlainTexture`), once the film is on ([filmic-earth.js](../src/scene/filmic-earth.js) `FILM_GROUND_PRESETS.plain`); a picture of another size is refused and the procedural ground stays. The lift, the stones and the grass come with the lazy terrain chunk ([plain-shape.js](../src/scene/plain-shape.js)): without the lift the sand keeps the height it was built with, and without the other file it stands bare.

| File                              |   Bytes | Size      | Tier     | Holds                                          |
| --------------------------------- | ------: | --------- | -------- | ---------------------------------------------- |
| `plain-broad.webp`                | 170,378 | 1024      | high     | slope and height over the water, 256 units     |
| `plain-broad-balanced.webp`       |  29,696 | 512       | balanced | slope and height over the water, 256 units     |
| `plain-near.webp`                 |  93,380 | 1024      | high     | the same, the near 48 units                    |
| `plain-near-balanced.webp`        |  21,118 | 512       | balanced | the same, the near 48 units                    |
| `plain-tile.webp`                 | 133,376 | 1024      | high     | ripples, sand grain and slow tone, repeating   |
| `plain-tile-balanced.webp`        |  16,012 | 384       | balanced | ripples, sand grain and slow tone, repeating   |
| `plain-light-broad.webp`          | 228,028 | 1024      | high     | the shared sun, the open sky                   |
| `plain-light-broad-balanced.webp` |  93,744 | 512       | balanced | the shared sun, the open sky                   |
| `plain-light-near.webp`           | 246,138 | 1024      | high     | the same, close                                |
| `plain-light-near-balanced.webp`  |  98,696 | 512       | balanced | the same, close                                |
| `plain-lift.bin`                  |  24,798 | 256 × 256 | both     | how far the sand stands over the built terrain |

The picture formats, their squares and the shoreline they carry are described at the top of plain-ground.js; the files' layouts are read in plain-shape.js. All of them are one set: a new form needs its slopes, its light, its lift and its stones made again together.

## Slate maps

`images/materials/`, lossy WebP without alpha. The wet plain has taken the slate's place: no shot asks for these maps, so the build publishes none of them; the preset stays in the code and the files in the project. The seven required slate variants supply five maps on high and three on balanced. The selected required set loads once its preset is chosen ([filmic-earth.js](../src/scene/filmic-earth.js) `FILM_GROUND_PRESETS.slate`), and [stone-detail.js](../src/scene/stone-detail.js) rejects any required map whose pixel size differs from the expected one; the procedural ground then stays. The optional soil roughness tile below has independent loading and failure handling.

| File                            |   Bytes | Size | Tier     |
| ------------------------------- | ------: | ---- | -------- |
| `slate-color-1024.webp`         | 193,482 | 1024 | high     |
| `slate-normal-1024.webp`        | 361,594 | 1024 | high     |
| `slate-grit-1024.webp`          | 131,758 | 1024 | high     |
| `slate-relief-1024.webp`        |  94,770 | 1024 | high     |
| `slate-color-512.webp`          |  65,168 | 512  | balanced |
| `slate-normal-512.webp`         | 111,126 | 512  | balanced |
| `slate-detail-512.webp`         |  24,542 | 512  | both     |
| `slate-soil-roughness-512.webp` |   3,042 | 512  | high     |

The grit and relief maps are the close soil near the lens (mud-ground.js `SLATE_CLOSE`), which only the high tier draws: phones and laptops take the lite ground and never request them (filmic-earth.js `kindsFor`). They are greyscale albedo detail and height from CC0 PolyHaven "Dirt" ([Credits](CREDITS.md)), made by `Assets/Materials/dirt-close-v1/scripts/make-dirt-close.py`.

The independent optional `slate-soil-roughness-512.webp` is 3,042 bytes, on high only: the close soil alone samples it, and index.js passes the ground no `onSoilRoughnessChange`, so no page requests it. Its owner stages it until a cut or a still frame; failure preserves all five required ground maps. The shader subtracts its encoded mean, 0.9450162550982307, before adding its close-range variation to exposed soil, leaving water and coastal bedrock alone. `tools/bake-soil-roughness.py` verifies the original 16-bit Dirt source SHA-256, normalizes before filtering and produces the 512px WebP at quality 78/method 6. The tile adds about 1.33 MiB of decoded RGBA mip storage. Adaptive quality retains the same asset; disposal restores its binding before freeing the texture and bitmap.

## Coast detail

`images/materials/`, two independent optional rock maps shared by high and balanced. [coast-detail.js](../src/scene/coast-detail.js) requests them only after reveal while the coast is active, then stages each until a cut or a still frame. Each can fail without blocking the others or the reveal. Procedural shading remains available for each missing input.

The river adds no downloaded assets; the falls, the beach and the sea have [their own](#coast-water). The current terrain ceiling is 78,000 solid-bed triangles plus 8,000 water-surface triangles, separately enforced by the river-channel regressions. These water limits are separate from the coast's stone (26,000 triangles high, 12,000 balanced).

| File                    |  Bytes | Size | Tier |
| ----------------------- | -----: | ---- | ---- |
| `coast-albedo-512.webp` | 77,902 | 512  | both |
| `coast-detail-256.webp` | 48,186 | 256  | both |

The 512px lossy albedo tile is sRGB and is normalized in the shader by its measured linear RGB mean (`COAST_ALBEDO.mean`) before mixing with calibrated dark rock reflectance. It supplies the coast's stone with close grain and the exposed bedrock inland of it with colour, returning to the slate ground. Its independent streamed-body limit is 96 KiB. The 256px lossless detail tile packs OpenGL normal X/Y in red/green (green is not inverted) and roughness in blue; the shader reconstructs positive normal Z. It is `NoColorSpace` data, with a 48 KiB streamed-body limit. Both use repeating mipmaps, an 8 s deadline (a download that misses it or fails is tried again after 3, 10 and 30 s, with twice the time each time: `COAST_RETRY`) and the same 6.56-unit tile, corresponding to the source's 2 m. The diffuse, normal and roughness sources are CC0 Poly Haven “Seaside Rock” by Dimitrios Savva ([Credits](CREDITS.md#coast-rock-detail)). `tools/bake-coast-albedo.py` produces the colour tile from the exact 1k diffuse source with its MD5 checked and reports the encoded tile's linear mean; it requires Pillow only for authoring. The data tile's independent 5-bit normal channels and 4-bit roughness channel are packed by `Assets/Materials/coast-detail-v1/make-coast-detail.py` in the private archive.

## Coast stone

`images/materials/`, the coast's stone (five stacks, cliff and shelf): one mesh, capped at 26,000 triangles on high and 12,000 on balanced (`test/coast-rock.test.mjs`), 26,000 and 11,999 today, and its baked light under two suns.

| File                                 |   Bytes | Tier     |
| ------------------------------------ | ------: | -------- |
| `coast-rock-high.bin`                | 224,951 | high     |
| `coast-rock-high-coast.webp`         | 215,972 | high     |
| `coast-rock-high-coast-hue.webp`     |  36,502 | high     |
| `coast-rock-high-day.webp`           | 219,860 | high     |
| `coast-rock-high-day-hue.webp`       |  21,668 | high     |
| `coast-rock-balanced.bin`            | 111,965 | balanced |
| `coast-rock-balanced-coast.webp`     |  95,192 | balanced |
| `coast-rock-balanced-coast-hue.webp` |  14,248 | balanced |
| `coast-rock-balanced-day.webp`       |  94,666 | balanced |
| `coast-rock-balanced-day-hue.webp`   |   7,498 | balanced |

A phone held upright takes the high files here and in [Coast water](#coast-water) where its own detail fits ([Scene modes](SCENE-MODES.md#parameters)), and the balanced ones if they fail.

They are made in the private archive, `Assets/Film standard 20261222/rock/coast/source` (`work/r2-e.sh`, `r2-f.sh`, `r2-h.sh`, then `r2-fin.sh`), from our own sculpted forms; `rock/coast/slabs` (`slabs.py`, `apply.py`) then parts the shelf's flat into broken slabs under both suns and stores the pictures again, and `rock/coast/wall` (`remake.sh`) breaks the block at the right end of the falls' lip into the wall, lights it anew and thins nearly flat stone elsewhere (under half an inch of change) to stay within the caps; no scan or bought model is in them. The `.bin` is `CRK1`, three little-endian counts and six float32 bounds, then a raw-deflate body of byte planes (`unpackCoastRock()`). `tools/set-back-falls-stone.mjs` then moves the 78 points (47 on balanced) that stood in or before the falls' water back along the flow, 1.6 ft at most, and `tools/clear-falls-speck.mjs` gives one corner of a ledge on the balanced mesh its own lit stone in the light pictures instead of the dark texels beside it, which drew a black speck over the sand in The falls; run both on a new mesh before publishing it.

## Coast water

`images/materials/`, the falls, the beach and the coast's foam ([coast-water.js](../src/scene/coast-water.js)): own work, no scan or bought model in them. They load after reveal at low priority, each within its own limit (`COAST_WATER.maxBytes`), and land together on an unseen cut. The sea's wave map is raised in script ([sea-waves.js](../src/scene/sea-waves.js)) and downloads nothing.

| File                              |   Bytes | Tier     | Holds                                                                                                |
| --------------------------------- | ------: | -------- | ---------------------------------------------------------------------------------------------------- |
| `coast-water-flow.webp`           | 126,460 | high     | The falling water: six ages side by side, 5.12 s down; cover above, light below                      |
| `coast-water-flow-balanced.webp`  |  38,430 | balanced | The same at half the size                                                                            |
| `coast-water-foot.webp`           |  32,386 | both     | The splash: 32 moments, 8 by 4; cover above, light below                                             |
| `coast-water-burst.webp`          |  63,916 | high     | Waves thrown up by the stacks: three strikes; cover above, motion and light below                    |
| `coast-water-burst-balanced.webp` |  29,954 | balanced | The same at five eighths of the size                                                                 |
| `coast-water-river.webp`          |  70,796 | high     | The river before the falls and its banks, 32 by 12.5 ft: bed, sun, height, foam; four of its current |
| `coast-water-river-balanced.webp` |  40,040 | balanced | The same at five eighths of the size                                                                 |
| `coast-water-slabs.webp`          |  33,620 | high     | The plateau's broken slabs, 28 ft a repeating square: their colour in the light                      |
| `coast-water-slabs-balanced.webp` |  16,800 | balanced | The same at seven twelfths of the size                                                               |
| `coast-water-foam.webp`           |  28,540 | both     | The coast's foam, 3.2 ft a tile: the order it opens in, then its height                              |
| `coast-water-sand.webp`           |   6,542 | both     | The beach's dry colour, sRGB                                                                         |
| `coast-water-ground.webp`         |  22,738 | both     | The beach's relief                                                                                   |
| `coast-water-lay.webp`            |   5,762 | both     | How thick its stones lie                                                                             |
| `coast-water-grit.webp`           |  38,982 | both     | The stones, a tile: height, then which stone                                                         |
| `coast-water-beach.bin`           |   5,840 | both     | The beach's heights, 97 by 97, half a foot apart                                                     |

They are made in the private archive: the falls and the splash in `Assets/Film standard 20261222/film/falls-flow/source` from a simulated fall, the waves at the stacks in `film/water/elements/splash/site` (`pack-site.py`, then `gen.py`, which writes `SPLASH_SHEET` into [coast-splash.js](../src/scene/coast-splash.js)) from strikes simulated drop by drop, packed for the page by `water/splash-site/pack.py`, which draws each strike's late water out into falling veils, the river before the falls in `water/river-site` (`bed.py`, `light.py`, `flow.py`, `cover.py`, `pack.py`: a broken limestone bed between banks of the same slabs, the shots' sun on it, the current solved over it and the foam it makes; `slabs.py`: the plateau's square, broken by the same rule), the beach and the foam in `Assets/Film standard 20261222/film/beach/source`. Greyscale pictures are data (`NoColorSpace`); where two planes stand one above the other the page draws them into one map. A new set keeps the names and sizes, and `FORM` (falls-flow.js) and `BEACH` (coast-beach.js) restate its layout.

## The film's sea stacks

`images/film/`, own artwork ([film-rock.js](../src/scene/film-rock.js)), requested only where the film may load ([Scene modes](SCENE-MODES.md#parameters)). The five stacks are cut from one sculpt of several million triangles. `hero` is the pair in the middle of The broken coast and the block at its foot, `side` the other three and the small block before it. `tools/fill-stack-gap.mjs` stands 256 narrow slats, the last 512 triangles of `hero`, in the gap under the big stack's lowest slab, in shaded stone from its own map: The falls looked through it at sunlit foam. They face that lens alone, so The broken coast and Over the fault keep the sea they show there, and are too narrow for the waterline to step from one to the next (`test/film-rock.test.mjs`). Run it on a new mesh before publishing it.

| File                       |   Bytes | Size             |
| -------------------------- | ------: | ---------------- |
| `rock-hero.bin`            | 504,865 | 57,999 triangles |
| `rock-side.bin`            | 385,722 | 45,716 triangles |
| `rock-hero-coast.webp`     | 947,964 | 2048, grey       |
| `rock-hero-coast-hue.webp` | 123,712 | 1024             |
| `rock-hero-day.webp`       | 908,156 | 2048, grey       |
| `rock-hero-day-hue.webp`   |  66,538 | 1024             |
| `rock-side-coast.webp`     | 909,872 | 2048, grey       |
| `rock-side-coast-hue.webp` | 120,288 | 1024             |
| `rock-side-day.webp`       | 831,282 | 2048, grey       |
| `rock-side-day-hue.webp`   |  69,896 | 1024             |
| `rock-shore.webp`          |  55,868 | 1024×768         |

Together 4,921,330 bytes, fetched once the opening is over (`afterOpening()`, [film-switch.js](../src/scene/film-switch.js)) and on the high tier alone (`filmFits()`). Half-size copies of the pictures exist only in the private archive (`film/rock/out` and `film/rock/foot10/out`), since no visitor would fetch them.

A `.bin` holds one mesh: a 40-byte header (`CRK1`, points, faces, unpacked bytes, the box's two corners as floats), then one raw deflate stream of byte planes: triangle indices counted back from the highest used so far, then x, y, z, u and v as 16-bit differences.

A light map stores the light leaving the full sculpt toward the lens, path-traced in Blender, not a surface colour: the page lights this stone with nothing else. It is two pictures. The grey one holds how much light: a stored value s is linear light 0.15·s²/(1−s²) (`FILM_ROCK.knee`), kept in one channel. Apart they keep a crest one pixel wide in the sun its true colour, where one lossy colour picture halved the colour's detail and drew false red and green rims. `coast` is The broken coast's sun and `day` the 14° sun of The falls and Over the fault, there the bake of the sky alone and the bake of the sun alone, each with its own gain, added. A change to either shot's sun or camera, or to the sculpt, needs a new bake.

On the card each stone has three maps, made from its four pictures by [film-pack.js](../src/scene/film-pack.js): both greys as the two channels of one map, and each hue as green and blue over red, all block-compressed (`RED_GREEN_RGTC2_Format`, one byte a texel) with their smaller copies, or plain two-channel maps on a card without `EXT_texture_compression_rgtc`. On high that is 16 MiB for both stones with 3 MiB for the shore, where the pictures as they come would take 45.7. Once the stacks stand, the coast's own stone sheets are packed the same way, 24 MiB to 9, for the cliff still needs them.

`rock-shore.webp` is the distance from the stone's waterline with the sea half a foot under its mean (red), at it (green) and half a foot over (blue), for the torn foam and the dark water where the two meet (`FILM_SHORE`, `filmLapGlsl()` in [ocean.js](../src/scene/ocean.js)). It is lossless.

## The film's water

`images/film/`, own artwork ([film-water.js](../src/scene/film-water.js)), requested by the same rule as the stacks. One channel each and linear data unless named otherwise; two planes stand one above the other.

| File                      |   Bytes | Size      | Tier | Holds                                                                                       |
| ------------------------- | ------: | --------- | ---- | ------------------------------------------------------------------------------------------- |
| `water-level.webp`        | 135,496 | 1872×1536 | high | The bay's water level: 96 moments, a quarter of a second apart                              |
| `water-inshore.webp`      | 100,142 | 1872×1536 | high | How fast it runs in toward the cliff                                                        |
| `water-along.webp`        | 104,968 | 1872×1536 | high | How fast it runs along the cliff                                                            |
| `water-floor.webp`        |   5,144 | 312×384   | high | The bed, for depth and for where the water meets rock                                       |
| `water-froth.webp`        | 130,288 | 2048×768  | high | The rolling front's froth, tiling, at four ages: thickness, the sun on it, height           |
| `water-crest.webp`        |  32,266 | 512×768   | high | That froth close to, tiling: the sun on its torn lumps, and how much sky its hollows see    |
| `water-fronts.webp`       |  83,090 | 624×1664  | high | Where each breaking front rolls: how far behind its lip, how long ago it broke              |
| `water-foam.webp`         |  83,124 | 512×1024  | high | White water, tiling, two planes: which of it whitens first, and its height                  |
| `water-plain.webp`        | 164,920 | 512×2048  | high | Four tiles, one above another: sand, where water lies first, stones, which stone            |
| `water-beach.bin`         |  14,556 | deflated  | high | The beach's heights, a quarter of a unit apart, deflated (`readBeach()`)                    |
| `water-beach-sand.webp`   |  22,060 | 1024×1024 | high | The dry sand's colour (RGB, sRGB)                                                           |
| `water-beach-ground.webp` |  43,172 | 1024×1024 | high | Its relief, and where stones lie                                                            |
| `water-beach-lay.webp`    |   5,762 | 256×256   | high | How thick pebbles and shell grit lie                                                        |
| `water-beach-grit.webp`   |  86,282 | 512×1024  | high | Pebbles, tiling, two planes: height, and a number for each stone                            |
| `water-beach-grain.webp`  |  44,306 | 256×512   | high | Sand, tiling, two planes: grain and speckle                                                 |
| `water-bay-sand.webp`     |   2,510 | 156×192   | high | How far the beach's sand runs out over the bay's stone                                      |
| `water-beach-wash.webp`   |  97,738 | 1152×1536 | high | The run-up on the beach, 96 moments, two planes: depth, white water                         |
| `water-beach-dry.webp`    |  13,576 | 576×384   | high | Seconds since each place was last wet, 24 moments                                           |
| `water-falls.webp`        | 381,064 | 2304×2048 | high | The falls' water at six ages of its fall, two planes: cover and light, a 5.12-second loop   |
| `water-fault.webp`        | 248,162 | 2048×1600 | high | The river's bed in Over the fault, in colour: the lit stone over the sun on it              |
| `water-splash.webp`       |  32,386 | 1024×1024 | high | Water thrown up where they land, 32 moments, two planes: cover and light                    |
| `water-burst.webp`        | 239,992 | 1536×2470 | high | Three strikes on stone in pictures: how much light the water stops; its motion, sun and sky |
| `water-drain.webp`        |  59,882 | 1248×1248 | high | What runs off the stacks afterwards: how much, how wet, when it comes, for how long         |
| `water-river.webp`        | 129,784 | 1152×2048 | high | The river's last run: bed, its sun, height, standing waves, white water, time to the lip    |
| `water-river-foam.webp`   |  61,610 | 256×1024  | high | The river's white water, tiling, two planes: which of it whitens first, and its light       |

Together 2,322,280 bytes, fetched on the high tier alone after the reveal. The bay's five maps and the beach's run-up and drying come from one run of a shallow-water solver over the page's own bay, stacks and beach (`BAY`: 192 by 156 units, a 24-second loop fed by `SWELL`; `BEACH`: 48 units square, on the same clock): a change to the cliffs, the stacks, the beach or the swell needs a new run. The falls' pictures belong to the measured shape in [film-falls-form.js](../src/scene/film-falls-form.js), which one script writes with them. The wind's waves are not files: the card sums them each frame (`WIND`). The strikes on the rocks were simulated drop by drop, lit by the coast's own sun and drawn from its lens ([film-splash.js](../src/scene/film-splash.js); [film-splash-sheet.js](../src/scene/film-splash-sheet.js) says where each picture lies); the card adds the loose drops itself ([film-drops.js](../src/scene/film-drops.js)). The broken stone beside the falls is the film rock's own `rock-side.bin` set down again, small (`lipBlockSteps()` in [film-falls.js](../src/scene/film-falls.js)), so it needs `film=rock` too and downloads nothing. So are the chips in the slit beside it, copies of the small rock at the big stack's foot. The river's picture belongs to its course and lip as they stand ([film-river.js](../src/scene/film-river.js)). `water-fault.webp` is the bed of the page's own river picture (`coast-water-river.webp`, the same frame and the same heights) cut finer and lit anew for the shot that looks down on it ([film-fault.js](../src/scene/film-fault.js)); its scripts are in the private archive, `water/river-site/film-bed-20261226`. Maps of two planes become two-channel mipmapped maps on the card once, and `water-beach-ground.webp`, `-grain` and `-grit` keep their slopes and the lost slopes' spread beside the height (`BEACH.sloped`), `water-plain.webp` two 512px ones, a slope, a height and a rank each ([film-plain.js](../src/scene/film-plain.js) `plainTiles()`).

## The tall falls

`images/film/`, own artwork ([tall-falls-stage.js](../src/scene/tall-falls-stage.js)), fetched on every tier once the opening is over. A window loads one of the two pictures of the wall, `wide` or `up`, with its three maps, and the six files both share: 1,125,154 or 1,054,072 bytes of the 1,648,484.

| File                    |   Bytes | Size      | Tier | Holds                                                                                                                                                                         |
| ----------------------- | ------: | --------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `falls-wide-rock.webp`  | 430,974 | 2688×1227 | all  | The wall, the river's bed and the shore in the falls' sun, without their water, for every window wider than tall                                                              |
| `falls-wide-data.webp`  | 150,676 | 2688×1227 | all  | The same view, lossless: height over the sea (red), where the river lies (green), what stands before the fall (blue)                                                          |
| `falls-wide-water.webp` |  11,090 | 1344×613  | all  | The light white water would throw back anywhere in it, so foam lies in the wall's shade                                                                                       |
| `falls-wide-fall.webp`  |   1,672 | 672×306   | all  | The same for the falling water                                                                                                                                                |
| `falls-up-rock.webp`    | 341,252 | 1376×1808 | all  | The wall again, for upright windows: more of the river over the fall, less of the wall beside it                                                                              |
| `falls-up-data.webp`    | 168,128 | 1376×1808 | all  | As the wide one                                                                                                                                                               |
| `falls-up-water.webp`   |  11,606 | 688×904   | all  | As the wide one                                                                                                                                                               |
| `falls-up-fall.webp`    |   2,344 | 344×452   | all  | As the wide one                                                                                                                                                               |
| `falls-plumes.webp`     | 106,066 | 512×1024  | all  | Falling water by its place on the lip (across, 25.6 ft) and the moment it left it (down, 8 seconds), tiling: ropes (red), comets with their tails (green), wide plumes (blue) |
| `falls-spill.webp`      |  39,984 | 192×864   | all  | What slips over the lower left of the lip, on its picture plane (`SPILL`), lossless: where it runs (red), where it strikes a ledge (green), the stone it wets (blue)          |
| `falls-stream.webp`     |  16,358 | 560×560   | all  | The river from above, 0.15 ft a texel: its standing foam (red), the slope of its standing waves (green, blue)                                                                 |
| `falls-lace.webp`       |  54,162 | 512×512   | all  | Torn foam, tiling: which of it whitens first, fine grain, broad patches                                                                                                       |
| `falls-waves.webp`      |  43,370 | 512×512   | all  | Wind waves, tiling: slope along and across the wind, height                                                                                                                   |
| `falls-plan.webp`       |  10,434 | 830×400   | all  | The bay from above: where the surf breaks, how far the shore is, how deep the water                                                                                           |
| `falls-form.bin`        | 260,368 | packed    | all  | The river's skin (place, line of the stream, time from its far end, depth, white water, speed) and the lip's rows (place, depth, speed, amount)                               |

- **One still lens.** The shot never moves ([falls-lens.js](../src/scene/falls-lens.js)), so its stone can be a picture: the sculpted wall, path-traced in Blender without its water and with the water's shadow on it. Every window shows a crop of one picture plane. Moving the eye, the aim or the sun, or reaching past `FALLS_WIDE` or `FALLS_UPRIGHT`, needs the pictures made again.
- **Values.** A stored value s of `rock`, `water` and `fall` is linear light 0.35·s²/(1.004−s²). `data` red is height over the sea, −4 to 8 ft. All are read without a colour space.
- **The water is live.** `falls-plumes.webp` holds water by when it left the lip, not by where it is, so the page's own flight (`FALL`: 82 ft in about 2.5 s, the air's drag in it) stretches it as falling water stretches; the comets fall by a lighter drag and overtake, the plumes by a heavier one and lag. The stream beside it runs where drops let go over the wall's own shape run (`spill.py`), and its runs slide down through that map. The river's foam lies by the stream's own lines and travel time, traced through the solved flow, so it is drawn out where the water quickens.
- **Remaking them.** The private archive's `Assets/Film standard 20261222/film/tall-falls` holds the steps: `source/cc` (the stone, the shallow-water river, the lip), `source/py` (the scene, `plumes.py`, `spill.py`, `packrock.py`, `packwater.py`) and `tools/all3.sh`.

## The sky's plates

`images/materials/cloud-<key>.webp`, the sky's clouds ([clouds.js](../src/scene/clouds.js)): own artwork, volumetric clouds path traced offline, denoised and graded to the page's own sky. `watch` stands opposite the evening's sun: each of its two clouds has a raking light of its own (the great one's 14 degrees up at bearing 24, the far one's 16 up at 104), chosen for looks, so that every billow has a lit side and a shaded one: under the true sun alone their faces lay flat. `watch-phone` is that far cloud drawn again for upright phones, which see a sixth of the width, with the wide plate's clouds coarsely outside its window. Each `-later` is the same clouds a little further grown (their billows carried up and swollen, new ones between them), and each `-flow` the way from one to the other: two planes, red across and green down, 128 standing still, full scale `PLATE_WINDOWS` `flow`, found between the two pictures by optical flow. They are display-referred RGBA with premultiplied colour, laid over the sky's own gradient and sampled as `NoColorSpace`. Each runs once round the sky and from the horizon to the zenith, u the azimuth and v the altitude, but spends its pixels where its shot looks: `PLATE_WINDOWS` holds that window. The renderer is not in this repository.

| File                               | Pixels    |   Bytes | Tier           | Lit by           |
| ---------------------------------- | --------- | ------: | -------------- | ---------------- |
| `cloud-watch.webp`                 | 3072×1344 | 167,732 | high           | The watch        |
| `cloud-watch-later.webp`           | 3072×1344 | 167,656 | high           | The watch        |
| `cloud-moon.webp`                  | 4096×896  | 103,666 | high           | shared key       |
| `cloud-broken-coast.webp`          | 4096×1024 |  72,102 | high           | The broken coast |
| `cloud-watch-balanced.webp`        | 1536×672  |  67,570 | balanced       | The watch        |
| `cloud-watch-later-balanced.webp`  | 1536×672  |  68,796 | balanced       | The watch        |
| `cloud-moon-balanced.webp`         | 2048×448  |  45,384 | balanced       | shared key       |
| `cloud-broken-coast-balanced.webp` | 2048×512  |  28,720 | balanced       | The broken coast |
| `cloud-watch-flow.webp`            | 192×84    |   9,268 | both           | (a map)          |
| `cloud-watch-phone.webp`           | 912×1136  |  78,172 | upright phones | The watch        |
| `cloud-watch-phone-later.webp`     | 912×1136  |  77,764 | upright phones | The watch        |
| `cloud-watch-phone-flow.webp`      | 114×142   |   8,574 | upright phones | (a map)          |

A high visit loads 520,424 bytes of them, a balanced one 219,738 and an upright phone 238,614 (78,172 before the opening); the other of The watch's two sets comes only if the page is turned. The two sets are one artwork: balanced is a LANCZOS resize to half each way.

To swap a plate, replace its two files (The watch's also with its later state and its way, drawn and measured together, and the phone's three) under the same names (balanced is the high one resized to half each way), put its window, sun and fill in `PLATE_WINDOWS`, and update the table above and the sizes under [Budgets](#budgets). Nothing else names a plate's figures; the build fingerprints the new files and the tests check their alpha, limits, windows and suns.

The lazy [cloud-plate.js](../src/scene/cloud-plate.js) owner loads the plates and pins the
startup asset tier. The opening's plate (The watch's) settles before final shader
preparation, with an 8 s deadline, and an opening on a shot with a plate of its own waits for
that one too; failure settles to the sky's clear gradient. Only after reveal do the others
load, one at a time: first what the opening's plate grows into, then the rest in upcoming-tour order. A request's timeout never aborts another plate.
High uses a 640 KiB file and 4,194,304-pixel limit; balanced uses 224 KiB and 1,048,576
pixels. The high set stays within 640 KiB and balanced within 256 KiB. Both use mipmaps.
Quality changes reuse the pinned set without another download. Each ready plate and its
environment reflection publish only while hidden or on a tour cut. Disposal restores borrowed
uniforms, aborts owned requests, frees textures and closes bitmaps; late decodes are freed
without rebinding.

## The mountain ranges

`images/materials/`, one picture strip a tier, lossy WebP with alpha: the land round the horizon as the lens sees it, standing on a cylinder about the camera ([hill-silhouette.js](../src/scene/hill-silhouette.js) `RANGES`).

| File                   | Size     |  Bytes | Tier     | Limit   | Texture memory with mipmaps |
| ---------------------- | -------- | -----: | -------- | ------- | --------------------------- |
| `ranges.webp`          | 3072×256 | 99,420 | high     | 150 KiB | 4.19 MB                     |
| `ranges-balanced.webp` | 2048×160 | 58,310 | balanced | 75 KiB  | 1.75 MB                     |

Each strip covers azimuths 117° to 361.4° (measured from +x toward +z) and altitudes −0.35° to 6.65°. The rest of the ring is the open sea past the fault. Its colour is stored as shown, premultiplied by its cover, as the sky plates' is, so the page blends it over the sky and grades neither twice. `RANGES.tiers.high.density` and `balanced.density` record that packing, and `rangeColumns()` turns them back into places on the strip.

The strip is requested once, straight after the reveal, through the sky plates' own loader ([cloud-plate.js](../src/scene/cloud-plate.js) `loadCloudPlateTexture`) with the limits above and an 8 s deadline. It never holds the opening. It lands whole on a tour cut or in a still picture and fades in over 1.8 s anywhere else; until then, and if it fails, clean sky stands there. The haze in the picture was made against the evening's sky at the horizon; the shader turns it seven tenths of the way (`RANGES.tint`) to the sky the page draws at each pixel, on every tier, so the land never reads more orange than the air about it on a phone.

To swap a strip, replace its file under the same name. If its size, arc or packing changes, change `RANGES` with it, and rewrite `test/support/ranges-skyline.json` (each file's SHA-256, its columns and its skyline), which the framing tests project; `test/hill-silhouette.test.mjs` fails while the record and the files differ.

## The opening's paper

`images/paper/`, two greyscale lossy WebP tiles of 768×768 that repeat, from the CC0 ambientCG "Paper 006" scan ([Credits](CREDITS.md#the-openings-paper)). The stylesheet's doors lay the detail tile over their paper with an overlay blend; it is not preloaded, so it never delays the UI script on a slow line, and until it lands the paper is its plain colour. Being the largest thing the title card paints, that tile is the page's largest contentful paint, so a heavier tile shows first in CI's Lighthouse LCP. The doors' drawing ([paper-doors.js](../src/doors/paper-doors.js)) reads both on the live path: the height for the sheet's relief and thickness (stored at half its contrast, which the shader restores), the detail for its specks. A missing or failed tile leaves the stylesheet's doors.

| File                |  Bytes | Size | Use                                        |
| ------------------- | -----: | ---- | ------------------------------------------ |
| `paper-detail.webp` | 31,830 | 768  | Specks and fibres (stylesheet and drawing) |
| `paper-height.webp` | 44,910 | 768  | Relief and thickness (drawing)             |

## Fonts

`fonts/`. The build discovers every `fonts/*.woff2` ([build.mjs](../build.mjs) `fontAssetManifest`).

| File                                |  Bytes | Weights            | Role         |
| ----------------------------------- | -----: | ------------------ | ------------ |
| `cormorant-garamond-variable.woff2` | 10,712 | 700 (static)       | Display      |
| `instrument-sans-variable.woff2`    | 20,516 | 400–700 (variable) | Body and UI  |
| `OFL.txt`                           |  4,486 |                    | Font license |

Both hold Basic Latin (U+0020–007E), the no-break space and ‘ ’ “ ” – — …; Instrument Sans also the middle dot of the loading line. Each `@font-face` declares that set as its `unicode-range`, so a character outside it falls back to the stack's next font (Georgia for the name, the system sans for the rest); `test/markup-accessibility.test.mjs` fails when either page's text leaves its face's range. The name's file keeps its `-variable` name so the preloads and hashes stay put.

## Icons and share card

`public/`, copied to the site root under stable names.

| File                    |   Bytes | Pixels    | Notes                                                     |
| ----------------------- | ------: | --------- | --------------------------------------------------------- |
| `favicon.ico`           |     602 | 16 and 32 | Fallback on both pages, listed before the SVG; PNG images |
| `favicon.svg`           |   3,394 | vector    | Page icon on both pages                                   |
| `icon.svg`              |   3,394 | vector    | Manifest, `any`; the same file as `favicon.svg`           |
| `icon-maskable.svg`     |   3,423 | vector    | Manifest, `maskable`                                      |
| `apple-touch-icon.png`  |   1,101 | 180×180   | Opaque palette                                            |
| `icon-192.png`          |   1,969 | 192×192   | Palette with transparency (tRNS)                          |
| `icon-512.png`          |  12,833 | 512×512   | RGBA (305 colours, too many for a palette)                |
| `icon-maskable-512.png` |   2,928 | 512×512   | Opaque palette                                            |
| `og.png`                | 299,419 | 1200×630  | Share card; opaque, 224-colour palette                    |

The icons are the initials AN in the name's face, Cormorant Garamond 700, in the name's colour (`#f7f1ea`) on the night (`#090b16`) ([Style](STYLE.md#static-images)). `favicon.svg` and `icon.svg` draw, on a 512 viewBox, the night tile with its corners rounded at 112 and the initials as one outline path (even-odd fill), so they need no font. `icon-maskable.svg` is full bleed, its initials scaled to 0.815 of theirs to sit inside the maskable safe circle, and `apple-touch-icon.png` is `icon.svg`'s drawing full bleed (iOS rounds it). The PNGs and the ICO's images are Chrome's renderings of these drawings.

`tools/og-card-backdrop.webp` (109,984 bytes, 1600×670, opaque) is the share card's backdrop: The broken coast at its native mid-move composition. The fully loaded high-quality scene was captured at 1600×900, with its camera held at phase 0.5 and every page layer but the canvas hidden, then clipped between its widescreen bars. The WebP uses quality 88; the 224-colour card, one colour kept for the sun's core, uses 56% Floyd–Steinberg diffusion, the highest whole-percent setting under 300,000 bytes for this export. Capture and export receipts retain the source, build and pixel hashes. The backdrop is never published (`test/hosting.test.mjs`, `test/bundle-output.test.mjs`).

## Sources

Runtime assets are committed in their delivered form. Local authoring helpers also rebuild the coastal colour tile from cached sources, alongside the share-card renderer. They are not runtime dependencies and fetch no artwork; [Credits](CREDITS.md) records the private sources and preparation records.

| Assets                        | Made                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mountain ranges               | Real massifs (the Grandes Jorasses, the Dents du Midi and the Weisshorn) from public elevation data, set round the lens, weathered by a water-erosion pass and path-traced in Blender Cycles as the lens sees them, sun and sky apart, with the haze and the clouds' display curve laid on after; packed into one strip a tier in the private `Assets/Film standard 20261222/ranges` ([Credits](CREDITS.md#real-mountains-elevation-data)). |
| The wet plain                 | Modelled and baked by this project in Blender; no other maker's material                                                                                                                                                                                                                                                                                                                                                                    |
| Slate maps                    | Baked in Blender from a supplied model                                                                                                                                                                                                                                                                                                                                                                                                      |
| Coast detail                  | The normal/roughness tile is downsampled and packed from CC0 Poly Haven “Seaside Rock.” `tools/bake-coast-albedo.py` checks the diffuse source MD5, downsamples it to 512px and reports the colour tile's measured linear RGB mean. Original maps, metadata and the packed-data preparation are in `Assets/Materials/coast-detail-v1` ([Credits](CREDITS.md#coast-rock-detail)).                                                            |
| The opening's paper           | Greyscale tiles from the CC0 ambientCG "Paper 006" 1K scan: its colour's luminance against its own local mean (detail) and its displacement at half contrast (height), made by `Assets/Materials/paper-v1/make-paper.ps1` from the archived source set ([Credits](CREDITS.md#the-openings-paper)).                                                                                                                                          |
| Fonts                         | woff2 subsets of the two OFL fonts made with fontTools ([below](#change-a-font))                                                                                                                                                                                                                                                                                                                                                            |
| Icons                         | The initials traced into outlines by a Node script from Chrome's rendering of Cormorant Garamond 700 at 1000 px (marching squares, simplified to within 0.2 px), and the PNG and ICO images rendered by Chrome from the same drawings by another ([Credits](CREDITS.md)); no generator in the repository                                                                                                                                    |
| `public/og.png`               | Rendered from `tools/og-card.html` over the backdrop ([below](#refresh-the-share-card))                                                                                                                                                                                                                                                                                                                                                     |
| `tools/og-card-backdrop.webp` | A 1600×670 high-quality still of The broken coast at native move phase 0.5, cropped from the fully loaded live scene                                                                                                                                                                                                                                                                                                                        |

## Budgets

| Budget                                                                                                                                              | Limit                                              | Now                | Enforced by                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------- |
| The page's own scene, high: the wet plain's pictures and files, two optional coast maps, the coast's stone and water, the sky plates and the ranges | 2.75 MiB (2,883,584)                               | 2,796,565          | `bundle-output`: "the page's own scene fits 2.75 MiB on high…", with all optional maps    |
| The page's own scene, balanced                                                                                                                      | 1.25 MiB (1,310,720)                               | 1,277,783          | The same                                                                                  |
| The film's stacks and water, high: all their files and both scripts together, fetched after the opening and not counted in the page's own scene     | 8,000,000                                          | 7,246,443 of files | `bundle-output`: "the film's full detail, every file and script of it together…"          |
| The tall falls: all their files and their script; of these one window fetches one set                                                               | 1,700,000; one window's 1,200,000                  | 1,648,484 of files | `bundle-output`: "the tall falls, every file and their script together…"                  |
| The film's files, high, each part for itself                                                                                                        | stacks 6.5 MiB (6,815,744), water 2,330,000        |                    | `film-rock` and `film-water`                                                              |
| UI bundle and capability worker (`app.HASH.js` + `webgl-probe.HASH.js`)                                                                             | under 36 KiB                                       |                    | `bundle-output`: "UI and capability worker together stay under the existing LCP budget"   |
| Scene entry and the chunks it imports statically                                                                                                    | under 844 KiB, exactly two files                   |                    | `bundle-output`: "scene bundle stays under the deferred-payload budget"                   |
| `public/og.png`                                                                                                                                     | opaque, exactly 1200×630, at most 300 KB (300,000) | 299,419            | `hosting`: "the share image is an opaque 1200x630 PNG of at most 300 KB, as its tags say" |

The UI and the one-shot capability worker share a 36 KiB budget; the worker does not import Three.js. Lazy scene chunks are outside the script budget, and so is the doors' script (`doors.HASH.js`, about 16 kB), which loads only on the live path, beside the scene bundle, and with the height tile draws the doors as paper. The scene entry, within its 844 KiB budget, carries The watch's stored outline, which frames that shot and places its loading star ([opening-outline.js](../src/scene/opening-outline.js), about 10 kB of it). Script sizes change with every build; `npm run build:dist` prints them.

## Publication

The build publishes these sources only as `name.HASH.ext`, eight hex digits of the file's SHA-256, cached immutably for a year: the wet plain's files, the coast maps, its stone and water, the 12 sky plate files, the two range strips, the opening's two paper maps and the fonts ([build.mjs](../build.mjs) `isFingerprintedSource`), besides the scripts and stylesheet. Pages, the stylesheet, the scene and the doors' script name only the hashed copies (the paper's through `paperAssetManifest` and `__BABEL_PAPER_URLS__`). Optional coastal URLs remain in the lazy terrain chunk, outside the entry's slate manifest. `public/` files are copied under their stable names.

`test/bundle-output.test.mjs` fails when a file in `images/` is published under its plain name or is missing under its hashed name, and `test/hosting.test.mjs` expects exactly 62 such files in `images/` (the wet plain's 11 files, 7 slate maps and the soil roughness, which are not published at all, two coast maps, the 10 files of the coast's stone, 15 of its water, 12 sky plate files, 2 range strips and both paper maps); a new file there means updating that count. `images/` holds only `architecture/`, `materials/` and `paper/`, and the stylesheet requests no picture: its only URLs are the hashed fonts, the paper's hashed detail map and `data:` URIs (`test/bundle-output.test.mjs`). `.gitignore` ignores `*.png` except `og.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `icon-maskable-512.png`, so a new PNG must be added there as an exception before Git sees it.

## How to

### Replace the wet plain's files

### Replace the slate maps

Keep the seven required slate names and exact pixel sizes (1024 or 512; the detail map 512 on both tiers), seamless tiles, and the budgets of the page's own scene. stone-detail.js rejects any other size in that required set at runtime. The optional soil roughness tile follows its separate 512px loading and encoding contract above.

### Replace the coast detail map

Keep the 256×256 dimensions, lossless data encoding, RG OpenGL normal X/Y and B roughness layout, seamless repeat, 6.56-unit tile and 48 KiB response limit. Update its byte table, provenance and the page's own scene's totals. Its URL belongs only to the lazy coast owner; keep it out of the entry and the UI. Check failure, cancellation, cut-time application and cached reactivation with `test/coast-detail.test.mjs`.

### Replace the coast albedo

Keep the 512×512 sRGB tile, seamless repeat, 6.56-unit scale and 96 KiB response limit. `python tools/bake-coast-albedo.py --source PATH --output images/materials/coast-albedo-512.webp` requires the exact diffuse source documented in [Credits](CREDITS.md#coast-rock-detail) and local Pillow. Record the tool's measured encoded-image `linear_mean` in `COAST_ALBEDO.mean`, update the byte table and the page's own scene's totals, and keep the URL inside the lazy coastal chunk. Check colour/data independence, failed and stale images, cut-time binding, cached reactivation and shared shelf bindings with `test/coast-albedo.test.mjs`, `test/coast-bedrock.test.mjs` and `test/coast-material.test.mjs`.

### Replace an icon

Keep the names and sizes: `apple-touch-icon.png` 180×180 and `icon-maskable-512.png` 512×512 opaque (launchers crop them), `icon-192.png` and `icon-512.png` at their sizes, `favicon.ico` with 16 and 32 px images. `test/hosting.test.mjs` checks each, the manifest's icon list and the homepage's icon links; `test/markup-accessibility.test.mjs` holds the 404's icon links equal to the homepage's. Purge the changed URLs after the release.

### Change a font

The two fonts are the only ones the design allows ([Style](STYLE.md#palette-and-type)). The files are cut with fontTools from the two full variable woff2 fonts the site first shipped (kept in Git history under the same names), where `U` is `U+0020-007E,U+00A0,U+2013-2014,U+2018-2019,U+201C-201D,U+2026` and `F` is `kern,liga,calt,ccmp,locl,mark,mkmk,tnum,pnum`:

```sh
fonttools varLib.instancer cormorant-garamond-variable.woff2 wght=700 --update-name-table -o cg700.ttf
pyftsubset cg700.ttf --unicodes=$U --layout-features=$F --name-IDs='*' --flavor=woff2 --output-file=fonts/cormorant-garamond-variable.woff2
pyftsubset instrument-sans-variable.woff2 --unicodes=$U,U+00B7 --layout-features=$F --name-IDs='*' --flavor=woff2 --output-file=fonts/instrument-sans-variable.woff2
```

Copy that needs a character outside the set, or the name at another weight, means cutting the files again from those sources and widening the `unicode-range`s to match. To replace one, keep its file name or update every reference: the `@font-face` rule in [styles.css](../styles.css), the `<link rel="preload">`s in [index.html](../index.html) and [404.html](../404.html), the share card's own `@font-face` URLs in [tools/og-card.html](../tools/og-card.html), and `fonts/OFL.txt`'s copyright lines. `test/bundle-output.test.mjs` requires every `fonts/*.woff2` to be in the stylesheet and preloaded, each page's preloads to name exactly the stylesheet's fonts, and the two copyright lines; `test/markup-accessibility.test.mjs` holds the 404's preloads equal to the homepage's. `test/markup-accessibility.test.mjs` finds the two `@font-face` rules by file name (`cormorant-garamond-variable.woff2`, `instrument-sans-variable.woff2`) expects the weights 700 and 400–700, and checks every character either page shows against its face's `unicode-range`, so a renamed file changes that test too.

### Refresh the share card

1. Refresh `tools/og-card-backdrop.webp` only from an accepted live view: a fully loaded 1600×900 high-quality still with every page layer but the canvas hidden, cropped to the picture between the film's widescreen bars (1600×670). Today's is The broken coast at its native move midpoint (phase 0.5). Hold its actual authored camera pose and retain source/build, readiness and pixel-hash receipts. Edit `tools/og-card.html` when the card's text changes.
2. Render and quantize the card with the commands in `tools/og-card.html`'s header comment (headless Edge, then ImageMagick to a palette PNG).
3. Use the largest dither amount that keeps `public/og.png` under 300 KB (the header comment gives the steps). Then set the `?card=` of `index.html`'s `og:image` and `twitter:image` to the first eight hex digits of the new file's SHA-256, so link previews fetch it afresh, and run `node --test test/hosting.test.mjs`, which holds the file opaque, exactly 1200×630 and at most 300 KB, and both tags on its hash.
4. After the release, purge `/og.png` ([Operations](OPERATIONS.md#headers-and-caching)) and re-scrape it with LinkedIn Post Inspector.
