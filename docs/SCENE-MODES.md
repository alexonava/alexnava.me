# Scene modes

URL parameters, shots, pauses and the status objects used for review and captures. They select what the live scene shows; none of them bypasses a release gate. Terms such as dwell, resolution step and film are defined in the [Glossary](GLOSSARY.md).

## Parameters

| Parameter    | Values                                          | Effect                                                                                    |
| ------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `view`       | `watch`, `coast`                                | Opening subject; `coast` opens on The watch and cuts there once its stone and water stand |
| `angle`      | `1` (watch), `1` to `3` (coast)                 | Shot within the view                                                                      |
| `tour`       | absent, `3`, `5`, `20`, `0`                     | Per-shot dwells, a fixed dwell in seconds, or none                                        |
| `quality`    | `auto` (default), `high`, `balanced`, `low`     | Startup tier; an explicit tier pins the governor                                          |
| `film`       | absent or `all`, part names with commas, `none` | Which parts of the full detail load where it fits: absent or `all`, every one.            |
| `sceneDebug` | `1` or `true`                                   | Publishes `BabelSite.sceneDebug`                                                          |
| `perf`       | `1` or `true`                                   | Shows the frame rate and resolution in a corner                                           |

- With neither `view` nor `angle`, an ordinary live visit opens The watch on every device: main.js `chooseOpening()` chooses it once, before the loading line begins, unless a script has chosen first. Any other explicit `view`, such as `view=tower`, opens the watch, and so does a bare `angle`. A `tour` value other than 3, 5 or 20 stays on the opening shot. At `tour=3` the dissolve takes 0.9 s. Any other `quality` value reads as `auto`.
- `quality=high|balanced` loads the live scene past the reduced-motion, reduced-data and software-renderer gates, never without WebGL or while forced colours are active, and pins the tier: the governor takes no adaptive step, not even the resolution step (pixel ratio only).
- `sceneDebug` loads the live scene past the reduced-motion and software-renderer gates only: with a reduced-data preference the startup tier is still low, which keeps the title card, except on the lean path (an integrated GPU on a mouse-and-keyboard machine), which is balanced before the data check (when the probe could not read the texture limits, main.js downloads the scene bundle first and `initHomeScene()` declines). It keeps the detected tier and the governor. Clearing reduced data alone does not recover a static startup selected under `sceneDebug`. Forced colours always block startup, including explicit quality or debug overrides; when they clear, main.js rechecks the remaining gates and starts once if eligible.
- `quality=low` keeps the title card, with or without `sceneDebug`.
- One piece loads at a time. No part, its script included, is asked for until the opening is over (the scene is revealed and the paper doors have left the page) and 1.5 s more, and nothing new is asked for while the tab is in the background; the rock and the water also wait for the page's own stone, then load at low priority, whatever shot is on. Where none loads, of the shaders only the final grain pass knows of it, by one uniform that stays 0 (`TEXT_NEAR`) ([film-switch.js](../src/scene/film-switch.js)).
- The rock stands the full-detail sea stacks in The broken coast and Over the fault ([film-rock.js](../src/scene/film-rock.js)). They take their place while no coast shot is on screen or on a cut; elsewhere, before that and after a failed load the page's own stacks stand. With them the sea mirrors each stack through its own ripples, which let the sky in and fray the image's sides, and lays torn foam along the waterline, climbing and draining with the swell and never gone from the near left stack's foot, and the low sun's glints ease off before the hero. The cliff and its shelf, one mesh with the page's stacks, stay the page's.
- The water gives the sea, its foam, the falls and, in the coast's shots, the river their film form, and the bay's head its beach ([film-water.js](../src/scene/film-water.js) and the modules it imports). Its programs link beside the page's frames, one part a frame, each against a target of the kind it is drawn to and with one picture to write: Chrome compiles a program that writes several again inside its first draw. The maps made once are drawn one a frame, and the meshes it fits to the ground and the film's stone are worked out in steps, a few milliseconds a frame (`paced()`), whole before any of it stands. It takes the place of the page's sea, beach and falls on the first unseen tour cut after that; before that, when the governor lowers the tier and after a failed load the page's own water stands. A load that fails is tried once more, and only for the files that did not come (`loadFilmWater()`). Where the film's stacks stand too, the water meets them by their own shore field and mirrors them, lends them its own level so they are wet where it is (`FILM_TIDE` in [ocean.js](../src/scene/ocean.js)), and broken stone of theirs stands beside the falls. While it stands, the page's sheet, splash and river water are not drawn, but the clifftop's broken slabs and the river's banks, children of the same mesh, stay: they are stone. Some points of the page's cliff about the falls lie further back or forward then (`setBackSteps()`); they return when it goes.
- A phone has a detail of its own (`phoneFits()` in [film-switch.js](../src/scene/film-switch.js)): touch first, its short side under 600 px, on the live path, never with data saver or over a line it reports as 3G or slower.
- **The trial.** A phone out of memory closes the page and loads it again without a word. So `phoneTrial` sets a mark in session storage (`babel-phone-detail`) before each piece goes to the card and before each is first drawn, and lifts it once 8 s have passed with no further piece. A page that finds the mark asks for none of the detail for the rest of the visit, and nor does one without session storage. Leaving or hiding the tab lifts the mark; coming back in the middle of a trial starts it again. A file that fails leaves the page's own in place.

## Shots

| URL                  | Shot             | Dwell | In the tour |
| -------------------- | ---------------- | ----- | ----------- |
| `view=watch`         | The watch        | 12 s  | 1st         |
| `view=coast&angle=1` | The broken coast | 16 s  | 2nd         |
| `view=coast&angle=2` | Over the fault   | 16 s  | 4th         |
| `view=coast&angle=3` | The falls        | 14 s  | 3rd         |

The tour is these four on every device (the owner's call of 2026-12-29: static shots of moving water and cloud). The camera stands as on a tripod: a shot's `move` is held at its middle (directed-shots.js `STAND`), the pose reduced motion shows, so a page that turns motion off sees the same frame. It goes round from whichever shot opened. The watch holds until the coast's stone and water stand, its clouds moving, and then cuts to The broken coast. The falls join last in the coast's list, once they are ready, so no other shot's place in it moves; the tour takes its order from the names (`TOUR_ORDER`). The coast shots' own `measure` and `fit` place their camera and aim in the estate frame, and the fit's `shadow` centres the film shadow on the visible land. The cameras of the other three, with their viewport variants, match the owner's preferred framing, and upright phones' own views theirs (`test/preferred-framing.test.mjs`).

### Viewport variants

The scene's size picks each shot's variant (directed-shots.js `resolveDirectedShot`), so set the window size before a capture. Each variant overrides some of the shot's framing; a shot without the chosen variant keeps its own.

| Scene size (CSS px)                                                                                                                                     | Variant                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Taller than wide, or a stacked layout (`isStackedLayout`: portrait or square up to 1024 wide, or landscape under 600 wide and over 500 tall)            | `portrait`                                |
| Taller than wide and over 1024 wide (a portrait monitor, the name below the subject), such as 1080×1920                                                 | `tall` over `portrait`                    |
| Squarish and stacked (`isSquareWindow`: no upright phone, and under 600 wide or under 1.3 times as tall as wide), such as 500×500 or 1000×1000          | The watch's `square`; else as below       |
| Landscape over 500 tall and up to 760 wide, not stacked, such as 740×600                                                                                | The watch's `squat`; else none            |
| Low (`isLowWindow`: landscape, over 760 wide, 501 to 1000 tall, and at least 1.7 times as wide as tall or under 1000 wide), such as 1366×768 or 900×600 | The watch's `low`; else none              |
| Stacked from 600 wide (`TABLET_WIDTH`: portrait tablets, and squares up to 1024 wide), such as 820×1180                                                 | `tablet` over `portrait`, else `portrait` |
| Landscape up to 500 tall and narrower than 1.55:1 (`SQUAT_LANDSCAPE`), such as 599×499 or 700×480                                                       | `squat`, else `portrait`                  |
| Landscape up to 500 tall, at least 1.55:1 and under 600 wide, such as 568×320                                                                           | `compact`, else `landscape`               |
| Landscape up to 500 tall, at least 1.55:1, from 600 wide, such as 844×390                                                                               | `landscape`                               |
| Landscape from 1000 wide and over 500 tall, bars over 2% (narrower than about 2.29:1), such as 1440×900 (letterboxed)                                   | None: no shot defines `letterbox`         |
| Anything else, such as 2560×1080 or a square over 1024                                                                                                  | None: the shot itself                     |

Every moving shot's `landscape` variant drops its move (`move: null`), The watch's aside. The watch's `landscape`, `compact`, `squat` and `square` are one view set down directly (directed-shots.js `WATCH_SIDEWAYS`, a `DIRECT_VIEW` with its own `page`): the name and Contact on open dark sky, the far cloud, lit through, filling the right. There the great cloud, whose lit side the words' shade would crush to a flat brown patch, stays above the frame. Its `low` keeps the shot's own view and only opens looking lower (tilt −3° to 2.5°), so the name starts clear of that cloud's lit foot. The `compact` variant is unrelated to the `compact` composition profile in `sceneDebug.composition`. The safe area the shot is fitted in follows the hero's layout too ([Contracts](CONTRACTS.md#hero-breakpoints)).

Upright phones (`isUprightPhone()`: under 600px wide and at least 7:5 tall) take every shot's `phone` variant, laid over its `portrait` one (the owner's ask of 2026-12-27, each shot framed for the phone):

| Shot             | On upright phones                                                                                                                                                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The watch        | Set down directly (`DIRECT_VIEW`), from 13.5°, over one great cloud (anchor 0.5, 0.74), through a 31-degree lens                                                                                                                                |
| The broken coast | Aimed at the sunlit stack from −115.6°, rise 12, a 60° lens, the sun whole beside it                                                                                                                                                            |
| The falls        | One still lens, high off the wall ([falls-lens.js](../src/scene/falls-lens.js)): the last of the river, the lip, the whole 82 ft and the landing, the wall running off to the left; upright windows see more of the river. Only the water moves |
| Over the fault   | Down on a stack and the beach from −127.4°, rise 31, a 54° lens; its `sun` is the shot's own without the path on the sea                                                                                                                        |

A phone's page shorter than 2.16 times its width (`SHORT_PAGE`), its browser's bars out, is wide for its height.

The page a phone's shot is framed for is the one the words are laid out in. On touch WebKit the canvas runs on beneath the browser's bottom bar (`100lvh`; [UI](UI.md)), so `phonePageArea()` ([cinematic.js](../src/scene/cinematic.js)) gives the fit the page's own height (`body`'s `100svh`), and the canvas shows more of the same view below it. A bar that folds away or comes back changes no framing.

`DIRECT_VIEW` ([directed-shots.js](../src/scene/directed-shots.js)) is for a view of the sky, which has no subject to fit: the camera stands `reach` from `aim` along `azimuth`, `rise` over the ground, and its lens opens or closes with the page's shape from 390×844, so every phone sees the same width of sky.

The falls' lens is worked out from the window alone (`crop`): every window shows a crop of one picture plane, never past its picture's edge. They stand by themselves: while they are on screen the camera sees only their layer (`FALLS_LAYER`), so nothing of the plain or the coast is drawn. The shot joins the tour when its files are in, linked and drawn once; without them the tour goes on without it. Over the fault keeps its own wide view down the bay, with aim [90, −8.75, 90], azimuth −125°, reach 45, rise 23.25 and a 58° lens.

The broken coast is turned 18° right (`pan` [18, 18]) to take in the river and its falls; its `portrait` variant keeps its aim and the coast's own exposure.

The watch's variants also key its stored outline, the lookout's, which frames it ([opening-outline.js](../src/scene/opening-outline.js), [Architecture](ARCHITECTURE.md#title-card-and-loading-line)). The phone's form needs none (`DIRECT_VIEW`).

## Tour and pauses

Independent of the loading line, 15 s without progress fails the opening, and one 30 s visible-time budget covers entry/shared downloads, setup and preparation together. Hidden tabs and static-preference pauses spend no time; an eligible preference recovery keeps the time already spent. A timed-out download cannot initialize the scene later. Failure returns to the title card and cleans pending scene resources. A preselected visitor pause keeps that complete prepared first frame.

- Before reveal, the independent preparation gate holds the clouds at their cut and resets the tour for its complete visible dwell.
- A hidden tab or an off-screen canvas renders nothing. Reduced motion holds camera motion whenever the live scene runs with it: forced by `quality=high|balanced` or `sceneDebug`, or turned on after the scene loaded. The hidden opening then asks for each of its frames itself until it shows (index.js), since the scheduler draws a still scene only when it is asked to.
- `BabelSite.scene.setVisitorPaused(true)` holds the tour on its current shot, ends a dissolve in progress on its incoming shot, stops the clouds and the water, and then stops rendering. `setVisitorPaused(false)` continues the same shot without a time jump. `BabelSite.scene.isVisitorPaused()` reads the state.
- A script may set `BabelSite.scene.visitorPausedPreference = true` before the scene loads; the pause applies at the reveal and keeps the first revealed frame.
- While paused, a resize, context restore or content change (model, map, shader, font) draws one still frame. Scroll never does.

## sceneDebug

With `sceneDebug=1`, `window.BabelSite.sceneDebug` is a plain, read-only status object. It adds no controls and loads no extra code.

`?stats` is for a screenshot from a real phone: a panel at the right, clear of the words ([stats-readout.js](../src/scene/stats-readout.js), loaded for it alone). Its first block has the frame rate, the page and canvas sizes, the pixel ratio and its step, the tier and the governor's step, and the detail loaded or why not. Under it the last eleven visits, a line each: the view, the ratio it was drawn at, its frames, how many came more than 20 ms after the one before, the typical time between two and the time all but a twentieth kept to, and when the card was done with them (`card`, ms from their start; `17+` later than 16, `-` not asked). Then the last changes of the ratio with their reasons, a line for each visit with twelve late frames or more (what they took together and what the card was asked for in them), and the four longest holds over 25 ms, each with its view, its second since the page began, how much was the scene's own script (`frame`) and other work on the page's thread (`page`), and what the card was asked for meanwhile. It publishes `sceneDebug` too, and sends nothing.

Its `opening` snapshot reports the preparation gate's `{ status, completed, total, stage, reason }`; the required close-opening work and independent visible-time deadlines are described above. The final `shaders.opening` warm-up must be ready with parallel linking; a renderer without that extension prepares the same final materials through a real hidden draw before reveal.

| Field                              | Meaning                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tier`, `initialTier`, `assetTier` | Current profile tier, startup tier, and the tier maps were loaded for                                                                                                                                                                                                                              |
| `requestedTier`, `overrideTier`    | From `quality`: the value read (`auto` when absent) and the fixed tier, or `null`                                                                                                                                                                                                                  |
| `governorTier`, `reason`           | Governor tier (its `low` is the resolution step) and why the profile last applied: `initial`, `resize`, `adaptive` or `opening`                                                                                                                                                                    |
| `pixelRatio`, `caps`               | Pixel ratio; the texture limits the startup tier was chosen from                                                                                                                                                                                                                                   |
| `composition`, `compositionReason` | Composition profile (`desktop`, `compact`, `tabletPortrait`, `portraitPhone`, `landscapePhone`); `resize`                                                                                                                                                                                          |
| `ground`                           | The film ground's pictures: `{ status, tier, material }`, `material` naming their source                                                                                                                                                                                                           |
| `groundTreatment`                  | `slate` while the film is on, else `baseline`                                                                                                                                                                                                                                                      |
| `mountains`                        | A plain string: `loading`, `ready` or `fallback`                                                                                                                                                                                                                                                   |
| `sea`                              | `ready` once the sea, the cliffs and the falls have landed with the film terrain ([ocean.js](../src/scene/ocean.js)); absent before landing and while film is inactive                                                                                                                             |
| `filmRock`                         | With `film=rock`, the stacks' load: `waiting`, `loading`, `ready` (until they can change over unseen), `landed` or `failed`; `null` or absent without the parameter or where the film does not fit                                                                                                 |
| `filmWater`                        | With `film=water`, the water's load: `waiting`, `loading`, `ready` (until a tour cut), `landed` or `failed`; absent without the parameter                                                                                                                                                          |
| `shaders`                          | Warm-up per label (`scene`, `ground`, `watch`, `lightning` in its season, `opening`): `ready` or `unwarmed`                                                                                                                                                                                        |
| `cinematic`                        | `shot`, `selected`, `angle` (1-based), `current`, `film` and `tour`                                                                                                                                                                                                                                |
| `programs`, `renderFps`            | Linked program count; frames drawn per second                                                                                                                                                                                                                                                      |
| `environment`                      | The environment capture of the film sky: `status` (`none`, `ready` or `failed`) and `ms`, its time                                                                                                                                                                                                 |
| `openingSteps`                     | Each measure of the opening's frames: its frame `gaps` (ms) and the `step` it took (`tier@dprCap`), or `null` when the opening settled                                                                                                                                                             |
| `lightning`                        | In season only, once its chunk lands: the lightning's own clock (`time`, s), the flash's `level` and the lit `event` (`k`, `start`, `bolt` whether a bolt draws, `wanted` whether the event asked for one, `height` the share of its full height it kept, view `azimuth` and `altitude`) or `null` |
| `failure`                          | `{ stage, message }` when the scene stopped for the title card; `stage` is `opening`, `terrain` or `shaders`                                                                                                                                                                                       |

Status values:

| Field       | `status`                                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `ground`    | `procedural` (tier `low`) until the film starts, then `loading`, then `ready` or `fallback`; a fallback keeps the procedural ground |
| `mountains` | `loading`, then `ready` or `fallback`                                                                                               |

## sceneLoader.state

On the live path, with or without `sceneDebug`, `window.BabelSite.sceneLoader.state` describes the loading line and its star.

| Field         | Meaning                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`      | `idle`, `loading`, `revealed`, `static` or `stalled`                                                                                                                                |
| `progress`    | 0 to 1; at most 0.96 before the reveal                                                                                                                                              |
| `tier`        | Startup tier                                                                                                                                                                        |
| `stages`      | `bundle` and `init`, each `true` once reached                                                                                                                                       |
| `preparation` | `null` before the scene gate reports, otherwise `{ status, completed, total, stage, reason }`; ready preparation still waits for reveal, while fallback or failure retires the line |
| `built`       | `assembly` and `shaders` of the watch                                                                                                                                               |
| `star`        | The last valid star report, or `null`: The watch's sky has no star, so nothing reports one                                                                                          |

## Capture recipe

Size the window first: the scene's size picks the shot's [variant](#viewport-variants) and safe area. Open `?quality=high|balanced&view=…&angle=…&tour=0&sceneDebug=1` (the explicit tier keeps the governor from stepping mid-capture) and wait until all of these hold:

- `#home-scene` has the `is-ready` class;
- `sceneDebug.cinematic.shot` names the shot;
- `sceneDebug.ground.status` is not `loading`;
- `sceneDebug.coastReady` is `true`, for a coast shot.

Then advance a fixed number of frames before capturing. The drips keep their own clock, the `performance.now()` time between drawn ground frames ([terrain-build.js](../src/scene/terrain-build.js) `dripClock`). A deterministic capture therefore drives both the frame clock and `performance.now()` itself.

Automatic per-frame quality may reach DPR 1 or 0.85 (on the lean path 0.85, 0.7 or 0.6)
with balanced materials; downloaded assets stay pinned to the initial tier. Explicit
`quality` overrides stay fixed. Hidden presentation renders can request relief before
reveal; each accepted change resets final preparation and its fresh draw window.
The tour and first-shot move start only when the paper actually begins parting.
A pending quality step also waits while a visible shot is paused: stopping the
camera never turns it into a concealed publication opportunity. Resuming keeps
that shot intact until the next prepared cut. Without a tour (`tour=0`) no cut
comes, so a step lands at once.
