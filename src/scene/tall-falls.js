import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Group,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector3,
  Vector4,
  ZeroFactor,
} from "three";
import { COLUMNS, FALL, RIVER_FIELDS, ageAt } from "./tall-falls-form.js";

// The falls: a river that goes over an 82 ft wall into the sea, seen from one still lens. The stone is
// a picture of the wall itself, lit offline without its water (Assets/Film standard 20261222/film/tall-falls);
// all the water is live. Nothing here takes the scene's lights: the picture holds them, as the shot's
// own low sun (ocean.js COAST_SHOTS) and the sky opposite it.
//
//   the stone and the sea   one plane before the lens: the picture, and the sea met by each pixel's ray
//   the river               its solved skin (depth, flow, broken water) over the picture's own bed
//   the fall                sheets by place on the brink and the moment the water left it, so what falls
//                           stretches, thins and breaks as falling water does
//   the landing             water thrown up, and mist that drifts off with the breeze

// White water in the sun and under the sky, the sky overhead and toward the evening, and the air's light.
const LIGHT_GLSL = `
const vec3 SUN = vec3(10.19, 7.13, 4.07), SKY = vec3(1.05, 1.0, 1.32), AIR = vec3(.60, .42, .40);
const vec3 SUN_AT = vec3(.9484, .2295, .2142);
vec3 unpackLight(vec3 s) { s *= s; return .35 * s / (1.004 - s); }
vec3 skyAt(vec3 d) {
  float y = max(d.y, 0.), side = .5 + .5 * dot(normalize(d.xz + 1e-5), normalize(SUN_AT.xz));
  vec3 low = mix(vec3(1.5, .84, .78), vec3(2.3, 1.45, .8), smoothstep(.1, .97, side));
  return mix(low, vec3(.50, .55, .86), smoothstep(.02, .62, y));
}
// The haze over a way of \`t\` feet that ends \`h\` feet over the sea.
uniform vec3 uEye;
float airOver(float t, float h) {
  float eye = uEye.y - SEA;
  float dy = h - eye; dy = abs(dy) < .1 ? .1 : dy;
  float low = abs(14. * (exp(-eye / 14.) - exp(-max(h, 0.) / 14.)) / dy) * t;
  return 1. - exp(-(.00085 * max(t - 60., 0.) + .0035 * low));
}`;

const PLANE_GLSL = `
uniform sampler2D tRock, tData;
uniform vec4 uBox;
uniform vec3 uRight, uUp, uForward;
varying vec3 vPlace;
vec2 plane() { vec3 d = vPlace - uEye; return vec2(dot(d, uRight), dot(d, uUp)) / dot(d, uForward); }
vec2 pictureAt(vec2 p) { return (p - uBox.xy) * uBox.zw; }`;

const PLACE_VERTEX = `varying vec3 vPlace;
void main() { vPlace = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

const SEA_GLSL = `
uniform sampler2D tWater, tPlan, tWaves, tLace;
uniform float uTime;
const vec4 PLAN = vec4(-190., 66., 1. / 415., 1. / 200.);
const vec2 LANDING = vec2(92., 88.);
vec2 wave(vec2 p, float size, vec2 way, float pace) {
  vec2 across = vec2(-way.y, way.x);
  return (texture2D(tWaves, vec2(dot(p, way) - pace * uTime, dot(p, across)) / size).rg - .5);
}
vec2 turned(vec2 s, vec2 way) { return s.x * way + s.y * vec2(-way.y, way.x); }
// The sea's slope: three spreads of wind waves, each at the pace its own length runs at.
vec2 seaSlope(vec2 p, float calm, float far) {
  vec2 a = normalize(vec2(-.42, -.91)), b = normalize(vec2(-.75, -.66)), c = normalize(vec2(-.05, -1.));
  vec2 s = turned(wave(p, 71., a, 8.6), a) * .95;
#ifndef LEAN
  s += turned(wave(p + 31., 47., b, 6.9), b) * .75;
#endif
#ifndef LEAN
  s += turned(wave(p + 7., 19., c, 4.1), c) * .65 * far;
  s += turned(wave(p + 3., 8.3, a, 2.6), a) * .5 * far * far;
#else
  s += turned(wave(p + 3., 13., c, 3.2), c) * .8 * far;
#endif
  return s * calm;
}
// Broken water is torn lace: \`amount\` is the share of the water it covers, soft where it is thin.
float torn(float amount, float lace, float soft) { return smoothstep(1. - amount - soft, 1. - amount + soft, lace); }
// How near a place is to the pool's own shore, right of the fall (0 to 1).
float rimAt(vec2 p) { vec2 d = p - LANDING; return smoothstep(46., 30., length(d)) * smoothstep(2., 12., dot(d, uRight.xz)); }
vec4 seaAt(vec2 p, float height, vec3 ray, float way, vec3 under, vec3 card, float brim) {
  vec2 q = (p - PLAN.xy) * PLAN.zw;
  vec2 inside2 = smoothstep(vec2(0.), vec2(.06, .10), q) * smoothstep(vec2(0.), vec2(.06, .10), 1. - q);
  float inside = inside2.x * smoothstep(0., .10, 1. - q.y);
  vec3 plan = texture2D(tPlan, clamp(q, .002, .998)).rgb;
  float shore = mix(48., plan.g * 48., inside), surf = plan.r * plan.r * 2.5 * inside, deep = mix(24., plan.b * plan.b * 24., inside);
  float far = smoothstep(520., 130., way);
  // The swell comes in to the wall, slower as it shoals, and lifts the water along it.
  vec2 wander = texture2D(tLace, p / 190.).bg - .5;
  float beat = shore * .30 + 5. * wander.x, swell = sin(beat + .92 * uTime) * .62 + sin(beat * .61 + .57 * uTime + 9. * wander.y) * .38;
  float lift = .62 * swell * smoothstep(60., 6., shore);
  vec2 fromFall = p - LANDING; float fallen = length(fromFall * vec2(1., .86)), pool = smoothstep(22., 7., fallen);
  lift *= 1. - .6 * pool;
  float depth = lift - height;
  // Its rim is no line: the bed rises and dips along it, with stones that stand out of the shallows.
  float rim = rimAt(p);
  if (rim > 0.) {
    vec3 broad = texture2D(tLace, p / 27. + .13, 2.).rgb; float stones = texture2D(tLace, p / 11.3 + .4, 2.).b;
    depth += rim * smoothstep(3.6, .2, abs(depth)) * (1.6 * (broad.g - .5) - 2.2 * smoothstep(.56, .72, stones));
  }
  float ragged = depth + pool * .9 * (texture2D(tLace, p / 9. + .02 * uTime).g - .5);
  float wet = smoothstep(-.12, mix(.16, 1.3, pool), ragged);
  // Above it the stone is wet as far as spray and swell reach.
  if (wet <= 0.) return vec4(under * .74, rim * smoothstep(-1.9, -.7, depth));
  vec2 slope = seaSlope(p, mix(.19, .36, smoothstep(4., 40., shore)), far);
  slope += normalize(fromFall + 1e-3) * .15 * sin(fallen * 1.3 + 7. * wander.x + 5. * wander.y - 7.5 * uTime) * smoothstep(34., 12., fallen) * smoothstep(5., 13., fallen);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  float cosi = clamp(dot(n, -ray), .05, 1.), mirror = .02 + .98 * pow(1. - cosi, 5.);
  vec3 back = reflect(ray, n); back.y = abs(back.y);
  // Clear water over its bed near the shore, its own dark blue-green past it. Air beaten in by the fall
  // and the surf hangs in it and pales it.
  vec3 sun = card * 2.;
  vec3 body = vec3(.0085, .0138, .0172) * (1.2 + .32 * sun);
  // (Past the picture's own bed there is none to see.)
  vec3 through = exp(-max(depth, 0.) / max(-ray.y, .12) * vec3(.42, .30, .34)) * smoothstep(-3.8, -2.2, height);
  float milk = clamp(surf * .55 + pool * .8, 0., 1.);
  vec3 c = mix(body, under * .8, through) + milk * vec3(.013, .017, .0165) * sun * (1. - through);
  // The faces that lean to the sun take its light into the water; the others stay dark.
  c *= clamp(1. + 2.6 * dot(slope, vec2(.75, .35)), .45, 2.2);
  // (By the fall the wall stands over the water, and its dark, not the sky, lies in it.)
  c = mix(c, skyAt(back) * mix(1., .30, pool), mirror * mix(.75, 1., far));
  // Spray and lit stone stand over the pool, and its rings catch them.
  c += pool * SKY * vec3(1., .95, .85) * .12 * smoothstep(.0, .16, dot(slope, normalize(fromFall + 1e-3)));
  // White water: what the solved surf breaks, surging with the swell; the fall's own, driven outward.
  float surge = .5 + .5 * sin(beat + .92 * uTime + .9);
  float cycle = uTime / 3.6, one = fract(cycle), two = fract(cycle + .5), blend = abs(1. - 2. * one);
  vec2 out2 = normalize(fromFall + 1e-3), drift = mix(vec2(.35, .5) + 1.1 * wander, out2 * 1.9 * smoothstep(1., 11., fallen), smoothstep(26., 12., fallen));
  vec2 seedA = vec2(floor(cycle) * .37, floor(cycle) * .71), seedB = vec2(floor(cycle + .5) * .53, floor(cycle + .5) * .29);
  vec2 roll = slope * 1.4;
  vec3 laceA = texture2D(tLace, (p + roll - drift * one * 3.6) / 17. + seedA).rgb, laceB = texture2D(tLace, (p + roll - drift * two * 3.6) / 17. + seedB).rgb;
  vec3 lace = mix(laceA, laceB, blend);
#ifndef LEAN
  float fine = texture2D(tLace, (p + roll * 2.) / 5.3 + wander * .2).g;
  lace.r = clamp(lace.r + (fine - .5) * .45 * far, 0., 1.);
#endif
  float edge = smoothstep(.55, .0, abs(depth - .18)) * (.35 + .5 * surge) * smoothstep(40., 10., shore);
  float amount = .74 * (1. - exp(-1.25 * max(surf * (.45 + .75 * surge) - .10, 0.)));
  amount = max(amount, .30 * edge * (1. - rim));
  amount = max(amount, brim * (.50 + .16 * sin(beat * 1.7 + .9 * uTime + 9. * wander.x + .3 * fallen)));
  float round2 = fallen + 5. * wander.x + 3. * (lace.b - .5);
  amount = max(amount, .94 * smoothstep(15., 5.5, round2) + .42 * smoothstep(30., 11., round2) * (.6 + .4 * sin(fallen * .75 - 3.6 * uTime + 6. * wander.y)));
  amount = max(amount, .16 * smoothstep(34., 4., shore) * smoothstep(.45, .8, lace.b));
  float foam = torn(clamp(amount, 0., .96), lace.r, .26) * (.24 + .66 * clamp(amount, 0., 1.)) * mix(.55, 1.15, lace.b);
  // Old foam, worn to a film.
  foam = max(foam, .20 * smoothstep(.30, .75, amount + .35 * lace.b) * smoothstep(.25, .8, laceB.g * .6 + lace.r * .5));
  // Far out only the odd crest breaks.
#ifndef LEAN
  float crest = smoothstep(.66, .80, texture2D(tWaves, vec2(dot(p, vec2(-.42, -.91)) - 8.6 * uTime, dot(p, vec2(.91, -.42))) / 71.).b);
  foam = max(foam, .42 * crest * smoothstep(.55, .95, lace.r) * smoothstep(14., 60., shore));
#endif
  float relief = .80 + .55 * (lace.r - .5) + 1.6 * dot(slope, vec2(-.8, -.2));
  vec3 white = card * 1.62 * clamp(relief, .45, 1.35);
  c = mix(c, white, clamp(foam, 0., .93));
  float haze = airOver(way, 0.);
  // The shallows let their wet bed through.
  c = mix(under * .74, c, mix(1., wet * mix(1., max(.30, foam), brim), rim)); wet = mix(wet, 1., rim);
  return vec4(mix(c, AIR, haze), wet);
}`;

const BACK_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
${SEA_GLSL}
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  vec3 c = unpackLight(texture2D(tRock, uv).rgb), data = texture2D(tData, uv).rgb;
  float height = data.r * 12. - 4.;
  vec3 ray = normalize(uForward + at.x * uRight + at.y * uUp);
  // The pool's shore, read a few feet to and fro: ragged as the shingle there, not the bed's own even slope.
  vec2 shore = uEye.xz + ray.xz * (SEA - uEye.y) / min(ray.y, -.02);
  float rim = rimAt(shore), brim = 0.;
  if (rim > 0.) {
    vec2 to = (texture2D(tLace, shore / 31., 3.).rg - .5) * 2.4 + (texture2D(tLace, shore / 13., 2.).gb - .5) * .8;
    vec2 there = uv + to * rim * .030 * uBox.zw, step2 = vec2(.0125, .0075) * uBox.zw;
    height = mix(height, texture2D(tData, there).r * 12. - 4., rim);
    // (How near the bank is on either hand: froth gathers along it.)
    brim = rim * smoothstep(-1.6, .4, max(max(texture2D(tData, there + step2).r, texture2D(tData, there - step2).r), max(texture2D(tData, there + step2 * vec2(1., -1.)).r, texture2D(tData, there - step2 * vec2(1., -1.)).r)) * 12. - 4.);
  }
  if (height < 1.6 && ray.y < -.02) {
    float way = (SEA - uEye.y) / ray.y;
    // The wall's shadow lies on moving water, so its edge breaks up; what light it leaves is the sky's, grey on white water.
    vec2 spot = uEye.xz + ray.xz * way, ruffle = texture2D(tWaves, (spot + vec2(1.3, 2.1) * uTime) / 23.).rg - .5;
    vec3 card = unpackLight(texture2D(tWater, uv + ruffle * .009).rgb);
    float light = dot(card, vec3(.3, .5, .2));
    card = mix(light * vec3(.99, 1., 1.02), card * vec3(.99, 1.04, .88), smoothstep(.15, 1.3, light));
    vec4 sea = seaAt(spot, height, ray, way, c, card, brim);
    c = mix(c, sea.rgb, sea.a);
  }
  gl_FragColor = vec4(c, LAYER);
}`;

const RIVER_VERTEX = `attribute vec4 stream; attribute vec3 more;
varying vec3 vPlace; varying vec4 vStream; varying vec3 vMore;
void main() { vPlace = position; vStream = stream; vMore = more; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const RIVER_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tWater, tWaves, tLace, tStream;
uniform float uTime;
varying vec4 vStream; varying vec3 vMore;
// The river's own way over the shelf, one for all of it.
const vec2 ALONG = vec2(.72, .69), ACROSS = vec2(-.69, .72);
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  float cover = texture2D(tData, uv).g;
  if (cover < .02) discard;
  vec2 p = vPlace.xz; float depth = max(vStream.z, .02), speed = vMore.y;
  // Water keeps to its line (\`line\`, ft) and passed the far end at \`left\`: whatever it carries is drawn out
  // where it quickens, crowds where it slows and never slides against the flow.
  // (The far pools, past the solved reach, shoal to ragged banks.)
  float far = step(p.x, 15.) + step(p.y, 25.), bank = far < .5 ? 1. : smoothstep(-.4, 3.6, vMore.z + 4.6 * (texture2D(tLace, p / 7.).g - .5));
  depth *= bank;
  float left = uTime - vStream.y, line = vStream.x + .8 * sin(left * .41) + .45 * sin(left * .93 + .2 * vStream.x);
  vec2 q = (p - vec2(15., 25.)) / 84., inside = step(vec2(0.), q) * step(q, vec2(1.));
  vec3 plan = texture2D(tStream, q).rgb; float known = inside.x * inside.y;
  float broken = mix(vStream.w, plan.r * 2.5, known), quick = smoothstep(1.5, 6.5, speed);
  // Waves that stand below each stone and sill, trembling where they stand; small ones ride down.
  vec2 stand = (plan.gb - .5) * 1.25 * known * (1. + .22 * sin(uTime * 3.1 + line * 1.9 + p.x));
  // (Past the solved reach its own are borrowed from the wind's.)
  stand += (1. - known) * (texture2D(tWaves, p * mat2(.72, -.69, .69, .72) / vec2(9., 14.) + vec2(.02, .05) * uTime).rg - .5) * .62;
  vec2 ride = texture2D(tWaves, vec2(left / 2.3, line / 9.)).rg - .5;
#ifndef LEAN
  ride += .7 * (texture2D(tWaves, vec2(left / .97, line / 4.3 + .3)).rg - .5);
#endif
  vec2 slope = stand + (ride.x * ALONG + ride.y * ACROSS) * (.10 + .20 * quick);
  vec3 ray = normalize(uForward + at.x * uRight + at.y * uUp), n = normalize(vec3(-slope.x, 1., -slope.y));
  float cosi = clamp(dot(n, -ray), .05, 1.), mirror = .02 + .98 * pow(1. - cosi, 5.);
  vec3 card = unpackLight(texture2D(tWater, uv).rgb), sun = card * 2.;
  // The bed, bent by the skin over it, through peat-brown water.
  vec2 bend = vec2(dot(vec3(slope.x, 0., slope.y), uRight), dot(vec3(slope.x, 0., slope.y), uUp)) * min(depth, 1.6) * .0042;
  vec3 bed = unpackLight(texture2D(tRock, uv + bend * uBox.zw).rgb);
  vec3 c = bed * exp(-depth * vec3(.30, .44, .80)) + vec3(.040, .028, .013) * sun * (1. - exp(-.6 * depth));
  vec3 back = reflect(ray, n); back.y = abs(back.y);
  c = mix(c, skyAt(back) * vec3(.98, 1.16, 1.34), clamp(mirror * 1.2, 0., mix(.22 + .40 * texture2D(tLace, p / 23. + .01 * uTime).b, .8, known) * (.35 + .65 * bank)) * smoothstep(.02, .35, depth));
  c *= clamp(1. + far * 2.4 * dot(stand, vec2(.6, .5)), .55, 1.6);
  // White where the solved river breaks; below that it is drawn out in lines that thin toward the next pool.
  // (Along its own line, and riding the stream as a whole: the first alone would comb out to hair where lines crowd.)
  vec2 whole = p - ALONG * 5.2 * uTime;
  vec3 lace = .30 * texture2D(tLace, vec2(line / 8.3, left / 1.9)).rgb + .70 * texture2D(tLace, whole / 7.7 + .02 * line).rgb;
#ifndef LEAN
  float fine = texture2D(tLace, whole / 2.9 + .4).g;
#else
  float fine = lace.g;
#endif
  float amount = .80 * (1. - exp(-1.0 * max(broken - .35, 0.))) * smoothstep(.2, 2.6, vMore.z);
  float torn = clamp(lace.r + (fine - .5) * .55, 0., 1.);
  torn = clamp((torn - .5) * 1.25 + .5, 0., 1.);
  float foam = smoothstep(1. - amount - .30, 1. - amount + .40, torn) * (.16 + .70 * amount);
  // Old foam in long lines, on every quick stretch and over the smooth last feet to the lip.
  foam = max(foam, .22 * smoothstep(.66, .95, lace.r + .16 * (lace.b - .5)) * smoothstep(1., 4., speed) * smoothstep(.05, .4, depth));
  float light = dot(card, vec3(.3, .5, .2));
  vec3 white = mix(light * vec3(.95, 1., 1.06), card, .7) * 1.45 * clamp(.70 + .5 * (torn - .5) + 1.1 * dot(slope, vec2(.85, .3)), .35, 1.15);
  c = mix(c, white, clamp(foam, 0., .86));
  c = mix(c, AIR, airOver(length(vPlace - uEye), vPlace.y - SEA));
  gl_FragColor = vec4(c, cover * smoothstep(.03, .26, depth));
}`;

// A sheet's point is its place along the brink (`a`, ft) and its water's age; the row of the brink it left
// says from where and how fast. The folds a sheet falls in left with the water, so they fall with it.
const SHEET_VERTEX = `const float LIMIT = ${FALL.limit.toFixed(1)};
uniform vec3 uEye, uRight;
attribute vec4 brink; attribute vec4 left2; attribute vec4 along; attribute vec2 out2; attribute vec2 seat;
uniform float uTime, uLayer;
varying vec3 vPlace; varying vec4 vSheet; varying vec3 vOut; varying vec2 vThick; varying vec2 vOther;
// How long ago water that the air lets run at \`limit\` left the lip, to be \`fell\` feet under it now.
float ageOf(float fell, float limit) { float k = exp(fell * ${FALL.gravity.toFixed(1)} / (limit * limit)); return limit / ${FALL.gravity.toFixed(1)} * log(k + sqrt(max(k * k - 1., 0.))); }
float fold(float a, float t) {
  return sin(a * .62 + t * 2.1) * .45 + sin(a * 1.37 - t * 3.3 + 1.7) * .3 + sin(a * 2.9 + t * 5.9 + .6) * .18 + sin(a * .23 - t * 1.13) * .4;
}
void main() {
  float a = seat.x, age = seat.y, live = max(age, 0.), t = uTime - age;
  const float V = LIMIT, G = ${FALL.gravity.toFixed(1)};
  float q = G * live / V, fell = V * V / G * log(cosh(q)), carry = V / G * (1. - exp(-q));
  vec2 pace = left2.xy * ${FALL.throw.toFixed(2)};
  float slow = max(2.2 - length(left2.xy), 0.) * .6;
  pace += out2 * slow;
  vec3 at = vec3(brink.x + pace.x * (age < 0. ? age : carry), brink.z - fell, brink.y + pace.y * (age < 0. ? age : carry));
  float loose = pow(live, 1.25);
  float deep = .15 * loose, here = fold(a + 7. * uLayer, t), lean = (fold(a + 7. * uLayer + .2, t) - fold(a + 7. * uLayer - .2, t)) / .4 * deep;
  at.xz += out2 * (here * deep + uLayer * (.25 + .55 * loose));
  // The two ends hang free: they swing along the lip, and what lets go there falls apart from the rest.
  at.xz += uRight.xz * (exp(-left2.w / 3.) * loose * (.75 * sin(t * 1.27 + 1.) + .55 * sin(t * 3.1 + a * .6) + .25 * sin(t * 7.3)));
  // Which way the sheet faces: across its own line, which spreads as it falls and folds.
  vec2 line = along.xy + along.zw * ${FALL.throw.toFixed(2)} * carry + out2 * lean, turned = normalize(vec2(line.y, -line.x));
  turned *= sign(dot(turned, out2) + 1e-4);
  vPlace = at; vSheet = vec4(a, age, fell, left2.z); vOut = vec3(turned, abs(dot(vec3(turned.x, 0., turned.y), normalize(at - uEye)))); vThick = vec2(brink.w, left2.w);
  // Heavy bunches overtake the sheet they left with; its spray falls behind.
  vOther = age < 0. ? vec2(age) : vec2(ageOf(fell, 88.), ageOf(fell, 50.));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.);
}`;
const SHEET_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tPlumes, tFall, tLace;
uniform float uTime, uLayer;
varying vec4 vSheet; varying vec3 vOut; varying vec2 vThick; varying vec2 vOther;
// The three falls of the tile (ropes, comets, plumes), each by the moment its own water left. The tile
// drifts and sways along the lip in no whole number of its turns, so nothing comes back in its place.
vec2 seat(float a, float left, float wide, float span) { return vec2((a + .29 * left + 1.1 * sin(left * .47) + .6 * sin(left * .173)) / wide, left / span); }
float bell(float a, float middle, float wide) { a = (a - middle) / wide; return exp(-a * a); }
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  float hidden = texture2D(tData, uv).b;
  if (hidden > .98) discard;
  float a = vSheet.x, age = vSheet.y, flow = vSheet.w, live = max(age, 0.), other = uLayer * 3.1;
  float left = uTime - age, soon = uTime - vOther.x, late = uTime - vOther.y;
  vec3 wave3 = texture2D(tLace, vec2(a / 37., left / 11.7)).rgb, broad = texture2D(tLace, vec2(a / 19. + .4, left / 4.7)).rgb;
  // Some of it lets go early and some holds together far down, so its fronts stand at no one height.
  float torn = smoothstep(.40, 1.25, live + 1.3 * (wave3.g - .5) + .7 * (broad.r - .5)), wide = smoothstep(.95, 2.0, live), low = smoothstep(1.45, 2.35, live);
  // Where the lip is deepest the fall is heaviest; between the columns the wall shows. The river comes over in pulses.
  float drift = 1.1 * sin(left * .23) + .7 * sin(left * .61 + 2.), column = .36 + COLUMNS;
  float heavy = column * (.62 + .85 * wave3.b) * smoothstep(0., .8, flow);
  vec2 here = seat(a + other, left, 25.6, 8.), quick = seat(a * .86 + 9. + other, soon, 25.6, 6.7), slow = seat(a * .74 + 4. + other, late, 25.6, 9.4);
  float rope = texture2D(tPlumes, here).r, comet = texture2D(tPlumes, quick).g, plume = texture2D(tPlumes, slow).b, bunch = comet;
#ifndef LEAN
  // Small ones among the large.
  bunch = max(comet, .78 * texture2D(tPlumes, seat(a * 1.62 + 3. + other, soon, 25.6, 4.3)).g);
#endif
  // Neighbours run together into sheets.
  float joined = 1.0 * smoothstep(.46, .78, broad.b + .22 * (rope - .5));
  float body = mix(mix(.72, max(rope * 1.35, joined), smoothstep(.02, .8, live) * .72), max(max(bunch * 1.18, .52 * rope), .42 * joined * (1. - wide)), torn * .94);
  body = mix(body, .42 * bunch + 1.0 * plume + .16 * rope, wide * .85);
  // Beside it on the sun's side, and just above it: what stands before this water and shades it.
  float beside = mix(max(texture2D(tPlumes, here + vec2(-.016, .004)).r * 1.35, .8 * joined), mix(texture2D(tPlumes, quick + vec2(-.020, .006)).g, texture2D(tPlumes, slow + vec2(-.034, .010)).b, wide), torn);
  float mine = mix(max(rope * 1.35, .8 * joined), mix(comet, plume, wide), torn), relief = clamp((mine - beside) * 1.5, -.6, .6);
  float water = body * heavy * mix(1.5, 1.15, smoothstep(0., .6, live));
  // Its two sides end in single strands: only the thickest ropes stand there, and fewer the lower they get.
  // (The far end turns away from the lens, so more of it must part to show.)
  float side = vThick.y - smoothstep(26., 36., a) * (1.2 + 9. * smoothstep(.42, .75, broad.g)) - 5.5 * (wave3.r - .42) - 2.6 * (texture2D(tLace, vec2(a / 9., left / 2.1)).g - .5), in3 = smoothstep(-.6, 4.6 + 1.6 * live, side);
  water = max(water - .62 * (1. - in3) * smoothstep(.05, .5, live), 0.) * mix(1.9, 1., in3);
  water *= mix(smoothstep(.12, .55, mix(rope, bunch, smoothstep(.2, .8, live))), 1., max(in3, smoothstep(.4, .0, live)));
  // What the air has torn off hangs behind it, and takes over toward the foot.
  float spray = (.16 * wide + .34 * low) * (.35 + 1.1 * plume) * (.45 + .55 * heavy) * smoothstep(-1.5, 5., side);
  float dense = 1. - exp(-THICK * water * water * (1.7 - .5 * low));
  dense *= 1. - .35 * low * (1. - bunch);
  // Deep between two strands there is little of it, and the wet wall shows.
  dense *= 1. - .62 * torn * smoothstep(.10, .55, -relief);
  // Glass first: the river's own skin bends over whole, and threads of white open in it.
  float white = smoothstep(.10, .62, age + .26 * (rope - .5) + .12 * (wave3.g - .5));
  white = max(white, .55 * smoothstep(.62, .92, rope) * smoothstep(-.05, .20, age));
  vec3 lit = unpackLight(texture2D(tFall, uv).rgb); float sunny = clamp(dot(lit, vec3(.333)) * .72, 0., 1.);
  float shade = clamp(.30 + .52 * smoothstep(.15, .95, mine * (.6 + .5 * heavy)) + .55 * relief, .12, 1.10);
  shade += .10 * (wave3.g - .5);
  if (uLayer > .5) shade *= .66;
  vec3 snow = SUN * vec3(1., .93, .84) * .215 * shade * max(sunny, .07) + SKY * vec3(1., .96, .96) * (.13 + .31 * shade);
  vec3 veil = SUN * vec3(1., .94, .88) * .125 * max(sunny, .10) + SKY * .34;
  // Clear water: brown and green over the wet stone, the sky and the low sun on its bend.
  vec3 ray = normalize(vPlace - uEye);
  float ribs = rope - .5;
  vec3 n = normalize(vec3(vOut.x, 1.1 / (1. + 2.4 * live), vOut.y) + vec3(-vOut.y, 0., vOut.x) * (ribs * .9 + .25 * relief));
  float mirror = .03 + .97 * pow(1. - clamp(dot(n, -ray), .05, 1.), 4.);
  vec3 back = reflect(ray, n);
  vec3 glass = vec3(.115, .098, .056) * (.5 + .75 * lit) * (.7 + .6 * rope) + skyAt(vec3(back.x, abs(back.y), back.z)) * 1.3 * mirror
    + SUN * .10 * sunny * pow(max(dot(n, normalize(SUN_AT - ray)), 0.), 40.);
  float clear = (uLayer > .5 ? 0. : .74) * smoothstep(0., .6, flow) * smoothstep(1.05, .25, live) * smoothstep(-.07, .0, age) * mix(.4, 1., in3);
  float solid = dense * white, film = (1. - solid) * clear * (1. - white * .5), air = (1. - solid) * (1. - film) * spray, cover = solid + film + air;
  vec3 c = (snow * solid + glass * film + veil * air) / max(cover, 1e-3);
  c = mix(c, AIR, airOver(length(vPlace - uEye), vPlace.y - SEA));
  float high = vPlace.y - SEA;
  // (Where the sheet turns edge on, feet of it crowd into a pixel and would draw a line.)
  float crowd = length(vec2(dFdx(a), dFdy(a))) / max(length(vec2(dFdx(at.x), dFdy(at.x))) * dot(vPlace - uEye, uForward), 1e-5);
  cover *= smoothstep(-.8, 3.5, high) * smoothstep(.24, .86, vOut.z + (bunch - .5) * .34) * smoothstep(2.1, 1.1, crowd);
  gl_FragColor = vec4(c, cover * (1. - hidden));
}`;

// What slips over the lower left of the lip: a thin stream of its own on the wall. Its map, solved offline by
// letting drops go over the wall itself, holds where the water runs (red), where it strikes a ledge (green) and the
// stone it wets (blue); the seconds it takes to come down are a cubic by height. So it parts and meets as the
// ledges have it, and what it carries slides down through that.
const SPILL = [-0.235, -0.09, -0.42, 0.235];
const SPILL_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tSpill, tPlumes, tLace;
uniform float uTime;
void main() {
  vec2 at = plane(), uv = pictureAt(at), q = (at - vec2(${SPILL[0].toFixed(3)}, ${SPILL[2].toFixed(3)})) / vec2(${(SPILL[1] - SPILL[0]).toFixed(3)}, ${(SPILL[3] - SPILL[2]).toFixed(3)});
  float down = 1. - q.y; vec3 way = texture2D(tSpill, vec2(q.x, down)).rgb;
  if (way.r + way.b < .02) discard;
  // A foot of wall is about .0095 of the picture plane here.
  float left = uTime - (1.025 + down * (18.017 + down * (8.102 * down - 19.39)));
  float a = (at.x + .163 - .051 * smoothstep(.02, .22, at.y)) * 105. + .37 * left + .5 * sin(left * .7);
  // It comes in gushes, broken into runs and drops.
  float gush = texture2D(tLace, vec2(a / 41., left / 7.3)).b;
  float run = texture2D(tPlumes, vec2(a / 19., left / 5.9)).g, thread = texture2D(tPlumes, vec2(a / 12.8 + .3, left / 9.3)).r;
#ifndef LEAN
  run = max(run, .85 * texture2D(tPlumes, vec2(a / 9.7 + .6, left / 3.7)).g);
  float drops = texture2D(tLace, vec2(a / 3.1, left / 1.9)).g;
#else
  float drops = texture2D(tLace, vec2(a / 4.7, left / 2.3)).g;
#endif
  float much = way.r * (.86 + .40 * gush) + .45 * way.g, torn = .42 * run + .33 * thread + .25 * drops;
  float white = smoothstep(.0, .55, much * 1.15 - 1.50 + .26 * smoothstep(.36, .62, down) + torn * 1.9) * smoothstep(.05, .3, way.r);
  // The light on the wall behind it, without the wall's own marks.
  float sunny = smoothstep(.03, .32, dot(unpackLight(texture2D(tRock, uv, 5.).rgb), vec3(.4, .4, .2)));
  // It is many strands side by side, thick and thin, that cross and part; thinner where it slides over a ledge.
  float bend = .35 * sin(left * 1.9 + a * .8), s1 = texture2D(tPlumes, vec2((a + bend) / 11.3 + .17, left / 7.1)).r, s2 = texture2D(tPlumes, vec2((a - .7 * bend) / 5.3 + .51, left / 4.6)).r;
  float strand = smoothstep(.20, .74, .60 * s1 + .40 * s2 + .30 * (torn - .5)), body = smoothstep(.45, 1., way.r);
  white *= mix(1., .20 + .80 * strand, (.55 + .45 * body) * (1. - .65 * smoothstep(.42, .62, down))) * (1. - .45 * way.g);
  float relief = -.10 + 1.6 * torn * mix(1., .35 + .80 * strand, .85) + .10 * way.g;
  vec3 stone = unpackLight(texture2D(tRock, uv).rgb), snow = SUN * vec3(1., .93, .84) * .20 * sunny * relief + SKY * vec3(1., .97, 1.) * (.10 + .24 * relief);
  // Wet stone is darker, and where water slides on it unbroken it holds a little of the sky.
  float wet = way.b * .86, film = smoothstep(.10, .5, much) * (.30 + .70 * smoothstep(.3, .8, torn));
  vec3 dark = stone * .27 + (SKY * .055 + SUN * .012 * sunny) * film;
  // Wet glints: the sun on the strands' own backs.
  snow += SUN * .16 * sunny * pow(strand, 6.) * smoothstep(.45, .8, run);
  float solid = .84 * white, cover = solid + (1. - solid) * wet;
  vec3 c = (snow * solid + dark * (1. - solid) * wet) / max(cover, 1e-3);
  c = mix(c, AIR, .05 + .10 * smoothstep(.6, 1., down));
  gl_FragColor = vec4(c, cover * smoothstep(0., .02, down) * smoothstep(.94, .89, down));
}`;

// The landing. Each puff is one throw of water: it goes up, slows, spreads and comes down, then another
// takes its place. The mist's puffs are few, wide and thin, and go off with the breeze as they fade.
const PUFF_VERTEX = `attribute vec3 spot; attribute vec4 seed; attribute vec2 corner;
uniform float uTime, uMist;
varying vec3 vPlace; varying vec2 vCorner; varying vec4 vPuff;
uniform vec3 uRight, uUp;
void main() {
  float span = uMist > .5 ? 7. + 4. * seed.x : .75 + .85 * seed.x, clock = uTime / span + seed.y, k = fract(clock), turn = floor(clock);
  vec4 r = fract(sin(vec4(turn * 12.98 + seed.z * 78.2, turn * 39.3 + seed.w * 11.1, turn * 73.1 + seed.x * 93.9, turn * 26.6 + seed.y * 57.3)) * 43758.545);
  float t = k * span; vec3 at = spot; vec2 size; float show;
  if (uMist > .5) {
    at += vec3((r.x - .5) * 16., 2. + 5. * r.y, (r.y - .5) * 14.) + vec3(-1.9, 2.2 * (1. - .45 * k) + r.z, 1.3) * t;
    size = vec2(9. + 13. * k + 5. * r.w) * vec2(1.25, 1.);
    show = smoothstep(0., .22, k) * (1. - smoothstep(.35, 1., k)) * (.45 + .55 * r.w);
  } else {
    float up = (6. + 27. * r.x * r.x * r.x) * (.55 + .45 * seed.w); vec2 way = vec2(cos(6.283 * r.y), sin(6.283 * r.y)) * (1.5 + 5.5 * r.z);
    at += vec3((r.w - .5) * 2.4 + way.x * t, .3 + up * t - 14. * t * t, (r.z - .5) * 2.4 + way.y * t);
    float going = up - 28. * t;
    size = vec2(1.2 + 3.4 * k + r.y, 1.2 + 3.4 * k + .12 * abs(going) + 1.2 * r.x);
    show = smoothstep(0., .10, k) * (1. - smoothstep(.35, 1., k)) * smoothstep(-1.5, .5, at.y - SEA) * (.35 + .75 * r.z);
  }
  vPlace = at + (uRight * corner.x * size.x + uUp * corner.y * size.y);
  vCorner = corner; vPuff = vec4(r.x + seed.x, r.y + seed.z, k, show);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlace, 1.);
}`;
const PUFF_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tLace, tWater, tFall;
uniform float uTime, uMist;
varying vec2 vCorner; varying vec4 vPuff;
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  float hidden = texture2D(tData, uv).b, r = dot(vCorner, vCorner);
  if (r >= 1. || vPuff.w <= 0.) discard;
  float body = (1. - r) * (1. - r), cover; vec3 c;
  if (uMist > .5) {
    vec2 q = vCorner * .23 + vPuff.xy * 3.7;
    float n = texture2D(tLace, q + vec2(0., -.012 * uTime)).b * .65 + texture2D(tLace, q * 2.7 + .012 * uTime).b * .35;
    cover = .32 * body * vPuff.w * smoothstep(.15, .95, n + .30 * body);
    float sunny = clamp(dot(unpackLight(texture2D(tFall, uv).rgb), vec3(.333)) * .72, 0., 1.);
    c = SUN * vec3(1., .94, .88) * .105 * (.55 + .7 * n) * max(sunny, .10) + SKY * .33;
  } else {
    // Spray, not smoke: torn into drops and threads, more air than water toward its rim and its end.
    vec2 q = vCorner * vec2(.17, .12) + vPuff.xy * 5.3; q.y -= .07 * vPuff.z;
    vec3 l = texture2D(tLace, q).rgb; float g = texture2D(tLace, q * 3.1 + .3).g;
#ifndef LEAN
    float f = texture2D(tLace, q * 7.3).g;
#else
    float f = g;
#endif
    float much = 1.25 * body + .85 * (l.r - .5) + .55 * (g - .5) + .45 * (f - .5) - .42 * vPuff.z;
    cover = .46 * vPuff.w * smoothstep(.10, 1.15, much) * smoothstep(0., .30, body);
    vec3 lit = unpackLight(texture2D(tWater, uv).rgb);
    c = SUN * vec3(1., .94, .87) * .27 * (.30 + .80 * smoothstep(.15, .95, .3 * g + .7 * l.r)) * clamp(.36 + .44 * dot(lit, vec3(.333)), .36, 1.) + SKY * vec3(1., .96, .94) * .36;
  }
  c = mix(c, AIR, airOver(length(vPlace - uEye), vPlace.y - SEA));
  gl_FragColor = vec4(c, cover * (1. - hidden * (uMist > .5 ? .55 : 1.)));
}`;

// How finely a tier draws its water.
const DETAIL = Object.freeze({
  high: Object.freeze({ rows: 72, puffs: 260, mist: 26 }),
  lean: Object.freeze({ rows: 44, puffs: 100, mist: 9 }),
  balanced: Object.freeze({ rows: 56, puffs: 170, mist: 16 }),
});

const attribute = (geometry, name, size, values) =>
  geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), size));

function sheetGeometry({ brink, rows }, steps, sea) {
  const F = RIVER_FIELDS,
    last = ageAt(1.6 - sea),
    lip = [],
    left = [],
    out = [],
    seat = [],
    along = [],
    index = [],
    // (The first feet on the left go down the wall as a stream of their own.)
    pours = (i) => i * 0.4 >= FALL.from && brink[i * F + 6] > 0.25;
  let first = 0,
    end = rows - 1;
  while (first < end && !pours(first)) first++;
  while (end > first && !pours(end)) end--;
  for (let i = 0; i < rows; i++) {
    const [x, z, y, h, ux, uz, q, nx, nz] = brink.subarray(i * F, (i + 1) * F),
      l = Math.hypot(nx, nz) || 1,
      before = Math.max(i - 1, 0) * F,
      after = Math.min(i + 1, rows - 1) * F,
      change = [0, 1, 4, 5].map((k) => (brink[after + k] - brink[before + k]) / 0.8);
    for (let j = 0; j <= steps; j++) {
      const k = j / steps;
      lip.push(x, z, y, h);
      left.push(ux, uz, q, Math.min(i - first, end - i) * 0.4);
      out.push(nx / l, nz / l);
      along.push(...change);
      // Close rows over the bend, wide ones down the fall.
      seat.push(i * 0.4, -0.07 + (last + 0.07) * (0.35 * k + 0.65 * k * k));
      if (i && j) {
        const a = i * (steps + 1) + j,
          b = a - steps - 1;
        index.push(b - 1, a - 1, a, b - 1, a, b);
      }
    }
  }
  const geometry = new BufferGeometry();
  attribute(geometry, "position", 3, new Float32Array((lip.length / 4) * 3));
  attribute(geometry, "brink", 4, lip);
  attribute(geometry, "left2", 4, left);
  attribute(geometry, "out2", 2, out);
  attribute(geometry, "seat", 2, seat);
  attribute(geometry, "along", 4, along);
  geometry.setIndex(index);
  return geometry;
}

// Where the water comes down, by how much of it does.
export function landingLine({ brink, rows }, sea) {
  const F = RIVER_FIELDS,
    age = ageAt(-sea),
    carry = (FALL.limit / FALL.gravity) * (1 - Math.exp((-FALL.gravity * age) / FALL.limit)),
    line = [];
  for (let i = 0; i < rows; i++) {
    const [x, z, , , ux, uz, q] = brink.subarray(i * F, (i + 1) * F);
    if (q > 0.6 && i * 0.4 >= FALL.from)
      line.push([x + ux * FALL.throw * carry, z + uz * FALL.throw * carry, q]);
  }
  return line;
}

function puffGeometry(line, count, random, sea) {
  const total = line.reduce((sum, [, , q]) => sum + q, 0),
    spot = [],
    seed = [],
    corner = [],
    index = [];
  for (let i = 0; i < count; i++) {
    let left = ((i + 0.5) / count) * total,
      at = line[0];
    for (at of line) if ((left -= at[2]) <= 0) break;
    const own = [random(), random(), random(), random()];
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      spot.push(at[0], sea, at[1]);
      seed.push(...own);
      corner.push(x, y);
    }
    index.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3);
  }
  const geometry = new BufferGeometry();
  attribute(geometry, "position", 3, new Float32Array(spot.length));
  attribute(geometry, "spot", 3, spot);
  attribute(geometry, "seed", 4, seed);
  attribute(geometry, "corner", 2, corner);
  geometry.setIndex(index);
  return geometry;
}

function planeGeometry([x0, x1, y0, y1], { eye, basis: { right, up, forward } }, away = 40) {
  const geometry = new BufferGeometry();
  attribute(
    geometry,
    "position",
    3,
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ].flatMap(([x, y]) => eye.map((c, i) => c + away * (forward[i] + x * right[i] + y * up[i]))),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

function riverGeometry({ river, points, index }) {
  const F = RIVER_FIELDS,
    place = [],
    stream = [],
    more = [];
  for (let i = 0; i < points; i++) {
    const [x, y, z, line, passed, depth, foam, speed, edge] = river.subarray(i * F, (i + 1) * F);
    place.push(x, y, z);
    stream.push(line, passed, depth, foam);
    more.push(foam, speed, edge);
  }
  const geometry = new BufferGeometry();
  attribute(geometry, "position", 3, place);
  attribute(geometry, "stream", 4, stream);
  attribute(geometry, "more", 3, more);
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

// The falls from their loaded parts: `maps` (textures: rock, data, water, fall, plumes, stream, lace,
// waves, plan, spill), the unpacked `form` and the picture's reach `box`; `view` is the lens (falls-lens.js FALLS_VIEW). `root` stands in the estate's frame.
export function createTallFalls({ maps, form, box, view, tier = "high", time = { value: 0 } }) {
  const detail = DETAIL[tier] ?? DETAIL.balanced,
    { right, up, forward } = view.basis,
    shared = {
      uTime: time,
      uBox: { value: new Vector4(box[0], box[2], 1 / (box[1] - box[0]), 1 / (box[3] - box[2])) },
      uEye: { value: new Vector3(...view.eye) },
      uRight: { value: new Vector3(...right) },
      uUp: { value: new Vector3(...up) },
      uForward: { value: new Vector3(...forward) },
      ...Object.fromEntries(
        Object.entries(maps).map(([name, value]) => [
          `t${name[0].toUpperCase()}${name.slice(1)}`,
          { value },
        ]),
      ),
    },
    root = new Group(),
    parts = [];
  let seed = 11;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296,
    add = (name, geometry, vertexShader, fragmentShader, uniforms, clear = true) => {
      const material = new ShaderMaterial({
          name,
          defines: {
            SEA: `(${view.sea.toFixed(2)})`,
            LAYER: view.layer,
            THICK: tier === "lean" ? "3.4" : "2.7",
            COLUMNS: COLUMNS.map(
              ([middle, wide, much]) =>
                `${much.toFixed(2)} * bell(a + drift, ${middle.toFixed(1)}, ${wide.toFixed(1)})`,
            ).join(" + "),
            ...(tier === "lean" && { LEAN: 1 }),
          },
          uniforms: { ...shared, ...uniforms },
          vertexShader,
          fragmentShader,
          side: DoubleSide,
          transparent: clear,
          depthTest: false,
          depthWrite: false,
          // (The target's alpha holds the depth layer: what lies over the picture leaves it.)
          ...(clear && {
            blending: CustomBlending,
            blendSrc: SrcAlphaFactor,
            blendDst: OneMinusSrcAlphaFactor,
            blendSrcAlpha: ZeroFactor,
            blendDstAlpha: OneFactor,
          }),
        }),
        mesh = new Mesh(geometry, material);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.renderOrder = parts.length;
      parts.push(mesh);
      root.add(mesh);
    };
  root.name = "tall-falls";
  add("FallsStone", planeGeometry(box, view), PLACE_VERTEX, BACK_FRAGMENT, {}, false);
  add("FallsSpill", planeGeometry(SPILL, view), PLACE_VERTEX, SPILL_FRAGMENT, {});
  add("FallsRiver", riverGeometry(form), RIVER_VERTEX, RIVER_FRAGMENT, {});
  const line = landingLine(form, view.sea),
    sheet = sheetGeometry(form, detail.rows, view.sea),
    puffs = puffGeometry(line, detail.puffs, random, view.sea),
    mist = puffGeometry(line, detail.mist, random, view.sea);
  add("FallsMistBehind", mist, PUFF_VERTEX, PUFF_FRAGMENT, { uMist: { value: 1 } });
  add("FallsSheetBack", sheet, SHEET_VERTEX, SHEET_FRAGMENT, { uLayer: { value: 1 } });
  add("FallsSheet", sheet, SHEET_VERTEX, SHEET_FRAGMENT, { uLayer: { value: 0 } });
  add("FallsSplash", puffs, PUFF_VERTEX, PUFF_FRAGMENT, { uMist: { value: 0 } });
  return {
    root,
    parts,
    maps,
    time,
    dispose() {
      root.removeFromParent();
      for (const { geometry, material } of parts) {
        geometry.dispose();
        material.dispose();
      }
      for (const map of Object.values(maps)) {
        map.dispose();
        map.image?.close?.();
      }
    },
  };
}
