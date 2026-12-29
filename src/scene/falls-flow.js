import { BufferAttribute, BufferGeometry } from "three";

// The falls: one body of water that leaves the river over its whole slanted lip (the owner's
// lines of 2026-12-24), thick at the middle, thinning to strands and drops at its sides. This
// file holds its form and its GLSL; ocean.js gives it the coast's light. The picture of the
// water (coast-water.js `flow`) is laid out by b, feet along the falling sheet, and by the
// moment each drop left the lip, so the water stretches as it speeds up and never slides.
//
// Feet and world axes, y over the still sea. a: feet across the flow from the river's middle
// (+ the left bank); t: feet along the flow past `lip`.
export const FORM = Object.freeze({
  lip: [78.995, 80.481],
  across: [-0.741, 0.671],
  along: [0.671, 0.741],
  // The river's surface at the brink over the still sea, the pool's, the speed (ft/s) at which
  // the water already sinks at the lip, and the seconds it falls.
  top: 12.48,
  pool: 0.9,
  g: 32.2,
  sag: 0.9,
  fall: 0.8476,
  // b's reach, and of it what carries water; the picture's loop (s) and the ages of its columns.
  lo: -7.677820958928402,
  hi: 4.933578291812149,
  wet: [-6.778, 4.234],
  loop: 5.12,
  ages: [0.04, 0.15, 0.28, 0.43, 0.62, 0.848],
  // b evenly from lo to hi: the place on the lip it left (a), where the lip lies there along
  // the flow (t), how deep the water is there, how fast it leaves and how fast it drifts across.
  from: [
    -4.424, -4.28, -4.136, -3.99, -3.839, -3.689, -3.571, -3.468, -3.376, -3.291, -3.213, -3.141,
    -3.068, -2.994, -2.918, -2.84, -2.763, -2.686, -2.609, -2.532, -2.455, -2.377, -2.299, -2.217,
    -2.13, -2.034, -1.929, -1.81, -1.676, -1.538, -1.398, -1.256, -1.109, -0.957, -0.801, -0.641,
    -0.479, -0.318, -0.156, 0.006, 0.167, 0.329, 0.489, 0.65, 0.809, 0.968, 1.127, 1.284, 1.441,
    1.597, 1.755, 1.914, 2.073, 2.227, 2.381, 2.538, 2.699, 2.834, 2.945, 3.052, 3.155, 3.255,
    3.356, 3.48, 3.611,
  ],
  brink: [
    -3.246, -3.11, -2.977, -2.846, -2.71, -2.58, -2.478, -2.392, -2.316, -2.248, -2.185, -2.128,
    -2.07, -2.011, -1.954, -1.893, -1.835, -1.78, -1.723, -1.668, -1.613, -1.559, -1.504, -1.447,
    -1.386, -1.321, -1.25, -1.172, -1.083, -0.996, -0.904, -0.814, -0.721, -0.624, -0.521, -0.418,
    -0.313, -0.206, -0.094, 0.014, 0.129, 0.245, 0.362, 0.485, 0.611, 0.736, 0.866, 1.001, 1.137,
    1.273, 1.415, 1.564, 1.716, 1.864, 2.016, 2.173, 2.339, 2.483, 2.6, 2.712, 2.825, 2.931, 3.042,
    3.183, 3.327,
  ],
  depth: [
    0, 0, 0, 0, 0, 0, 0, 0.031, 0.065, 0.095, 0.123, 0.149, 0.175, 0.204, 0.246, 0.289, 0.333,
    0.376, 0.419, 0.462, 0.518, 0.584, 0.649, 0.718, 0.791, 0.871, 0.954, 1.044, 1.147, 1.251,
    1.337, 1.417, 1.499, 1.574, 1.628, 1.682, 1.737, 1.792, 1.847, 1.898, 1.855, 1.811, 1.768,
    1.725, 1.682, 1.639, 1.529, 1.403, 1.277, 1.148, 1.016, 0.882, 0.747, 0.615, 0.483, 0.362,
    0.284, 0.22, 0.166, 0.095, 0.006, 0, 0, 0, 0,
  ],
  speed: [
    1.221, 1.221, 1.221, 1.221, 1.221, 1.221, 1.221, 1.221, 1.66, 2.015, 2.292, 2.522, 2.733, 2.944,
    3.238, 3.51, 3.765, 4.001, 4.223, 4.436, 4.698, 4.985, 5.258, 5.529, 5.804, 6.082, 6.114, 6.148,
    6.184, 6.218, 6.25, 6.279, 6.305, 6.33, 6.351, 6.368, 6.382, 6.392, 6.398, 6.4, 6.398, 6.392,
    6.382, 6.368, 6.35, 6.328, 6.303, 6.273, 6.24, 6.204, 6.163, 6.119, 5.641, 5.117, 4.533, 3.925,
    3.48, 3.058, 2.661, 2.012, 1.221, 1.221, 1.221, 1.221, 1.221,
  ],
  turn: [
    -0.65, -0.65, -0.65, -0.65, -0.65, -0.66, -0.725, -0.805, -0.878, -0.928, -0.95, -0.95, -0.95,
    -0.95, -0.95, -0.95, -0.95, -0.95, -0.95, -0.95, -0.95, -0.95, -0.95, -0.946, -0.934, -0.912,
    -0.881, -0.837, -0.782, -0.723, -0.666, -0.614, -0.574, -0.552, -0.55, -0.55, -0.55, -0.55,
    -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55,
    -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55, -0.55,
    -0.55,
  ],
});

export const FLOW = Object.freeze({
  // Its two skins, back to front: share of the launch speed, when their water left (s), cover, light.
  skins: Object.freeze([Object.freeze([0.84, 2.31, 0.85, 0.55]), Object.freeze([1, 0, 1, 1])]),
  grid: Object.freeze([28, 22]),
  // The river's last run to the lip: points across, points along.
  run: Object.freeze([28, 10]),
  // What stands where it lands: mist, thrown water, low froth, loose drops beside the sheet.
  cards: Object.freeze({
    high: Object.freeze([6, 10, 10, 5]),
    balanced: Object.freeze([5, 8, 8, 4]),
  }),
  // The same water read finer where the picture runs out of points: how much it moves the
  // cover and the light, and how it lies (b across, the seconds since the lip along).
  finer: Object.freeze([0.5, 0.25, 1.15]),
});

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
// The water at b, `age` seconds after the lip: [a, t], then in the world, y over the still sea.
// push: a skin's share of the launch speed.
const drift = (b, age, push = 1) => [
  table(FORM.from, b) + table(FORM.turn, b) * age,
  table(FORM.brink, b) + table(FORM.speed, b) * push * age,
];
export const flight = (b, age, push = 1) =>
  toWorld(...drift(b, age, push), FORM.top - FORM.sag * age - 0.5 * FORM.g * age * age);
// How much water passes at b, 0 to 1: how much spray and foam belong to it.
export const discharge = (b) =>
  b > FORM.wet[0] && b < FORM.wet[1]
    ? Math.min((table(FORM.depth, b) * table(FORM.speed, b)) / 11, 1)
    : 0;
// The line it lands on, end to end, feet along the flow's own axes and how much lands there.
const LAND = Array.from({ length: 9 }, (_, i) => {
  const b = mix(FORM.wet[0] + 0.1, FORM.wet[1] - 0.1, i / 8);
  return [...drift(b, FORM.fall), Math.max(discharge(b) ** 0.35, 0.7)];
});

const made = (attributes, index) => {
  const geometry = new BufferGeometry();
  for (const [name, [data, size]] of Object.entries(attributes))
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  return geometry;
};

// The falling water in one mesh, its skins back to front, heights from the still sea at `sea`.
// aCourse: b, the seconds since the lip, the skin's place in time, its cover; aLight: its light.
export function fallsFlowGeometry(sea = 0, { skins, grid } = FLOW) {
  const [columns, rows] = grid,
    position = [],
    normal = [],
    course = [],
    light = [],
    index = [];
  for (const [push, when, cover, lit] of skins) {
    const base = position.length / 3,
      points = [],
      // Rows crowd toward the lip, where the path bends most; the last lie under the pool.
      age = (j) => (FORM.fall + 0.035) * (0.45 * (j / rows) + 0.55 * (j / rows) ** 2),
      b = (i) => mix(FORM.lo, FORM.hi, i / columns),
      get = (i, j) =>
        points[Math.min(Math.max(i, 0), columns) * (rows + 1) + Math.min(Math.max(j, 0), rows)];
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= rows; j++) points.push(flight(b(i), age(j), push));
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= rows; j++) {
        const u = get(i + 1, j).map((v, k) => v - get(i - 1, j)[k]),
          w = get(i, j + 1).map((v, k) => v - get(i, j - 1)[k]),
          c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
          out = c[0] * FORM.along[0] + c[2] * FORM.along[1] + c[1] * 0.2 < 0 ? -1 : 1,
          l = Math.hypot(...c) || 1,
          [x, y, z] = get(i, j);
        position.push(x, y + sea, z);
        normal.push(...c.map((v) => (v * out) / l));
        course.push(b(i), age(j), when, cover);
        light.push(lit);
        if (i === columns || j === rows) continue;
        const a = base + i * (rows + 1) + j,
          d = a + rows + 1;
        index.push(a, d, d + 1, a, d + 1, a + 1);
      }
  }
  return made(
    { position: [position, 3], normal: [normal, 3], aCourse: [course, 4], aLight: [light, 1] },
    index,
  );
}

// The river's last feet, from the ground's own last row on the shelf (`start(w)`: x, y, z at w,
// -1 to 1 across the river) to the slanted lip: its streams swing round toward it, each keeping
// its place across the river, and the surface draws down. aCourse: b and how far along, 0 to 1.
export function fallsRunGeometry(start, sea = 0, { run } = FLOW) {
  const [columns, rows] = run,
    position = [],
    course = [],
    index = [];
  // The river's own across runs the other way to the lip's where its bank does.
  const [left, right] = [start(-1), start(1)],
    flip =
      (right[0] - left[0]) * FORM.across[0] + (right[2] - left[2]) * FORM.across[1] < 0 ? -1 : 1;
  for (let i = 0; i <= columns; i++) {
    const u = i / columns,
      b = mix(FORM.lo, FORM.hi, u),
      from = start((2 * u - 1) * flip),
      lip = flight(b, 0);
    lip[1] += sea;
    for (let j = 0; j <= rows; j++) {
      const k = j / rows;
      position.push(...from.map((v, axis) => mix(v, lip[axis], axis === 1 ? k * k : k)));
      course.push(b, k);
      if (i === columns || j === rows) continue;
      const at = i * (rows + 1) + j,
        next = at + rows + 1;
      index.push(at, next, at + 1, at + 1, next, next + 1);
    }
  }
  const geometry = made({ position: [position, 3], aCourse: [course, 2] }, index);
  geometry.computeVertexNormals();
  return geometry;
}

// Cards that stand on the pool along the landing line. aCentre; aCard: half-width, its beat (s),
// its start, its kind (0 mist, 1 thrown water, 2 low froth, 3 loose drops; minus: mirrored).
// The thin right side gets more of them, not fewer: strands that fall twelve feet still burst.
export function fallsFootGeometry(tier = "high", { cards } = FLOW) {
  const position = [],
    centre = [],
    card = [],
    index = [];
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  (cards[tier] ?? cards.balanced).forEach((count, kind) => {
    for (let i = 0; i < count; i++) {
      let at, own;
      if (kind === 3) {
        // By turns at the sheet's thin right edge and seaward of its left one.
        const right = i % 3 < 2,
          b = right ? mix(FORM.wet[0] - 0.2, -4.2, random()) : mix(0.4, 2.2, random()),
          [x, , z] = flight(b, 0.6),
          out = right ? random() * 0.6 - 0.2 : random() * 0.3;
        at = [x + FORM.along[0] * out, 0, z + FORM.along[1] * out];
        own = [mix(0.7, 1.1, random()), 1, random(), right ? 3 : -3];
      } else {
        const u = Math.min(Math.max((i + 0.5 + (random() - 0.5) * 0.6) / count, 0), 1) ** 1.18,
          b = mix(FORM.wet[0] + 0.35, FORM.wet[1] - 0.35, u),
          much = Math.max(discharge(b) ** 0.3, 0.62),
          [x, , z] = flight(b, FORM.fall),
          out = [0.2 + random() * 1.1, (random() - 0.3) * 0.7, (random() - 0.35) * 0.9][kind],
          side = random() < 0.5 ? -1 : 1;
        at = [x + FORM.along[0] * out, 0, z + FORM.along[1] * out];
        own = [
          [mix(2, 3.2, random()), mix(1.7, 2.5, random()), mix(1.5, 2.9, random())][kind] * much,
          [mix(4.5, 7, random()), mix(1.35, 1.6, random()), mix(1.4, 1.9, random())][kind],
          random(),
          [0, 2 * side, side][kind],
        ];
      }
      const base = position.length / 3;
      for (let n = 0; n < 4; n++) {
        position.push(n & 1 ? 1 : -1, n >> 1, 0);
        centre.push(...at);
        card.push(...own);
      }
      index.push(...[0, 1, 2, 1, 3, 2].map((n) => base + n));
    }
  });
  return made({ position: [position, 3], aCentre: [centre, 3], aCard: [card, 4] }, index);
}

const f = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6))),
  vec = (list) => `vec${list.length}(${list.map(f).join(",")})`;

// Reading the picture: (cover, light) of the water at b that left the lip at `left` seconds.
// texels: how many lie across one of its columns. Needs seaNoise().
const flowRead = (texels) => `uniform sampler2D waterFlow;
const float FLOW_AGE[${cells}]=float[](${FORM.ages.map(f).join(",")});
vec2 flowCell(float c,vec2 p,vec2 dx,vec2 dy){p.x=clamp(p.x,${f(0.5 / texels)},${f(1 - 0.5 / texels)});vec2 g=vec2(${f(1 / cells)},1.);return textureGrad(waterFlow,vec2((c+p.x)*g.x,p.y),dx*g,dy*g).rg;}
float flowStep(float age){float s=0.;for(int i=0;i<${cells - 1};i++)s+=clamp((age-FLOW_AGE[i])/(FLOW_AGE[i+1]-FLOW_AGE[i]),0.,1.);return s;}
vec2 flowWater(float b,float age,float left){
vec2 p=vec2((b-(${f(FORM.lo)}))/${f(span)},left/${f(FORM.loop)}),dx=dFdx(p),dy=dFdy(p);float s=flowStep(age),c=min(floor(s),${f(cells - 2)}),k=s-c;
vec2 m=mix(flowCell(c,p,dx,dy),flowCell(c+1.,p,dx,dy),k);m.y=m.y*m.y*1.6;return m;}`;

// Broad clumps push the sheet out, so its outline is never a cut edge.
export const flowVertexGlsl = `uniform sampler2D waterFlow;
vec3 flowSwell(vec3 p,vec3 n,vec4 course,float t){
float left=t-course.y-course.z,s=course.y<.28?2.:course.y<.6?3.:4.,g=smoothstep(.10,.55,course.y);
float c=textureLod(waterFlow,vec2((s+clamp((course.x-(${f(FORM.lo)}))/${f(span)},.02,.98))/${f(cells)},left/${f(FORM.loop)}),4.).r;return p+n*g*(c-.45)*.6*(1.-smoothstep(.6,.86,course.y));}`;

// One fragment of the fall. white: covering white water; light: how much of the sun it holds;
// glass: clear water, near full at the lip and a thin veil between the strands below. rise: feet
// down to the pool: over the last foot the water loses its shape and sinks into the splash.
export const flowGlsl = (texels, { finer } = FLOW) => `${flowRead(texels)}
struct Flow{float white,light,glass;};
Flow flowAt(vec4 course,float shade,float t,float rise){
Flow o;float b=course.x,age=course.y,left=t-age-course.z;vec2 m=flowWater(b,age,left);
vec2 d=flowWater(${f((FORM.lo + FORM.hi) / 2)}+(abs(fract((b+3.1)*.21)*2.-1.)-.5)*3.6,.43,left*${f(finer[2])}+1.7);float rim=m.x*(1.-m.x)*4.;m.x=clamp(m.x+(d.x-.45)*${f(finer[0])}*rim*smoothstep(.12,.35,age),0.,1.);m.y*=1.+(d.y-.7)*${f(finer[1])};
// The skin behind begins where the water has torn; the lip belongs to one.
float front=step(abs(course.z),.001);m.x*=mix(smoothstep(.13,.32,age),1.,front);
o.white=max(m.x-.05,0.)/.95*course.w;o.light=m.y*shade;
float wide=smoothstep(${f(FORM.wet[0] + 0.3)},${f(FORM.wet[0] + 1.9)},b)*(1.-smoothstep(${f(FORM.wet[1] - 0.9)},${f(FORM.wet[1] - 0.05)},b));
o.glass=wide*mix(1.,.20*(.4+m.x),smoothstep(.16,.42,age))*front;
float low=smoothstep(-.12,.75+.6*(m.x-.5),rise);o.white*=low;o.glass*=low;return o;}
// Where the sheet turns its edge to the eye only its densest clumps stay, torn by a noise that
// falls with it, so it never ends in one clean cut.
float flowRim(vec3 N,vec3 E,float white,float b,float left){float a=abs(dot(N,E)),n=seaNoise(vec2(b*.8,left*13.))*.6+seaNoise(vec2(b*2.3+9.,left*34.))*.4-.5;return smoothstep(.02,.42,a*.86+(white-.75)*.34+n*.95*smoothstep(.75,.25,a));}`;

// The clear skin's rippled normal at b, `left` seconds: its ripples lie along the flow, and run
// on over the lip from the river above it.
export const flowSkinGlsl = `vec3 flowSkinNormal(vec3 N,float b,float left){vec2 q=vec2(b*2.1,left*1.5),r=vec2(b*6.3,left*4.6);const float e=.18;
float g=(seaNoise(q+vec2(e,0.))-seaNoise(q-vec2(e,0.)))+(seaNoise(r+vec2(e,0.))-seaNoise(r-vec2(e,0.)))*.55,h=seaNoise(q*vec2(1.3,2.2)+7.)-.5;
return normalize(N+${vec([FORM.across[0], 0, FORM.across[1]])}*g*.85+${vec([FORM.along[0], 0, FORM.along[1]])}*h*.28);}`;

// A card's corner in the world (right: the camera's own; level: the pool's height; v: the place
// on the card and in its beat). Loose drops fall along the water's own path, so their card leans
// the way that path does as the eye sees it.
export const footVertexGlsl = `vec3 footAt(vec3 centre,vec4 card,vec2 corner,vec3 right,float level,float t,out vec3 v){centre.y=level;
float kind=abs(card.w),mist=step(kind,.5),k=fract(t/card.y+card.z);v=vec3(corner,k);vec3 r=normalize(vec3(right.x,0.,right.z)+1e-6);
float w=card.x*mix(1.,.65+.75*k,mist);vec3 p=centre+r*corner.x*w+vec3(0.,(corner.y*2.-mist*.55)*w*mix(mix(1.,.42,step(1.5,kind)),.62,mist),0.);
if(kind>2.5){p.y=centre.y+corner.y*10.5;p+=${vec([FORM.along[0], 0, FORM.along[1]])}*(corner.y>.5?-2.6:1.4)+${vec([FORM.across[0], 0, FORM.across[1]])}*(corner.y>.5?.45:-.25);}
return p+mist*${vec([FORM.along[0], 0.35, FORM.along[1]])}*(k*1.6);}`;
// x: cover, y: light. The splash: 8 by 4 pictures, 24 a second. Needs seaHash() and seaNoise().
export const footGlsl = `uniform sampler2D waterFoot;
vec2 footLook(vec4 card,vec3 v,float t){
vec2 look=vec2(0.),q=vec2(v.x*.5*(card.w<0.?-1.:1.)+.5,1.-v.y),dx=dFdx(q)*vec2(.125,.25),dy=dFdy(q)*vec2(.125,.25);
if(abs(card.w)>2.5){float z=floor(card.z*997.+.5),y=max((1.-v.y)*10.5+1.2,.01),age=sqrt(y/16.1),V=32.2*age;vec2 c=vec2(v.x*card.x/.17,(t-age+z*.37)/.055),i=floor(c),e=c-i,s=vec2(seaHash(i+z),seaHash(i+z*1.7+31.));
float r=.008+.026*s.x*s.y*s.y,slant=(seaHash(i+3.3+z)-.5)*.5;vec2 o=(e-.25-.5*s)*vec2(.17,.055*V);o.x+=o.y*slant;float m=smoothstep(1.25,.45,length(o/vec2(r,r+V*mix(.0025,.006,s.y))))*step(seaHash(i+7.7+z*2.3),.30*(1.-v.x*v.x));
look=vec2(m*smoothstep(0.,.25,1.-v.y)*smoothstep(0.,.06,v.y)*.6*mix(.45,1.,s.x),.7);}
else if(abs(card.w)<.5){float r=length(vec2(v.x,(v.y-.42)*1.75)),n=.5*seaNoise(v.xy*vec2(1.5,2.)+card.z*31.+vec2(0.,-t*.25))+.3*seaNoise(v.xy*vec2(3.6,4.4)+card.z*57.+vec2(t*.2,-t*.5))+.2*seaNoise(v.xy*vec2(8.,9.)+card.z*11.-vec2(0.,t*.8));
look=vec2(smoothstep(1.,.15,r)*smoothstep(.28,.85,n)*sin(3.14159*v.z)*.62,.85);}
else{float k=min(v.z*card.y*24.,31.999),j=floor(k),e=k-j;vec2 m=vec2(0.);q=clamp(q,.01,.99);
for(int i=0;i<2;i++){float c=min(j+float(i),31.);m+=textureGrad(waterFoot,(vec2(mod(c,8.),floor(c/8.))+q)/vec2(8.,4.),dx,dy).rg*(i==0?1.-e:e);}
m.x*=step(v.z*card.y,31./24.)*smoothstep(0.,.12,v.y-.07*seaNoise(vec2(v.x*4.,card.z*37.)));look=vec2(min(m.x*1.45,1.),m.y*m.y*1.7);}
return look;}`;

// The light of falling white water (cover `white`, the sun it holds `light`): on its face and
// through it, glowing toward an eye that looks into the sun. sun, sky: what reaches it.
export const flowShadeGlsl = `vec3 flowShade(float white,float light,vec3 sun,vec3 sky,vec3 E){float l=pow(light,1.7),h=.75/pow(1.5625-1.25*dot(-seaKey,E),1.5);
sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722))),.3);return sun*l*(.58+.22*h*(1.-.5*white))+sky*(.3+.7*l)*.85;}`;

// The pool: the white water the falls make at xz (x), how much its rings tilt the surface (y) and
// the way they do (zw; times 3, the way the churn runs out, feet a second).
export const landingGlsl = `const vec3 LAND[9]=vec3[](${LAND.map(vec).join(",")});
vec4 flowLanding(vec2 xz,float t){vec2 d=xz-${vec(FORM.lip)},A=${vec(FORM.across)},S=${vec(FORM.along)},p=vec2(dot(d,A),dot(d,S)),g=vec2(0.);float r=99.,q=0.,sum=0.;
if(dot(p-vec2(0.,5.),p-vec2(0.,5.))>225.)return vec4(0.);
for(int i=0;i<8;i++){vec2 e=LAND[i+1].xy-LAND[i].xy,o=p-LAND[i].xy;float k=clamp(dot(o,e)/dot(e,e),0.,1.),l=length(o-e*k);r=min(r,l);float c=1./(l*l*l+.03);sum+=c;g+=c*(o-e*k)/max(l,.5);q+=c*mix(LAND[i].z,LAND[i+1].z,k);}g/=sum*max(length(g/sum),.35);q/=sum;
// Under the water's end it is solid froth; from there the churn runs out over some eight feet and thins to lace.
float seaward=smoothstep(-.9,.5,g.y),white=q*(.90*exp(-r*.24)*mix(.6,1.,seaward));white=max(white,.97*exp(-r*r*.16));
// Rings: two trains that run out at 3 to 5 ft/s, broken along their length; foam gathers on their crests.
float a=atan(g.x,g.y)*3.,w=r+.22*sin(a+t*.9)+.13*sin(a*2.7-t*1.3),near=smoothstep(.9,2.2,r)*exp(-r*.20)*q,s1=sin(w*3.6-t*7.),s2=sin(w*6.1-t*10.+a),rings=(s1*.62+s2*.38)*near;
white+=.24*near*smoothstep(.25,.95,s1*.7+s2*.3)*(.6+.4*sin(a*1.9+w));return vec4(clamp(white,0.,1.)*smoothstep(.05,.20,white),rings*.30,g.x*A+g.y*S);}`;

// How wet the falls keep stone and sand at world p, h over the still sea, 0 to 1.
export const wetStoneGlsl = `float flowWet(vec2 xz,float h){vec2 d=xz-${vec(FORM.lip)};float a=dot(d,${vec(FORM.across)}),y=h-12.,l=smoothstep(-.5,-12.,y);
a+=.35*sin(a*2.3+y*.9)*sin(y*1.7+a)+.2*sin(y*4.1+a*5.);return (1.-smoothstep(1.2+7.*l*l,2.4+8.5*l*l,dot(d,${vec(FORM.along)})-.85*a))*smoothstep(-5.2-1.5*l,-3.9-1.3*l,a)*(1.-smoothstep(3.6+.8*l,4.6+1.2*l,a))*(1.-smoothstep(.35,.75,y));}`;
