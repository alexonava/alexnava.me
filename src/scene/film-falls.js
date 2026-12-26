import { BufferAttribute, BufferGeometry } from "three";
import { FORM } from "./film-falls-form.js";
import { glsl, vec } from "./film-plain.js";

// The film's falls (part of ?film=water, landed by film-water.js): one body of water leaving the
// river over its whole slanted lip, thick at the middle, thinning to strands, trickles and drops
// at its sides. Its pictures (water-falls.webp) are laid out by the place along the sheet and by
// the moment each drop left the lip, so the water stretches as it speeds up and never slides.
const cells = FORM.ages.length,
  span = FORM.hi - FORM.lo,
  mix = (a, b, k) => a + (b - a) * k,
  table = (list, b) => {
    const x = (Math.min(Math.max(b, FORM.lo), FORM.hi) - FORM.lo) * ((list.length - 1) / span),
      i = Math.min(Math.floor(x), list.length - 2);
    return mix(list[i], list[i + 1], x - i);
  };
const toWorld = (a, t, y) => [
  FORM.lip[0] + FORM.across[0] * a + FORM.along[0] * t,
  y,
  FORM.lip[1] + FORM.across[1] * a + FORM.along[1] * t,
];
// The water at b, feet along the sheet, `age` seconds after the lip: [a, t], then in the world.
// push: a layer's share of the launch speed.
const drift = (b, age, push = 1) => [
  table(FORM.from, b) + table(FORM.turn, b) * age,
  table(FORM.brink, b) + table(FORM.speed, b) * push * age,
];
export const flight = (b, age, push = 1) =>
  toWorld(...drift(b, age, push), FORM.top - FORM.sag * age - 0.5 * FORM.g * age * age);
// How much water passes there, 0 to 1: how much spray and foam belong to a stream.
export const discharge = (b) =>
  b > FORM.wet[0] && b < FORM.wet[1]
    ? Math.min((table(FORM.depth, b) * table(FORM.speed, b)) / 11, 1)
    : 0;

export const FALLS_FILM = Object.freeze({
  // Its layers, back to front: share of the launch speed, when their water left (s), cover, light.
  layers: Object.freeze([
    Object.freeze([0.84, 2.31, 0.66, 0.4]),
    Object.freeze([1, 0, 1, 1]),
    Object.freeze([1.07, 3.77, 0.32, 1.12]),
  ]),
  grid: Object.freeze([56, 40]),
  // What stands on the pool where it lands: packets of thrown water, and mist.
  cards: Object.freeze([26, 10]),
  lip: Object.freeze([48, 14]),
});

// The coast's stone leaves the whole lip and the whole landing free but for a few points at the lip's two
// ends. While the film's falls stand, those points of the cliff move back along the flow (half a foot at
// most), keeping their own light. And the foot of the wall behind the pool, which met the water in one
// straight line, stands out in lumps (2.1 ft at most). The block beside the fall was cut off flat at both its
// ends: those stand out unevenly too, one into the slit on its right. No other point moves. sea: the still sea's height in
// the mesh. Worked out in steps, ahead of the cut that shows it (film-water.js paced()); returns the way to
// move them, which returns the way to put them back.
// Each end of that block: where it is cut (z), where it is its own shape again, how far and which way it
// may stand out (ft), from which height over the sea to which, and its own roughness.
const BLOCK_ENDS = [
  [74.89, 74.2, 0.85, 8.7, 12.7, 3],
  [71.9, 72.6, -0.8, 8, 12.4, 11],
];
export function* setBackSteps(geometry, sea) {
  const { position } = geometry.attributes,
    { array } = position,
    ease = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    own = (x, z, [dx, dz]) => (x - FORM.lip[0]) * dx + (z - FORM.lip[1]) * dz,
    // Where the falling water stands, a feet across the flow and h over the sea: feet along it.
    water = (a, h) => {
      const drop = Math.max(FORM.top + 19.5 - h, 0),
        age = (Math.sqrt(FORM.sag ** 2 + 2 * FORM.g * drop) - FORM.sag) / FORM.g;
      let lo = FORM.wet[0] - 0.6,
        hi = FORM.wet[1] + 0.3;
      for (let i = 0; i < 24; i++) {
        const b = (lo + hi) / 2;
        if (drift(b, age)[0] < a) lo = b;
        else hi = b;
      }
      return drift((lo + hi) / 2, age)[1];
    },
    // Each point that moves: its place in the list, and its x and z there.
    moved = [];
  for (let i = 0; i < array.length; i += 3) {
    if (i % 6000 === 0) yield;
    const [x, y, z] = [array[i], array[i + 1], array[i + 2]],
      a = own(x, z, FORM.across),
      t = own(x, z, FORM.along),
      h = y - sea;
    let [nx, nz] = [x, z];
    if (a > -6.6 && a < 6 && t > -7 && t < 4 && h > -2.5 && h < 3.6) {
      const out =
        3.2 *
        Math.max(lumps(a * 0.42 + 3, h * 0.3) - 0.38 + 0.5 * (lumps(a * 1.3, h * 0.9) - 0.5), 0) *
        ease(-6.6, -5.4, a) *
        (1 - ease(4.8, 6, a)) *
        (1 - ease(1.6, 3.6, h));
      if (out > 0.01) {
        nx = Math.fround(nx + out * FORM.along[0]);
        nz = Math.fround(nz + out * FORM.along[1]);
      }
    }
    if (a >= -7 && a <= 4.6 && t >= -4 && t <= 6 && h >= 1 && h <= 14) {
      // Clear of the sheet across the lip, and of the eye's way to its right end beside it.
      const clear =
          a > -3.7 ? water(a, h) - 0.45 : -3.05 - (3.7 + a) * 0.14 + 1.6 * (1 - ease(6.9, 8.2, h)),
        back = Math.max(t - clear, 0) * ease(-6.3, -5.7, a) * (1 - ease(4, 4.6, a)) * ease(1, 2, h);
      if (back >= 0.01) {
        nx = Math.fround(nx - back * FORM.along[0]);
        nz = Math.fround(nz - back * FORM.along[1]);
      }
    }
    for (const [cut, inner, out, low, high, seed] of BLOCK_ENDS) {
      if (x < 79 || x > 81 || h < low || h > high || (z - inner) * (cut - z + 0.12 * out) <= 0)
        continue;
      const end =
          ease(0, 1, (z - inner) / (cut - inner)) *
          ease(low, low + 0.5, h) *
          (1 - ease(high - 0.4, high, h)),
        rough = (k) => 0.62 * lumps(h * 1.15 + k, x * 0.9) + 0.38 * lumps(h * 3.4, x * 2.3 + k);
      nz = Math.fround(nz + out * end * (0.08 + 0.85 * rough(seed)));
      nx = Math.fround(nx + 0.55 * end * (rough(seed + 5) - 0.5));
    }
    if (nx !== x || nz !== z) moved.push([i, x, z, nx, nz]);
  }
  const put = (from) => {
    for (const point of moved)
      [array[point[0]], array[point[0] + 2]] = [point[from], point[from + 1]];
    position.needsUpdate = true;
  };
  return () => {
    put(3);
    return () => put(1);
  };
}

// A soft noise in two directions, 0 to 1, for shapes made once.
function lumps(x, y) {
  const at = (i, j) => {
      const v = Math.sin(i * 127.1 + j * 311.7) * 43758.547;
      return v - Math.floor(v);
    },
    [i, j] = [Math.floor(x), Math.floor(y)],
    [u, v] = [x - i, y - j].map((k) => k * k * (3 - 2 * k));
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
}
// The wall behind the pool meets the water in one line. Small copies of one of the film's own sea
// stacks lie along its foot: broken stone in the same light, for no new download.
export const BLOCKS = Object.freeze({
  mesh: "film-rock-side",
  // That stack's corner in its mesh, and its size.
  from: Object.freeze([167, -14, 90.4]),
  size: Object.freeze([15.7, 12.5, 13.2]),
  // Each stone's place: a, t, its foot's height over the sea; its scale across and up; its turn. (The second
  // stands back from the fall's right strands: before them it hid where they land from The falls.)
  stones: Object.freeze(
    [
      [-4.9, -4, -1.3, 0.24, 0.32, 2.3],
      [-2.5, -2.5, -1.5, 0.3, 0.29, 0.4],
      [0.9, 0.9, -1.4, 0.23, 0.31, 1.7],
      [2.9, 2.2, -1.3, 0.15, 0.22, 5],
    ].map((stone) => Object.freeze(stone)),
  ),
  // Broken stone wedged in the slit beside the lip's block: copies of the small rock at the big stack's foot, a
  // tenth of the other's points.
  chips: Object.freeze({
    from: Object.freeze([111.2, -13.4, 114.1]),
    size: Object.freeze([1.9, 2.1, 1.7]),
    stones: Object.freeze(
      [
        [-6.36, -6.2, 8.3, 0.8, 0.6, 0.9],
        [-6.3, -6.25, 8.7, 0.95, 0.85, 3.3],
        [-6.34, -6.15, 9.55, 0.72, 0.7, 5.2],
        [-6.4, -6.3, 10.5, 0.6, 0.55, 2.2],
        [-6.3, -6.2, 11.2, 0.5, 0.45, 4.1],
      ].map((stone) => Object.freeze(stone)),
    ),
  }),
  // The stack stands in the open sun; these stand by the browner, wet cliff: their light's share.
  dim: Object.freeze([0.31, 0.29, 0.27]),
});
// The stones nearest the falling water stand wet and dark. The chips are too small for that stack's own light: theirs
// is drawn here, a broken brown stone deep in the slit's shade.
export const lipBlockGlsl = `{vec2 d=vW.xz-${vec(FORM.lip)};float a=dot(d,${vec(FORM.across)}),t=dot(d,${vec(FORM.along)});c*=1.-.55*smoothstep(-1.9,-2.6,a);
if(t<-5.&&vW.y-vSeaY>5.){vec3 n=normalize(cross(dFdx(vW),dFdy(vW)));if(dot(n,v)>0.)n=-n;
// (Its grain, turned for every finer one, roughens its faces and breaks their light: none draws out into stripes.)
const mat3 R=mat3(.36,.48,-.8,-.8,.6,0.,.48,.64,.6);vec3 q=vW*1.5;float grain=.5,k=.36;for(int i=0;i<4;i++){q=R*q*2.1+3.7;vec3 w=vec3(seaNoise(q.xy),seaNoise(q.yz),seaNoise(q.zx))-.5;grain+=k*(w.x+w.y);n+=1.7*k*w;k*=.95;}n=normalize(n);
c=vec3(.52,.29,.165)*(.35+1.3*smoothstep(.1,.9,grain))*(.24+.55*max(n.y,0.)+1.4*max(dot(n,seaKey),0.));}}`;
// In steps (film-water.js paced()).
export function* lipBlockSteps(rock, sea) {
  const { position, normal, uv } = rock.attributes,
    index = rock.index.array,
    points = [],
    normals = [],
    uvs = [],
    faces = [];
  for (const { from: low, size, stones } of [BLOCKS, BLOCKS.chips]) {
    const inside = (i) =>
        [position.getX(i), position.getY(i), position.getZ(i)].every(
          (v, k) => v > low[k] && v < low[k] + size[k],
        ),
      place = new Map(),
      face = [];
    for (let i = 0; i < index.length; i += 3) {
      if (i % 3000 === 0) yield;
      const corners = [index[i], index[i + 1], index[i + 2]];
      if (!corners.every(inside)) continue;
      for (const k of corners) {
        if (!place.has(k)) place.set(k, place.size);
        face.push(place.get(k));
      }
    }
    const [cx, , cz] = low.map((v, k) => v + size[k] / 2);
    for (const [a, t, foot, across, up, turn] of stones) {
      const first = points.length / 3,
        [cos, sin] = [Math.cos(turn), Math.sin(turn)],
        turned = (x, z) => [x * cos + z * sin, z * cos - x * sin],
        [ox, , oz] = toWorld(a, t, 0);
      for (const [from, own] of place) {
        if (own % 1000 === 0) yield;
        const [x, z] = turned(
            (position.getX(from) - cx) * across,
            (position.getZ(from) - cz) * across,
          ),
          [nx, nz] = turned(normal.getX(from) / across, normal.getZ(from) / across),
          ny = normal.getY(from) / up,
          long = Math.hypot(nx, ny, nz) || 1;
        points.push(ox + x, sea + foot + (position.getY(from) - low[1]) * up, oz + z);
        normals.push(nx / long, ny / long, nz / long);
        uvs.push(uv.array[from * 2], uv.array[from * 2 + 1]);
      }
      for (const k of face) faces.push(k + first);
    }
  }
  if (!points.length || points.length / 3 > 65535) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute("uv", new BufferAttribute(new uv.array.constructor(uvs), 2, uv.normalized));
  geometry.setIndex(new BufferAttribute(new Uint16Array(faces), 1));
  return geometry;
}

const made = (attributes, index) => {
  const geometry = new BufferGeometry();
  for (const [name, [data, size]] of Object.entries(attributes))
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  return geometry;
};
// The whole fall in one mesh, its layers back to front. aCourse: b, the seconds since the lip,
// the layer's place in time, its cover; aLight: its light. rise: from the form's heights to the page's.
// In steps (film-water.js paced()).
export function* fallsSteps(rise = 0, shape = FALLS_FILM) {
  const [columns, rows] = shape.grid,
    position = [],
    normal = [],
    course = [],
    light = [],
    index = [];
  for (const [push, when, cover, lit] of shape.layers) {
    const base = position.length / 3,
      points = [],
      // Rows crowd toward the lip, where the path bends most.
      // (The last lie under the pool, for when it is low.)
      age = (j) => (FORM.fall + 0.035) * (0.45 * (j / rows) + 0.55 * (j / rows) ** 2),
      b = (i) => mix(FORM.lo, FORM.hi, i / columns),
      get = (i, j) =>
        points[Math.min(Math.max(i, 0), columns) * (rows + 1) + Math.min(Math.max(j, 0), rows)];
    yield;
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= rows; j++) points.push(flight(b(i), age(j), push));
    for (let i = 0; i <= columns; i++) {
      if (i % 16 === 0) yield;
      for (let j = 0; j <= rows; j++) {
        const u = get(i + 1, j).map((v, k) => v - get(i - 1, j)[k]),
          w = get(i, j + 1).map((v, k) => v - get(i, j - 1)[k]),
          c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
          side = c[0] * FORM.along[0] + c[2] * FORM.along[1] + c[1] * 0.2 < 0 ? -1 : 1,
          l = Math.hypot(...c) || 1,
          [x, y, z] = get(i, j);
        position.push(x, y + rise, z);
        normal.push(...c.map((v) => (v * side) / l));
        course.push(b(i), age(j), when, cover);
        light.push(lit);
        if (i === columns || j === rows) continue;
        const a = base + i * (rows + 1) + j,
          d = a + rows + 1;
        index.push(a, d, d + 1, a, d + 1, a + 1);
      }
    }
  }
  return made(
    { position: [position, 3], normal: [normal, 3], aCourse: [course, 4], aLight: [light, 1] },
    index,
  );
}

// Rows of the river's own skin that follow the water over the lip, and fade into the falling sheet.
const PAST = 7;
// How far each stream bulges over the slanted lip, in feet.
const brow = (x) =>
  0.5 + 0.3 * Math.sin(x * 1.9 + 0.7) + 0.22 * Math.sin(x * 4.3 + 2.1) + 0.1 * Math.sin(x * 9.1);
// The river's last feet, from the ground's own last row on the shelf (`start(w)`: x, y, z at w, -1
// to 1 across the river) to the slanted lip and a little past it, in the river's own frame
// (film-plain.js).
export function wideLip(start, { lip, riverAt }, rise = 0, shape = FALLS_FILM) {
  const [columns, rows] = shape.lip,
    end = riverAt(...lip),
    side = riverAt(lip[0] - end.dz * 0.5, lip[1] + end.dx * 0.5).side,
    position = [],
    aRiver = [],
    aFlow = [],
    index = [],
    over = [],
    // The river's own across runs the other way to the lip's where its bank does.
    [left, right] = [start(-1), start(1)],
    flip =
      (right[0] - left[0]) * FORM.across[0] + (right[2] - left[2]) * FORM.across[1] < 0 ? -1 : 1;
  for (let i = 0; i <= columns; i++) {
    const u = i / columns,
      b = mix(FORM.lo, FORM.hi, u),
      from = start((2 * u - 1) * flip),
      brink = flight(b, 0),
      depth = table(FORM.depth, b),
      swell = brow(u * 8.4);
    brink[1] += rise;
    for (let j = 0; j <= rows + PAST; j++) {
      const a = Math.min(j / rows, 1),
        past = j > rows ? ((j - rows) / PAST) * 0.24 : 0,
        p = past
          ? flight(b, past).map((v, n) => v + (n === 1 ? rise : 0))
          : [0, 1, 2].map((n) => mix(from[n], brink[n], n === 1 ? a * a : a)),
        out = swell * a ** 3 * (1 - past / 0.24);
      // (Its streams bulge over the edge each by its own measure, so from above it is no ruled line.)
      p[0] -= end.dx * out;
      p[1] -= 0.3 * out;
      p[2] -= end.dz * out;
      const off = [p[0] - lip[0], p[2] - lip[1]];
      position.push(...p);
      // Its streams swing round toward the slanted lip: each keeps the place across the river it came from.
      aRiver.push(
        end.s + off[0] * end.dx + off[1] * end.dz,
        ((from[2] - lip[1]) * end.dx - (from[0] - lip[0]) * end.dz) * side,
        end.w * 1.25,
        past / 0.24,
      );
      // It thins toward the lip, most at its sides, and is gone where the falling sheet begins.
      aFlow.push(
        end.dx,
        end.dz,
        mix(1.45 * (1 - (2 * u - 1) ** 8), depth, a ** 1.5) * (1 - 0.35 * (past / 0.24)),
        2,
      );
      if (i === columns || j === rows + PAST) continue;
      const at = i * (rows + PAST + 1) + j,
        next = at + rows + PAST + 1;
      index.push(at, next, at + 1, at + 1, next, next + 1);
      if (j < rows) over.push(at, next, at + 1, at + 1, next, next + 1);
    }
  }
  const geometry = made(
    {
      position: [position, 3],
      aRiver: [aRiver, 4],
      aFlow: [aFlow, 4],
      aShade: [new Array(position.length).fill(0), 3],
    },
    index,
  );
  // The part of it that is still the river, for what stands behind it.
  geometry.userData.over = over;
  geometry.computeVertexNormals();
  const { array } = geometry.attributes.normal;
  // Whichever way its faces wind, its water faces up.
  for (let i = 0; i < array.length; i += 3)
    if (array[i + 1] < 0) for (let k = 0; k < 3; k++) array[i + k] *= -1;
  return geometry;
}

const list = (name, values) =>
    `const float ${name}[${values.length}]=float[](${values.map(glsl).join(",")});`,
  // Reading the pictures: (cover, light) of the water at b that left the lip at `left` seconds.
  READ = `uniform sampler2D wFalls;
${list("FLOW_AGE", FORM.ages)}
vec2 flowCell(float c,vec2 p,vec2 dx,vec2 dy){p.x=clamp(p.x,${glsl(0.5 / FORM.cell[0])},${glsl(1 - 0.5 / FORM.cell[0])});const vec2 g=vec2(${glsl(1 / cells)},1.);return textureGrad(wFalls,vec2((c+p.x)*g.x,p.y),dx*g,dy*g).rg;}
float flowStep(float age){float s=0.;for(int i=0;i<${cells - 1};i++)s+=clamp((age-FLOW_AGE[i])/(FLOW_AGE[i+1]-FLOW_AGE[i]),0.,1.);return s;}
vec2 flowWater(float b,float age,float left){
vec2 p=vec2((b-(${glsl(FORM.lo)}))/${glsl(span)},left/${glsl(FORM.loop)}),dx=dFdx(p),dy=dFdy(p);float s=flowStep(age),c=min(floor(s),${glsl(cells - 2)}),k=s-c;
vec2 m=mix(flowCell(c,p,dx,dy),flowCell(c+1.,p,dx,dy),k);m.y=m.y*m.y*1.6;return m;}`,
  // Where the sheet turns its edge to the eye only its densest clumps stay, torn by a noise that falls with it.
  RIM = `float flowRim(vec3 N,vec3 E,float white,float b,float left){float n=seaNoise(vec2(b*.8,left*13.))*.6+seaNoise(vec2(b*2.3+9.,left*34.))*.4-.5;return smoothstep(.02,.42,abs(dot(N,E))+(white-.75)*.34+n*.30*smoothstep(.75,.25,abs(dot(N,E))));}`;

export const wideFallVertex = ({ level }) => `uniform float seaTime;uniform sampler2D wFalls;
attribute vec4 aCourse;attribute float aLight;varying vec3 vSeaW,vN;varying vec4 vSlateClip,vF;varying float vSeaY,vLight;
void main(){
// Broad clumps push the sheet out, so its outline is never a cut edge.
float left=seaTime-aCourse.y-aCourse.z,s=aCourse.y<.3?2.:aCourse.y<.6?3.:4.,g=smoothstep(.10,.55,aCourse.y);
float c=textureLod(wFalls,vec2((s+clamp((aCourse.x-(${glsl(FORM.lo)}))/${glsl(span)},.02,.98))/${glsl(cells)},left/${glsl(FORM.loop)}),4.).r;
vec4 w=modelMatrix*vec4(position+normal*g*(c-.45)*.6*(1.-smoothstep(.6,.88,aCourse.y)),1.);
vSeaW=w.xyz;vN=normal;vF=aCourse;vLight=aLight;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
export const wideFallFragment = ({ pars }) => `${pars}
varying vec3 vN;varying vec4 vF;varying float vLight;
${READ}
${RIM}
void main(){
float age=vF.y,left=seaTime-age-vF.z,b=slateBehindText();vec2 m=flowWater(vF.x,age,left);
// The same water read finer: loose drops and torn edges where the picture runs out of detail.
vec2 d=flowWater(${glsl((FORM.lo + FORM.hi) / 2)}+(abs(fract((vF.x+3.1)*.21)*2.-1.)-.5)*3.6,.46,left*2.63+1.7);
float rim=m.x*(1.-m.x)*4.;m.x=clamp(m.x+(d.x-.45)*.40*rim*smoothstep(.12,.35,age),0.,1.);m.y*=1.+(d.y-.7)*.22;
// The layers behind and before begin where the water has torn; the lip belongs to one skin.
m.x*=mix(smoothstep(.13,.32,age),1.,step(.99,vF.w));
float white=max(m.x-.07,0.)/.93*vF.w*smoothstep(.02+.10*d.x,.24+.10*d.x,age),light=m.y*vLight;
float wide=smoothstep(${glsl(FORM.wet[0])},${glsl(FORM.wet[0] + 1.6)},vF.x)*(1.-smoothstep(${glsl(FORM.wet[1] - 0.9)},${glsl(FORM.wet[1])},vF.x));
float glass=wide*smoothstep(.06,.17,age)*(1.-smoothstep(.14,.38,age))*step(.99,vF.w);
vec3 E=normalize(cameraPosition-vSeaW),N=normalize(vN);if(dot(N,E)<0.)N=-N;white*=flowRim(N,E,white,vF.x,left);
// Between its strands hangs what they shed: a thin, moving veil, so the wall behind is seen as through rain.
// (It hangs in curtains, close here and open there.)
float shed_=.72*smoothstep(.22,.78,seaNoise(vec2(vF.x*2.6+.8*seaNoise(vec2(vF.x*.9,left*1.1)),left*2.3)))+.28*seaNoise(vec2(vF.x*12.,left*5.)),veil_=wide*smoothstep(.16,.34,age)*step(.99,vF.w)*mix(.20,.80,shed_);
float A=max(max(white,glass*.85),veil_);A*=smoothstep(vSeaY-.05,vSeaY+.7,vSeaW.y);
// (From above, Over the fault alone, its left end goes with the lip's water there, which ends over broken stone: film-fault.js.)
A*=1.-coastClouds*(1.-smoothstep(-4.4,-2.8,vF.x+1.2*(shed_-.5)));if(A<.004)discard;
seaSun=seaShadow(vSeaW,N);float on=seaSun;vec3 sun=seaKeyColor*on*.80/SEA_PI;
seaSun=0.;vec3 sky=.80*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));seaSun=on;
// Lit on its face, and through it toward an eye that looks into the sun: thin edges glow.
float l=pow(light,1.7),h=.75/pow(1.5625-1.25*dot(-seaKey,E),1.5);
sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722))),.3);
vec3 c=sun*l*(.58+.22*h*(1.-.5*white))+sky*(.3+.7*l)*.85;
// The clear skin at the lip: dark water with the sky and the low sun on it.
vec3 R=reflect(-E,normalize(N+vec3((m.x-.5)*.6,0.,(d.x-.5)*.6)));R.y=max(R.y,.35);float F=.02+.5*pow(1.-max(dot(N,E),0.),5.);
vec3 clear=vec3(.036,.035,.032)*seaLight(vec3(0.,1.,0.),0.)*1.3+seaEnv(normalize(R),.25)*F*mix(vec3(1.),vec3(.40,.39,.48),coastStudy)+sun*.05*min(h,2.);
clear=mix(clear,(sun*.10*(.6+h)+sky*.17)*(.62+.75*shed_),veil_/max(max(veil_,glass*.85),.01));
c=mix(clear,c,clamp(white/max(A,.01),0.,1.));
float cY=dot(c,vec3(.2126,.7152,.0722));c*=2.2*(1.-exp(-cY/2.2))/max(cY,1e-4);
gl_FragColor=vec4(c,A*(1.-.9*b));}`;

// Cards that stand on the pool along the landing line. aCentre; aCard: half-width, its beat (s),
// its start, mirrored or mist (0).
export function footGeometry(shape = FALLS_FILM) {
  const [splashes, mists] = shape.cards,
    position = [],
    centre = [],
    card = [],
    index = [];
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < splashes + mists; i++) {
    const mist = i < mists,
      k = mist ? i : i - mists,
      b = mix(
        FORM.wet[0] + 0.2,
        FORM.wet[1] - 0.3,
        (k + 0.5 + (random() - 0.5) * 0.7) / (mist ? mists : splashes),
      ),
      much = Math.max(discharge(b) ** 0.3, 0.62),
      [x, , z] = flight(b, FORM.fall),
      out = mist ? 0.2 + random() * 0.9 : (random() - 0.35) * 0.9,
      px = x + FORM.along[0] * out,
      pz = z + FORM.along[1] * out,
      at = [px, 0, pz],
      own = [
        mist ? mix(1.7, 2.9, random()) * mix(0.75, 1, much) : mix(1.6, 3, random()) * much,
        mist ? mix(4.5, 7, random()) : mix(1.4, 1.9, random()),
        random(),
        mist ? 0 : random() < 0.5 ? -1 : 1,
      ];
    for (let n = 0; n < 4; n++) {
      position.push(n & 1 ? 1 : -1, n >> 1, 0);
      centre.push(...at);
      card.push(...own);
    }
    index.push(...[0, 1, 2, 1, 3, 2].map((n) => i * 4 + n));
  }
  return made({ position: [position, 3], aCentre: [centre, 3], aCard: [card, 4] }, index);
}
export const footVertex = ({ level }, pool) => `uniform float seaTime;
${pool}
attribute vec3 aCentre;attribute vec4 aCard;varying vec3 vSeaW,vAt;varying vec4 vSlateClip,vCard;varying float vSeaY;
void main(){
float mist=step(abs(aCard.w),.5),k=fract(seaTime/aCard.y+aCard.z),w=aCard.x*mix(1.,.65+.75*k,mist);
vec3 r=normalize(vec3(viewMatrix[0].x,0.,viewMatrix[2].x)+1e-6),at=vec3(aCentre.x,${glsl(level)}+poolAt(aCentre.xz),aCentre.z),p=at+r*position.x*w+vec3(0.,(position.y*2.-mist*.55)*w*mix(1.,.8,mist),0.);
p+=mist*${vec([FORM.along[0], 0.35, FORM.along[1]])}*(k*2.1);
vec4 q=modelMatrix*vec4(p,1.);vSeaW=q.xyz;vAt=vec3(position.xy,k);vCard=aCard;vSeaY=modelMatrix[3].y+at.y;
gl_Position=projectionMatrix*viewMatrix*q;vSlateClip=gl_Position;}`;
export const footFragment = ({ pars }) => `${pars}
uniform sampler2D wSplash;varying vec3 vAt;varying vec4 vCard;
void main(){
vec3 v=vAt;vec2 q=vec2(v.x*.5*(vCard.w<0.?-1.:1.)+.5,1.-v.y),dx=dFdx(q)*vec2(.125,.25)*2.4,dy=dFdy(q)*vec2(.125,.25)*2.4,m=vec2(0.);
bool mist=abs(vCard.w)<.5;
if(mist){float r=length(vec2(v.x,(v.y-.42)*1.75)),t=seaTime,z=vCard.z;
float n=.5*seaNoise(v.xy*vec2(1.5,2.)+z*31.+vec2(0.,-t*.25))+.3*seaNoise(v.xy*vec2(3.6,4.4)+z*57.+vec2(t*.2,-t*.5))+.2*seaNoise(v.xy*vec2(8.,9.)+z*11.-vec2(0.,t*.8));
m=vec2(smoothstep(1.,.1,r)*smoothstep(.34,.9,n)*sin(3.14159*v.z)*.34,.80);
}else{float k=min(v.z*vCard.y*24.,31.999),j=floor(k),e=k-j;q=clamp(q,.01,.99);
for(int i=0;i<2;i++){float c=min(j+float(i),31.);m+=textureGrad(wSplash,(vec2(mod(c,8.),floor(c/8.))+q)/vec2(8.,4.),dx,dy).rg*(i==0?1.-e:e);}
m.x*=step(v.z*vCard.y,31./24.)*smoothstep(0.,.12,v.y-.07*seaNoise(vec2(v.x*4.,vCard.z*37.)));m.y=min(m.y*m.y*1.6,.72);}
float A=m.x*smoothstep(.02,.75,vSeaW.y-vSeaY),b=slateBehindText();if(A<.004)discard;
vec3 E=normalize(cameraPosition-vSeaW);seaSun=seaShadow(vSeaW,vec3(0.,1.,0.));float on=seaSun,l=pow(m.y,1.7);
seaSun=0.;vec3 sky=.8*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722))),.3);seaSun=on;
float h=.75/pow(1.5625-1.25*dot(-seaKey,E),1.5);
vec3 c=seaKeyColor*on*.80/SEA_PI*l*(.58+.22*h*(1.-.5*m.x))+sky*(.3+.7*l)*.85;
gl_FragColor=vec4(c,min(A,1.)*(1.-.9*b));}`;

// For the sea's own shader: the white water the falls make at p (world x, z), how much its rings
// tilt the surface, and the way they do (the churn runs out that way).
const LAND = Array.from({ length: 9 }, (_, i) => {
  const b = mix(FORM.wet[0] + 0.1, FORM.wet[1] - 0.1, i / 8);
  return [...drift(b, FORM.fall), Math.max(discharge(b) ** 0.35, 0.7)];
});
// The line it lands on, end to end, for the drops that leap from it: [x, z, how much water lands], and
// the way it heads.
export const landingLeap = (count) => ({
  line: Array.from({ length: count }, (_, i) => {
    const b = mix(FORM.wet[0] + 0.1, FORM.wet[1] - 0.1, i / (count - 1)),
      [x, , z] = flight(b, FORM.fall - 0.07);
    return [x, z, Math.max(discharge(b) ** 0.35, 0.6), 0];
  }),
  out: FORM.along,
});
export const landingGlsl = `const vec3 LAND[9]=vec3[](${LAND.map(vec).join(",")});
vec4 flowLanding(vec2 xz,float t){vec2 d=xz-${vec(FORM.lip)},A=${vec(FORM.across)},S=${vec(FORM.along)},p=vec2(dot(d,A),dot(d,S)),g=vec2(0.);float r=99.,q=0.,sum=0.;
if(dot(p-vec2(0.,5.),p-vec2(0.,5.))>225.)return vec4(0.);
for(int i=0;i<8;i++){vec2 e=LAND[i+1].xy-LAND[i].xy,o=p-LAND[i].xy;float k=clamp(dot(o,e)/dot(e,e),0.,1.),l=length(o-e*k);r=min(r,l);float c=1./(l*l*l+.03);sum+=c;g+=c*(o-e*k)/max(l,.5);q+=c*mix(LAND[i].z,LAND[i+1].z,k);}g/=sum*max(length(g/sum),.35);q/=sum;
// Under the water's end it is solid froth; from there the churn runs out over some eight feet and thins to lace.
float seaward=smoothstep(-.9,.5,g.y),white=q*(.66*exp(-r*.34)*mix(.55,1.,seaward));white=max(white,.93*exp(-r*r*.42));
// Rings: two trains that run out at 3 to 5 ft/s, broken along their length; foam gathers on their crests.
float a=atan(g.x,g.y)*3.,w=r+.22*sin(a+t*.9)+.13*sin(a*2.7-t*1.3),near=smoothstep(.9,2.2,r)*exp(-r*.20)*q,s1=sin(w*3.6-t*7.),s2=sin(w*6.1-t*10.+a),rings=(s1*.62+s2*.38)*near;
white+=.24*near*smoothstep(.25,.95,s1*.7+s2*.3)*(.6+.4*sin(a*1.9+w));return vec4(clamp(white,0.,1.)*smoothstep(.05,.20,white),rings*.30,g.x*A+g.y*S);}`;

// The stone the falls keep wet: darker, with a dull shine. Laid over the cliff's own points.
export const wetStoneVertex = ({
  level,
}) => `varying vec3 vSeaW;varying vec4 vSlateClip;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.));vSlateClip=gl_Position;}`;
export const wetStoneFragment = ({ pars }, pool) => `${pars}
${pool}
void main(){
vec2 d=vSeaW.xz-${vec(FORM.lip)};float a0=dot(d,${vec(FORM.across)}),y=vSeaW.y+7.5,l=smoothstep(-.5,-12.,y),a=a0;
float t0=dot(d,${vec(FORM.along)});if(abs(a0)>9.||t0>9.||t0<-22.||y>2.2)discard;
a+=.35*sin(a*2.3+y*.9)*sin(y*1.7+a)+.2*sin(y*4.1+a*5.);
float back=dot(d,${vec(FORM.along)})-.85*a0,wet=(1.-smoothstep(-.4,2.6,back+.9*(seaNoise(vec2(a0*1.1,y*.7))-.5)))*smoothstep(-5.2-1.5*l,-3.9-1.3*l,a)*(1.-smoothstep(3.6+.8*l,4.6+1.2*l,a))*(1.-smoothstep(.35,.75,y));
// The river keeps its own rock banks wet too: dark at the water, drying up and away from it along no even line.
float shore_=abs(a0+.05*min(t0+4.,0.))-3.7+1.5*(seaNoise(vSeaW.xz*.8)-.5)+.8*(seaNoise(vSeaW.xz*2.7+5.)-.5),banks=(1.-smoothstep(-.2,2.1,shore_))*(1.-smoothstep(.5,1.9,y+.5*(seaNoise(vSeaW.xz*1.6+3.)-.5)))*smoothstep(-.6,.1,y)*(1.-smoothstep(-1.5,.5,t0));wet=max(wet,banks);
// (Behind the thin strands it runs with water: darkest in streaks down its face.)
float A=wet*mix(.70+.18*smoothstep(.30,.65,seaNoise(vec2(a0*2.7+.4*seaNoise(vSeaW.xz*2.),y*.33+7.))),.58,smoothstep(0.,.3,banks)),b=slateBehindText();if(A<.004&&y>-9.)discard;
vec3 E=normalize(cameraPosition-vSeaW),n=normalize(cross(dFdx(vSeaW),dFdy(vSeaW)));if(dot(n,E)<0.)n=-n;
seaSun=seaShadow(vSeaW,n);vec3 R=reflect(-E,n);R.y=max(R.y,.05);
vec3 skin=seaEnv(normalize(R),.35)*(.03+.5*pow(1.-max(dot(n,E),0.),5.))*wet+min(seaGGX(n,E,.3,.02),vec3(.5))*wet*.4;
// (Along the river it is seen from low down: there its broad faces would shine like glass, so only damp grain does.)
// (On the wall too it lies in runs and on grain: evenly laid, each flat of the cliff's mesh would show as a pane.)
{vec2 g=vec2(a0+.7*t0,y);float grain=seaNoise(vec2(g.x*2.3+.6*seaNoise(g*1.3),g.y*.55))*(.25+1.1*seaNoise(g*vec2(17.,9.)));skin=mix(skin,vec3(dot(skin,vec3(.2126,.7152,.0722)))*vec3(1.12,1.,.86),.5);skin*=mix(.12+.75*grain*grain,.10+.30*seaNoise(vSeaW.xz*5.3+y*4.)*seaNoise(vSeaW.xz*13.),smoothstep(0.,.3,banks));}
vec3 c=skin/max(A,.05);
// Where the pool beats against it the froth climbs a little and drains again, never in one line.
float up=vSeaW.y-vSeaY-poolAt(vSeaW.xz+${vec(FORM.along)}*1.6),lick=seaNoise(vec2(a0*1.3+4.,seaTime*.45))*.6+seaNoise(vec2(a0*4.1,y*2.+seaTime*.7))*.4;
float froth=(1.-smoothstep(.05,.12+.85*lick*lick,up))*smoothstep(.42,.70,seaNoise(vec2(a0*3.1,y*4.-seaTime*.3))*.45+seaNoise(vec2(a0*9.,y*11.))*.3+seaNoise(vec2(a0*23.,y*27.))*.25)*smoothstep(-5.8,-4.6,a0)*(1.-smoothstep(4.6,6.,a0));
if(froth>0.){vec3 light=seaLight(normalize(n+vec3(0.,1.,0.)),babelFlash.x*(1.-b))*vec3(.40,.38,.35);froth*=.5*(1.-smoothstep(.1,.9,up));c=mix(c*A/max(A+froth*(1.-A),1e-3),light,froth/max(A+froth*(1.-A),1e-3));A+=froth*(1.-A);}
gl_FragColor=vec4(c,A*(1.-.9*b));}`;
