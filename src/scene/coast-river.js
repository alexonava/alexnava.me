import { BufferAttribute, BufferGeometry } from "three";
import { SEA_WAVES, waveMotion } from "./sea-waves.js";
import { drain } from "./steps.js";

// The river's last run in the coast's own shots, cut into the plateau's broken limestone. Its water is
// one skin laid on the ground's own triangles and on the falls' run to the lip (ocean.js
// createFalls()): clear water over a bed of slabs, the waves that stand over its ledges and what the
// current carries. Its banks (coastBankGeometry()) stand up out of the same picture: slabs of the
// plateau stepping down to the water, low wet ledges and fallen blocks. The plateau's own slabs
// (coastShelfGeometry()) lie over the ground from there to the soil. Bed, banks and plateau were cut
// from one sheet of stone and lit offline, and the current solved over them (docs/ASSETS.md). About
// the tree the wet plain (plain-ground.js) and the ground's own river stay.
export const COAST_RIVER = Object.freeze({
  // The picture's frame, feet: the course's length s at its start, how much river it holds and
  // how far across. Past `turn` it runs back on itself, out of every shot's sight soon after.
  start: -119.2,
  size: Object.freeze([32, 12.5]),
  lip: 3.4,
  turn: 31.4,
  // The water's skin: how far up the course it lies, and how far to either side.
  reach: 58,
  wide: 7.5,
  // Height in the picture (feet over the water): value * scale + from.
  height: Object.freeze([2.2, -1.45]),
  // The steepest standing wave the picture holds.
  steep: 1.1,
  // Water ripples: [feet a tile, slope].
  ripples: Object.freeze([
    Object.freeze([13.7, 0.075]),
    Object.freeze([5.3, 0.1]),
    Object.freeze([2.7, 0.085]),
  ]),
  // The share of the solved current's own lead and lag that what it carries shows.
  drift: 0.22,
  // Light lost by feet of water, and what the water itself gives back.
  absorb: Object.freeze([0.52, 0.52, 0.72]),
  body: Object.freeze([0.034, 0.03, 0.025]),
  // The stone: the picture's grey (its square, over 1.9) in the shelf's own colour.
  stone: Object.freeze([0.43, 0.322, 0.238]),
  // Over the fault looks down on the lip: there blocks of the ledge stand in it and part the water, which dips
  // between them. Each block: feet up the course and across it, its half sizes, its height over the water, its turn.
  blocks: Object.freeze([
    Object.freeze([3.95, -2.05, 0.4, 0.6, 0.34, 0.5]),
    Object.freeze([4.75, -0.95, 0.24, 0.3, 0.22, 2.1]),
    Object.freeze([5.95, 0.35, 0.8, 1.1, 0.6, -0.6]),
    Object.freeze([6.75, 1.75, 0.27, 0.36, 0.24, 4]),
    Object.freeze([7.7, 2.8, 0.62, 0.9, 0.44, 1.1]),
  ]),
  // Broken stone, no pebble: the five sides each is cut to (which way, how far out in its sizes), and a corner of its
  // top that has split off (which way, from where, the share of its height that is left).
  cut: Object.freeze([
    Object.freeze([0.2, 0.95]),
    Object.freeze([1.25, 0.72]),
    Object.freeze([2.7, 1]),
    Object.freeze([3.75, 0.74]),
    Object.freeze([5.1, 0.86]),
  ]),
  split: Object.freeze([2, 0.12, 0.52]),
  // The lip runs slantwise: feet up the course in its middle, and how that grows across it.
  slant: Object.freeze([5.05, 0.7]),
  // How far the water dips between them, feet, and over how much of the course: no more than the falls' run has, for the
  // ground's own water beside it lies still and would stand through the skin.
  spill: Object.freeze([0.55, 0.9]),
  // The share of it where the falls are seen from before, level with their lip.
  faced: 0.35,
  // How dark the river turns behind the text.
  text: 0.9,
});

// The plateau's stone: a square of it that repeats, `side` feet, laid along the fault (`along`: x, z), its light
// under the sun of The falls and Over the fault stored as a square root (`full`: the most it holds). tone: its
// colour, that of the shelf's own baked stone beside it (coast-rock.js). open: what a place in the open
// shade has, and what the sun adds up to its height on the level, and past it. low: the low sun's shot, which has another light: its colour, and its power. soil: feet in from the fault over which it goes under the
// plain's soil, and how far that line wanders. bank: [feet across the river the banks reach, over how many they
// pass into the plateau, how far up the course]. cells: a bank's cells, feet across it where it
// steps down to the water, elsewhere, and along it (high, balanced). steps: how far from the middle that is.
export const COAST_SHELF = Object.freeze({
  side: 28,
  along: Object.freeze([0.8601, -0.5101]),
  full: 1.6,
  tone: Object.freeze([1.72, 1.02, 0.72]),
  open: Object.freeze([0.2, 1.4, 0.35, 0.24]),
  low: Object.freeze([1.26, 0.8, 0.59, 1.1]),
  soil: Object.freeze([34, 44, 13]),
  land: Object.freeze([0, 175, 30, 150]),
  bank: Object.freeze([6.1, 0.9, 31]),
  steps: Object.freeze([1.9, 4.7]),
  cells: Object.freeze({
    high: Object.freeze([0.13, 0.32, 0.18]),
    balanced: Object.freeze([0.26, 0.6, 0.34]),
  }),
  // Seen edge on, where the falls are seen from before: how many sizes smaller it is read, and over which feet off.
  faced: Object.freeze([3, 25, 60]),
});

// The evening's light on that stone. sky, sun: the colour of what the open sky gives it and of what the low
// sun adds, which is what the stone holds over `open`: so shade is violet and light is gold; `plain`: the shade's
// colour where no cloud stands (The falls), and the share of violet it still takes. shade: the
// share of the sun's part a cloud leaves; more: what a break in it adds, as the eye that is used to the shade sees it. pools: where the sun comes through over the fault, feet along it and out
// (ocean.js coastDistance()'s own axes) and half their size; all else lies under the cloud, the land behind
// the name with it. torn: how far, over how many feet, their edges wander.
export const LAND_EVENING = Object.freeze({
  open: 0.2,
  sky: Object.freeze([1.27, 1.1, 1.3]),
  sun: Object.freeze([2.12, 1.15, 0.5]),
  plain: 0.15,
  shade: 0.17,
  more: 0.95,
  pools: Object.freeze([
    Object.freeze([-92, 121, 34, 12]),
    Object.freeze([-43, 98, 14, 10]),
    Object.freeze([-28, 107, 9, 5]),
    Object.freeze([-33, 95, 5.5, 4.5]),
    Object.freeze([-7, 118, 17, 13]),
    Object.freeze([-17, 99, 8, 6]),
  ]),
  // What comes through besides in an upright frame (film-light.js UPRIGHT_SUN_UNIFORM): on the ground at its foot.
  upright: Object.freeze([Object.freeze([-37, 95, 13, 11]), Object.freeze([-21, 113, 6, 7])]),
  torn: Object.freeze([0.85, 13, 4.1]),
  // How far the shade is warmed by the sunlit stone, sand and water about it: the stacks', and what an upright
  // frame adds to theirs and to the land's. glow: the share of light an upright frame's eye, used to its shade, adds.
  warm: Object.freeze([0.4, 0.45, 0.85]),
  glow: 0.3,
});

// How much of the ground's index a step reads: a few ms on a slow processor.
const STRETCH = 3 * 1024;

const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6))),
  vec = (v) => `vec${v.length}(${v.map(f).join(",")})`;

// The skin's points: the ground's own triangles within reach (`terrain`, whose plane is x, -z)
// and the falls' run (`run`, in the world's axes). aRiver: feet up the course from the picture's
// start, feet across it, whether this is the water's own surface, and how far the point has gone
// over the lip (0 to 1). aWay: the way up the course (x, z). A stretch of the ground a step.
export function* coastRiverSteps(terrain, run, riverAt, box, shape = COAST_RIVER) {
  const position = [],
    normal = [],
    river = [],
    way = [],
    index = [];
  const point = (x, y, z, n, surface, over) => {
    const at = riverAt(x, z);
    position.push(x, y, z);
    normal.push(...n);
    river.push(at.s - shape.start, at.d * at.side, surface, over);
    way.push(at.dx, at.dz);
    return position.length / 3 - 1;
  };
  if (terrain) {
    const p = terrain.attributes.position.array,
      n = terrain.attributes.normal.array,
      cap = terrain.attributes.slateRiverSurface?.array,
      ids = terrain.index.array,
      seen = new Map(),
      take = (v) => {
        if (!seen.has(v))
          seen.set(
            v,
            point(
              p[v * 3],
              p[v * 3 + 2],
              -p[v * 3 + 1],
              [n[v * 3], n[v * 3 + 2], -n[v * 3 + 1]],
              cap?.[v * 2] ?? 0,
              0,
            ),
          );
        return seen.get(v);
      },
      out = (v) =>
        p[v * 3] < box[0] || p[v * 3] > box[1] || -p[v * 3 + 1] < box[2] || -p[v * 3 + 1] > box[3];
    for (let i = 0; i < ids.length; i += 3) {
      if (i % STRETCH === 0) yield;
      const tri = [ids[i], ids[i + 1], ids[i + 2]];
      if (tri.some(out)) continue;
      const own = tri.map(take);
      if (own.some((k) => Math.abs(river[k * 4 + 1]) < shape.wide && river[k * 4] < shape.reach))
        index.push(...own);
    }
  }
  if (run) {
    const p = run.attributes.position.array,
      n = run.attributes.normal.array,
      course = run.attributes.aCourse.array,
      first = position.length / 3;
    for (let v = 0; v < p.length / 3; v++)
      point(...p.slice(v * 3, v * 3 + 3), n.slice(v * 3, v * 3 + 3), 1, course[v * 2 + 1]);
    for (const v of run.index.array) index.push(first + v);
  }
  const geometry = new BufferGeometry();
  for (const [name, data, size] of [
    ["position", position, 3],
    ["normal", normal, 3],
    ["aRiver", river, 4],
    ["aWay", way, 2],
  ])
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geometry.setIndex(index);
  return geometry;
}
export const coastRiverGeometry = (...args) => drain(coastRiverSteps(...args));
// The banks as a sheet of cells over the course, bank to bank, at the water's own height (`level`(x, z)):
// their stone stands up out of the picture (coastShelfVertex()). aRiver.z: 1, a bank; aRiver.w: feet in from the fault.
export function* coastBankSteps(
  riverPoint,
  level,
  seaward,
  cells,
  shape = COAST_RIVER,
  shelf = COAST_SHELF,
) {
  const [wide, , reach] = shelf.bank,
    half = [
      [0, shelf.steps[0], cells[1]],
      [...shelf.steps, cells[0]],
      [shelf.steps[1], wide, cells[1]],
    ].flatMap(([from, to, cell]) => {
      const n = Math.ceil((to - from) / cell);
      return Array.from({ length: n }, (_, i) => from + ((i + 1) / n) * (to - from));
    }),
    across = [...half.map((a) => -a).reverse(), 0, ...half],
    rows = across.length - 1,
    columns = Math.ceil((reach - shape.lip) / cells[2]),
    count = (rows + 1) * (columns + 1),
    position = new Float32Array(count * 3),
    river = new Float32Array(count * 4),
    ways = new Float32Array(count * 2),
    index = [];
  // The course is a line of short straights: its way is taken over four feet, so no cells cross at a bend.
  const way = (s) => {
    const [ax, az] = riverPoint(s - 2),
      [bx, bz] = riverPoint(s + 2),
      l = Math.hypot(bx - ax, bz - az);
    return [(bx - ax) / l, (bz - az) / l];
  };
  for (let j = 0, v = 0; j <= columns; j++) {
    if (j % 16 === 15) yield;
    const u = shape.lip + (j / columns) * (reach - shape.lip),
      [x, z] = riverPoint(shape.start + u),
      [dx, dz] = way(shape.start + u),
      y = level(x, z);
    for (let i = 0; i <= rows; i++, v++) {
      const a = across[i];
      position.set([x - dz * a, y, z + dx * a], v * 3);
      river.set([u, a, 1, seaward(x - dz * a, z + dx * a)], v * 4);
      ways.set([dx, dz], v * 2);
      if (i < rows && j < columns)
        index.push(v, v + 1, v + rows + 1, v + 1, v + rows + 2, v + rows + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("aRiver", new BufferAttribute(river, 4));
  geometry.setAttribute("aWay", new BufferAttribute(ways, 2));
  geometry.setIndex(index);
  return geometry;
}
export const coastBankGeometry = (...args) => drain(coastBankSteps(...args));
// The plateau's slabs, on the ground's own triangles between the fault and the soil, beside the river.
export function* coastShelfSteps(
  terrain,
  riverAt,
  seaward,
  land,
  shape = COAST_RIVER,
  shelf = COAST_SHELF,
) {
  const geometry = new BufferGeometry(),
    position = [],
    river = [],
    index = [];
  if (terrain) {
    const p = terrain.attributes.position.array,
      ids = terrain.index.array,
      bed = terrain.userData.riverBedIndexCount ?? ids.length,
      far = shelf.soil[1] + shelf.soil[2] / 2,
      seen = new Map(),
      take = (v) => {
        if (!seen.has(v)) {
          const x = p[v * 3],
            z = -p[v * 3 + 1],
            sea = seaward(x, z),
            at = riverAt(x, z);
          seen.set(v, {
            sea,
            id: -1,
            at: [x, p[v * 3 + 2], z],
            river: [at.s - shape.start, at.d * at.side, 0, sea],
          });
        }
        return seen.get(v);
      },
      out = (v) =>
        p[v * 3] < land[0] ||
        p[v * 3] > land[1] ||
        -p[v * 3 + 1] < land[2] ||
        -p[v * 3 + 1] > land[3];
    for (let i = 0; i < bed; i += 3) {
      if (i % STRETCH === 0) yield;
      if (out(ids[i]) || out(ids[i + 1]) || out(ids[i + 2])) continue;
      const own = [take(ids[i]), take(ids[i + 1]), take(ids[i + 2])];
      if (own.every((v) => v.sea > far) || own.every((v) => v.sea < 2)) continue;
      for (const v of own) {
        if (v.id < 0) {
          v.id = position.length / 3;
          position.push(...v.at);
          river.push(...v.river);
        }
        index.push(v.id);
      }
    }
  }
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("aRiver", new BufferAttribute(new Float32Array(river), 4));
  geometry.setIndex(index);
  return geometry;
}
export const coastShelfGeometry = (...args) => drain(coastShelfSteps(...args));
// The land the skin may take, in the world's x and z: about the course from the lip up its reach.
export function coastRiverBox(riverPoint, from, shape = COAST_RIVER) {
  const box = [Infinity, -Infinity, Infinity, -Infinity];
  for (let s = 0; s <= shape.reach; s += 2) {
    const [x, z] = riverPoint(from + s);
    box[0] = Math.min(box[0], x - 12);
    box[1] = Math.max(box[1], x + 12);
    box[2] = Math.min(box[2], z - 12);
    box[3] = Math.max(box[3], z + 12);
  }
  return box;
}

// How far the water dips at a place of the world (x, z) as it leaves the ledge between the lip's blocks, feet, in the
// shot that looks down on it, and a little of that where the falls are seen from before (`fallsFace`), whose lip is
// else one ruled line: the same for all that is drawn there, the run, this skin and the falling sheet.
export function lipDipGlsl(riverPoint, shape = COAST_RIVER) {
  const [middle, across] = shape.slant,
    at = shape.start + middle,
    [x, z] = riverPoint(at),
    [ax, az] = riverPoint(at - 2),
    [bx, bz] = riverPoint(at + 2),
    l = Math.hypot(bx - ax, bz - az),
    [dx, dz] = [(bx - ax) / l, (bz - az) / l];
  return `uniform float coastClouds,fallsFace;
float lipDip(vec2 p){float by=max(coastClouds,${f(shape.faced)}*fallsFace);if(by<=0.)return 0.;p-=${vec([x, z])};float a=dot(p,${vec([-dz, dx])});return by*${f(shape.spill[0])}*(1.-smoothstep(0.,${f(shape.spill[1])},dot(p,${vec([dx, dz])})-${f(across)}*a))*(.5+.3*sin(a*1.9+.6)+.2*sin(a*4.3+2.));}`;
}
export const coastRiverVertex = (level, dip) => `uniform float coastStudy,waterOn;
${dip}
attribute vec4 aRiver;
attribute vec2 aWay;
varying vec3 vW,vN;
varying vec4 vSlateClip,vRiver;
varying vec2 vWay;
varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=mat3(modelMatrix)*normal;vRiver=aRiver;vWay=aWay;vSeaY=modelMatrix[3].y+${f(level)};
w.y-=lipDip(w.xz);
gl_Position=projectionMatrix*viewMatrix*w*step(.5,coastStudy*waterOn);vSlateClip=gl_Position;
}`;

const riverPlace = (shape = COAST_RIVER) => {
  const edge = f(shape.size[1] / 2 - 0.15);
  return `vec2 riverUv(vec2 at){at.x=${f(shape.turn)}-abs(at.x-${f(shape.turn)});at.y=(${edge}-abs(${edge}-abs(at.y)))*sign(at.y);return at/${vec(shape.size)}+vec2(0.,.5);}
float riverHeight(float v){return v*${f(shape.height[0])}+(${f(shape.height[1])});}
// The lip's own blocks at a place: their height over the water, and how far off the nearest stands, in its sizes.
vec2 lipBlocks(vec2 at){vec2 o=vec2(-1.,9.);if(at.x>9.5)return o;at+=.06*vec2(sin(at.y*5.1+1.),sin(at.x*6.3+2.))+.035*sin(at.yx*13.);
${shape.blocks
  .map(
    ([u, a, ru, ra, h, turn]) =>
      `{vec2 q=at-${vec([u, a])};q=vec2(q.x*${f(Math.cos(turn))}+q.y*${f(Math.sin(turn))},q.y*${f(Math.cos(turn))}-q.x*${f(Math.sin(turn))})/${vec([ru, ra])};float r=${shape.cut
        .map(([way, out]) => `dot(q,${vec([Math.cos(way) / out, Math.sin(way) / out])})`)
        .reduce(
          (most, side) => `max(${most},${side})`,
        )};o=vec2(max(o.x,${f(h)}*min(3.4*(1.-r),(1.-.24*q.x-.16*q.y)*mix(1.,${f(shape.split[2])},smoothstep(0.,.14,dot(q,${vec([Math.cos(shape.split[0]), Math.sin(shape.split[0])])})-${f(shape.split[1])})))),min(o.y,r));}`,
  )
  .join("\n")}
return o;}`;
};

// The plateau's stone at a place, by its light on the level (its hue the slab's own); how much of the sun comes
// through the cloud there; and a stone's light in the evening's two colours. Needs seaNoise().
const pool = ([s, n, a, b]) =>
  `{vec2 q=(p-vec2(${f(s)},${f(n)}))/vec2(${f(a)},${f(b)});v=max(v,1.6-.6*dot(q,q)-.4*length(q));}`;
export const landGlsl = (
  shelf = COAST_SHELF,
  evening = LAND_EVENING,
) => `uniform float coastClouds,coastUpright;
vec3 slabLight(vec2 xz,float bias){const vec2 D=${vec(shelf.along)};xz/=${f(shelf.side)};vec3 s=texture2D(waterSlabs,vec2(dot(xz,D),dot(xz,vec2(-D.y,D.x))),bias).rgb;return s*s*${f(shelf.full)};}
float cloudBreak(vec2 xz){if(coastClouds<=0.)return 1.;vec2 p=vec2(dot(xz,vec2(-.8660254,.5)),dot(xz,vec2(.5,.8660254)));
float v=0.;${evening.pools.map(pool).join("")}
if(coastUpright>0.){${evening.upright.map(pool).join("")}}
v+=${f(evening.torn[0])}*(.68*seaNoise(p/${f(evening.torn[1])}+3.7)+.32*seaNoise(p/${f(evening.torn[2])}+8.3)-.5)*1.6;return mix(1.,smoothstep(.15,1.05,v),coastClouds);}
vec3 eveningOn(vec3 light,float sun,float warm){float y=dot(light,vec3(.2126,.7152,.0722)),over=max(y-${f(evening.open)},0.);
return light/max(y,1e-3)*(mix(${vec(shelf.tone)},${vec(evening.sky)},max(coastClouds,${f(evening.plain)})*(1.-warm))*(min(y,${f(evening.open)})+${f(evening.shade)}*(1.-sun)*over)+${vec(evening.sun)}*(1.+${f(evening.more)}*coastClouds)*over*sun)*(1.+${f(evening.glow)}*coastUpright);}`;

// Where the lip's blocks stand up out of the banks: in the shot whose sky is broken cloud. film: with the film's
// water on they stand by `lipStones` too, for that water neither dips nor parts about them (film-water.js).
const blocksStand = (film) => (film ? "coastClouds*lipStones>.5" : "coastClouds>.5"),
  blocksPars = (film) => (film ? "uniform float lipStones;\n" : "");

// The plateau's slabs and the river's banks: one stone, one light. aRiver as their geometries leave it.
export const coastShelfVertex = (
  level,
  tier = "high",
  film = false,
) => `#define waterCell ${tier === "high" ? "2.6" : "2.8"}
uniform float coastStudy,waterOn,coastClouds;
uniform sampler2D waterRiver;
attribute vec4 aRiver;
attribute vec2 aWay;
varying vec3 vW,vN;
varying vec4 vSlateClip,vRiver;
varying float vSeaY,vLift;
${blocksPars(film)}${riverPlace()}
float bankAt(vec2 at){float h=max(riverHeight(textureLod(waterRiver,riverUv(at),waterCell).b),-.3);return ${blocksStand(film)}?max(h,lipBlocks(at).x):h;}
void main(){
vN=vec3(0.,1.,0.);vLift=1.;vec4 w=modelMatrix*vec4(position,1.);
// Under the water nothing of it is drawn: there the sheet stays near its edge.
if(aRiver.z>.5){vLift=bankAt(aRiver.xy);w.y+=vLift;const vec2 d=vec2(.16,0.);vec2 g=vec2(bankAt(aRiver.xy+d)-bankAt(aRiver.xy-d),bankAt(aRiver.xy+d.yx)-bankAt(aRiver.xy-d.yx))/.32;g=aWay*g.x+vec2(-aWay.y,aWay.x)*g.y;vN=normalize(vec3(-g.x,1.,-g.y));}
vW=w.xyz;vRiver=aRiver;vSeaY=modelMatrix[3].y+${f(level)};
gl_Position=projectionMatrix*viewMatrix*w*step(.5,coastStudy*waterOn);vSlateClip=gl_Position;
}`;
export const coastShelfFragment = (
  { pars, dusk, air, gold, breaks, near, grain, tile, mean, film = false },
  shape = COAST_RIVER,
  shelf = COAST_SHELF,
) => `${pars}
${blocksPars(film)}uniform sampler2D waterRiver,waterSlabs,coastAlbedo,coastDetail;
uniform float coastAlbedoOn,coastDetailOn,fallsFace;
varying float vLift;
varying vec3 vW,vN;
varying vec4 vRiver;
${riverPlace(shape)}
${landGlsl(shelf)}
void main(){
float b=slateBehindText(),l=length(vW-cameraPosition),day=smoothstep(.14,.18,seaKey.y);vec3 V=(vW-cameraPosition)/l;
// Where the falls are seen from before it lies edge on, each pixel over many of its beds: read so much smaller there.
vec3 own=slabLight(vW.xz,-.4+${f(shelf.faced[0])}*fallsFace*smoothstep(${f(shelf.faced[1])},${f(shelf.faced[2])},l));float slab=dot(own,vec3(.2126,.7152,.0722));own/=max(slab,1e-3);
float cloud=cloudBreak(vW.xz),light=slab,bedSun=1.,shown=1.,damp=0.,rag=.5*seaNoise(vW.xz/7.+2.)+.3*seaNoise(vW.xz/2.3+5.)+.2*seaNoise(vW.xz/.7+9.)-.5;
shown-=smoothstep(${f(shelf.soil[0])},${f(shelf.soil[1])},vRiver.w+rag*${f(shelf.soil[2])});shown=smoothstep(.25,.75,shown+(seaNoise(vW.xz/.13)-.5)*.5*(1.-smoothstep(25.,70.,l)));
if(vRiver.z>.5){vec2 at=vRiver.xy,uv=riverUv(at);vec4 bed=texture2D(waterRiver,uv,-.4);float z0=riverHeight(bed.b),side=abs(at.y);
float block=${blocksStand(film)}?smoothstep(-.02,.05,lipBlocks(at).x):0.;if(vLift<-.03||(vRiver.w<.8+.6*rag&&block<.5))discard;z0=max(z0,vLift);
// The picture's stone and sun, as the square's light was made of them.
float sun=.9*bed.g*bed.g;bedSun=textureLod(waterRiver,uv,3.).g;bedSun*=bedSun;light=mix(bed.r*bed.r/${f(1.9 * 0.32)}*(${f(shelf.open[0])}+${f(shelf.open[1])}*min(sun,${f(shelf.open[3])})+${f(shelf.open[2])}*max(sun-${f(shelf.open[3])},0.)),slab,smoothstep(${f(shelf.bank[0] - 2 * shelf.bank[1])},${f(shelf.bank[0] - shelf.bank[1])},side));
light=mix(light,.62*(.7+.6*seaNoise(vW.xz*2.7)),block);bedSun=mix(bedSun,1.,block);
shown*=(1.-smoothstep(${f(shelf.bank[0] - shelf.bank[1] * 0.6)},${f(shelf.bank[0] - shelf.bank[1] * 0.25)},side+rag*.7))*(1.-smoothstep(${f(shelf.bank[2] - 3)},${f(shelf.bank[2] - 0.5)},at.x+rag*3.));
// The river keeps its edge wet: dark, with the sky in it, up to where it laps and splashes.
float lap=.10+.12*seaNoise(vec2(at.x*1.1,at.y*.4+3.));damp=1.-smoothstep(lap*.5,lap*2.2,z0+.05*(seaNoise(vW.xz*4.3)-.5));}

if(shown<.004)discard;
// A broken face has the beds' own lines and the sun by its lean; the picture, seen from above, would run down it.
vec3 F=normalize(vN);float wall=vRiver.z*(1.-smoothstep(.78,.96,F.y));
if(wall>0.){float beds=.6*seaNoise(vec2(dot(vW.xz,vec2(.8,.6))*.7,vW.y*9.))+.4*seaNoise(vec2(dot(vW.xz,vec2(.6,-.8))*3.1,vW.y*21.));
light=mix(light,(${f(shelf.open[0])}+.62*max(dot(F,normalize(seaKey.xyz)),0.)*smoothstep(.02,.1,bedSun))*(.55+.75*beds),wall);}
// The pale stone about it lights a bank's shade; what is seen of the ground between its pieces is wet and dark.
if(vRiver.z>.5)light+=.09*exp(-light/.1);else damp=(1.-smoothstep(4.,5.2,abs(vRiver.y)))*(1.-smoothstep(${f(shelf.bank[2] - 3)},${f(shelf.bank[2])},vRiver.x));
// Under the low sun it has the shade's light, and the evening's.
vec3 c=mix(${vec(shelf.low.slice(0, 3))}*mix(vec3(1.),own,.5)*pow(light,${f(shelf.low[3])}),eveningOn(own*light,cloud,${f(LAND_EVENING.warm[2])}*coastUpright),day);
c*=mix(vec3(1.),${gold},day*smoothstep(.12,.6,dot(c,vec3(.2126,.7152,.0722))));
c*=mix(1.,${breaks},day*(1.-b)*(1.-coastClouds));
float close=1.-smoothstep(${f(near[0])},${f(near[1])},l);
if(close>0.){vec2 q=vW.zx/${f(tile)};
if(coastAlbedoOn>.5){vec3 a=texture2D(coastAlbedo,q).rgb;if(wall>0.)a=mix(a,texture2D(coastAlbedo,vec2(vW.y,dot(vW.xz,vec2(.8,.6)))/${f(tile)}).rgb,wall);a/=${mean};a=mix(vec3(dot(a,vec3(.2126,.7152,.0722))),a,.3);c*=mix(vec3(1.),clamp(a,vec3(.5),vec3(1.8)),${f(grain)}*close*(1.-.6*b));}
if(coastDetailOn>.5){vec2 g=texture2D(coastDetail,q).rg*2.-1.;c*=clamp(1.+.5*close*(1.-wall)*(1.-.6*b)*dot(vec3(g.y,0.,g.x),normalize(seaKey.xyz)),.55,1.6);}}
c*=mix(vec3(1.),vec3(.5,.49,.5),damp);
// Where it goes under, the water keeps it black: no sunlit thread along the waterline.
if(vRiver.z>.5)c*=mix(.28,1.,smoothstep(-.03,.07,vLift));
if(damp>0.){vec3 R=reflect(V,vec3(0.,1.,0.));R.y=abs(R.y)+.02;c+=seaEnv(normalize(R),.35)*${dusk}*(.02+.5*pow(1.-max(-V.y,0.),5.))*damp*smoothstep(.1,.5,light)*(1.-.7*b);}
c*=1.+babelFlash.x*(1.-b)*2.5;
c=filmLimit(c,babelLimit.x);
${air}
gl_FragColor=vec4(c,shown);
}`;

const ripple = ([tile, slope], i) => {
  const { turn } = waveMotion(tile);
  // Each lies its own way across the current; a wave too small for the pixel goes to the roughness.
  const a = [0, 0.32, -0.41][i],
    [c, s] = [Math.cos(a), Math.sin(a)].map((v) => +v.toFixed(4));
  return `{const mat2 m=mat2(${f(c)},${f(s)},${f(-s)},${f(c)});vec4 x=(texture2D(waterWaves,m*vec2(w.y*slow,w.x)/${f(tile)}+${f(0.37 * i)})-.5)*${f(2 * SEA_WAVES.range * slope)};float o=${f(turn * 0.6)}*t,k=1.-smoothstep(${f(tile * 0.02)},${f(tile * 0.11)},fp),e=${["mix(.7,1.2,gust)", "boil", "boil"][i]};vec2 r=(x.xy*cos(o)+x.zw*sin(o))*m;gm+=vec2(r.y,r.x*slow)*e*k;v+=${f(slope * slope)}*e*e*(1.-k*k)*.5;}`;
};
// pars: the sea's own light, noise, shadow, air and text guard (ocean.js); it also uses riverLight().
export const coastRiverFragment = (
  { pars, dusk, air },
  shape = COAST_RIVER,
  shelf = COAST_SHELF,
  evening = LAND_EVENING,
) => `${pars}
uniform float riverFlow;
uniform sampler2D waterSlabs,waterWaves,waterFoam,waterRiver,waterRiverRun;
varying vec3 vW,vN;
varying vec4 vRiver;
varying vec2 vWay;
${riverPlace(shape)}
${landGlsl(shelf, evening)}
// Seconds a place's water still has to the lip on the plain channel; of the picture's own shift it
// keeps a part: the current's eddies undo the rest, or its slack edges would draw all it carries into hair.
float riverClock(float x){return x<14.?3.156*(exp(x/20.2)-1.):3.156+(x-14.)*.3125;}
void main(){
float b=slateBehindText();vec3 V=normalize(vW-cameraPosition),E=-V,n=normalize(vN);float fp=max(length(fwidth(vW.xz)),1e-4),t=riverFlow;
seaSun=seaShadow(vW,vec3(0.,1.,0.));float on=seaSun;seaSun=0.;vec3 sky=riverLight(babelFlash.x*(1.-b));seaSun=on;
// The low sun's warmth comes back from the rock about it, as on the shelf beside it.
float open=cloudBreak(vW.xz);sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*mix(vec3(1.2,1.,.78),vec3(1.1,1.,.96),coastClouds),mix(.35,.8,smoothstep(.1,.2,seaKey.y)));vec3 key=seaKeyColor*on*max(seaKey.y,0.)*1.35*mix(${f(evening.shade)},1.,open);
vec2 at=vRiver.xy,up=normalize(vWay+1e-6),ac=vec2(-up.y,up.x),uv=riverUv(at);
vec4 bed=texture2D(waterRiver,uv),run=texture2D(waterRiverRun,uv);
float surface=step(.5,vRiver.z),z0=riverHeight(bed.b),near=at.x-${f(shape.lip)},tau=riverClock(max(near,-3.))+(run.b*4.-1.)*${f(shape.drift)},name=at.y+run.a*2.-1.;
float slow=mix(1.,.5,clamp(near,0.,14.)/14.),D0=max(-z0,0.);
float wet=surface*smoothstep(-.012,.045,-z0);
// What the current carries is laid out by its stream and its time to the lip: it slides, quickens and draws out.
vec2 w=vec2(name,(tau+t)*3.2);
float gust=seaNoise(vec2(w.x*.55+3.,w.y*.16)),boil=mix(.45,1.35,smoothstep(.25,.75,gust*.6+seaNoise(vec2(w.x*1.5,w.y*.45+7.))*.4)),still=smoothstep(0.,.35,D0);
vec2 gm=vec2(0.);float v=.0006;
${shape.ripples.map(ripple).join("\n")}
gm*=mix(.35,1.,still)*mix(.62,1.25,smoothstep(.25,.62,E.y));
float high=smoothstep(.25,.62,E.y),steep=mix(.09,.62,high),fine=1.-smoothstep(.10,.5,fp);
vec2 gs=(run.rg*2.-1.)*${f(shape.steep)}*vec2(at.x>${f(shape.turn)}?-1.:1.,1.)*steep*mix(.6,1.15,(boil-.45)/.9)*fine;
vec2 g2=vec2(gs.x+gm.y,gs.y+gm.x);vec2 g=up*g2.x+ac*g2.y;
vec3 N=normalize(n*vec3(surface)+vec3(0.,1.-surface,0.)+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=.02+.98*pow(1.-ne,5.*exp(-2.69*s))/(1.+22.7*v*s);
// The bed through the water, bent by the surface, its light lost with the way through.
vec3 B=refract(V,normalize(N+vec3(0.,mix(2.4,.9,high),0.)),.75);float lean=min(length(B.xz)/max(-B.y,.2),1.4);vec2 way=normalize(B.xz+1e-6)*lean;way=vec2(dot(way,up),dot(way,ac));
float D1=max(-riverHeight(texture2D(waterRiver,riverUv(at+way*D0*.8)).b),0.),D=mix(D0,D1,.6*smoothstep(0.,.12,D0));
// (Moving water blurs what lies under it, more the deeper it lies and the lower one looks.)
vec4 low=texture2D(waterRiver,riverUv(at+way*D),mix(2.6,.4,high)*smoothstep(0.,.5,D0));
vec3 gone=exp(-D*(1.+sqrt(1.+lean*lean))*${vec(shape.absorb)});
vec3 stone=${vec(shape.stone)}*low.r*low.r,body=stone*(1.+high*clamp(dot(g,normalize(seaKey.xz))*.9,-.35,.6))*mix(1.,.62,smoothstep(0.,.08,D))*mix(.42,1.,high)*(sky+key*low.g*low.g*mix(1.4,3.2,smoothstep(.02,.3,D)))*gone+${vec(shape.body)}*(sky+key)*(1.-gone);
vec3 back=seaEnv(normalize(R),clamp(.06+1.1*s,0.,1.))*${dusk};back=mix(vec3(dot(back,vec3(.2126,.7152,.0722)))*vec3(1.06,1.,.94),back,mix(1.,.3,smoothstep(.1,.2,seaKey.y)));
// Low to the water the stones and the shelf stand between it and the lowest sky.
back*=mix(.42,1.,smoothstep(.05,.34,R.y));
vec3 glit=seaGGX(N,E,sqrt(v+.0025),.02);float gy=dot(glit,vec3(.2126,.7152,.0722));glit*=.8*(1.-exp(-gy/.8))/max(gy,1e-5)*mix(.35,1.,still);
// From above, the ripples that lean from the eye carry the sky in a net of small pale lights.
float net=high*smoothstep(.06,.42,-dot(g,normalize(E.xz)));
vec3 water=body*(1.-F)+(back*(F*(1.+1.2*high)+.09*net)+glit)*(1.-.7*b);
// Past the drawn banks, out of the near shots' sight, the skin lies up on the ground as wet stone.
float broad=riverHeight(textureLod(waterRiver,uv,3.).b),damp=max(exp(-max(z0,0.)/.10),.55*exp(-max(broad,0.)/.22));
vec3 shore=vec3(1.1,1.,.84)*${vec(shape.stone)}*bed.r*bed.r*mix(1.,.55,damp)*(sky+key*bed.g*bed.g*3.2);
vec3 Rb=reflect(V,normalize(n+vec3(0.,1.,0.)));Rb.y=abs(Rb.y)+.02;shore+=seaEnv(normalize(Rb),.4)*${dusk}*(.02+.4*pow(1.-max(E.y,0.),5.))*damp*damp*(1.-.7*b);
vec3 c=mix(shore,water,wet);
// White water: born where the waves tumble and stones part them, carried on and torn; at the lip each stream tears by itself.
float A=bed.a*bed.a*mix(.65,1.5,(boil-.45)/.9);A=max(A,(1.-smoothstep(-1.6,2.4,near))*(.12+.72*smoothstep(.38,.68,seaNoise(vec2(at.y*2.3+3.,(tau+t)*1.7))*.6+seaNoise(vec2(at.y*6.1,(tau+t)*2.9))*.4)));
// It heaps against the lip's blocks and trails from their sides over the edge.
if(coastClouds>.5){float off=lipBlocks(at).y,past=lipBlocks(at+vec2(.55,0.)).y,stir=seaNoise(vec2(at.y*3.1,(tau+t)*2.3));A=max(A,(1.-smoothstep(1.,1.5+.5*stir,min(off,past+.12)))*(.55+.7*stir));A=max(A,(1.-smoothstep(-.2,1.7,at.x-${f(shape.slant[0])}-${f(shape.slant[1])}*at.y+.8*(stir-.5)))*(.3+.65*stir));}
vec2 torn=vec2(seaNoise(w*vec2(2.1,1.3)),seaNoise(w.yx*vec2(1.7,2.4)+5.))-.5;name+=torn.x*.22;w.y+=torn.y*.5;
vec4 lace=texture2D(waterFoam,vec2(w.y*.55,name)/3.2),fine2=texture2D(waterFoam,vec2(w.y*.5+1.1,name*1.1+.6)/1.7);float rank=lace.r*.62+fine2.r*.38;
float white=mix(smoothstep(1.-A-.30,1.-A+.34,mix(.5,rank,1.5)),A*.6,smoothstep(.05,.3,fp))*smoothstep(.01,.12,A)*wet;
vec3 froth=${vec([0.4, 0.39, 0.375])}*(sky*.8+key*(.5+.8*lace.g))*mix(.6,1.,lace.g);
c=mix(c,froth,white*.8*(1.-${f(shape.text)}*b));
c=filmLimit(c,mix(babelLimit.x,babelLimit.y,white));
${air}
// Between its banks (coastShelfFragment()) it is water alone; over the lip it ends in the falls' own sheet.
float rim=broad+.5*(seaNoise(vW.xz*.8+9.)-.45)+.34*(seaNoise(vW.xz*2.9)-.5)+.2*(seaNoise(vW.xz*9.)-.5),side=1.-smoothstep(4.6,6.4,abs(at.y)+1.6*(seaNoise(vW.xz*.7)-.5));
float shown=max(side*(1.-smoothstep(.42,.72,rim))*smoothstep(${f(shelf.bank[2] - 3)},${f(shelf.bank[2])},at.x),surface*(1.-smoothstep(.05,.14,z0)))*(1.-smoothstep(${f(shape.reach - 14)},${f(shape.reach - 4)},at.x))*(1.-smoothstep(mix(.55,.97,coastClouds),1.,vRiver.w));
if(shown<.004)discard;
gl_FragColor=vec4(c,shown);
}`;
