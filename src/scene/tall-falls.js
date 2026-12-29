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
import { FALL, RIVER_FIELDS, SHEET, ageAt } from "./tall-falls-form.js";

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
vec4 seaAt(vec2 p, float height, vec3 ray, float way, vec3 under, vec3 card) {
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
  float wet = smoothstep(-.10, .16, depth);
  if (wet <= 0.) return vec4(0.);
  vec2 slope = seaSlope(p, mix(.19, .36, smoothstep(4., 40., shore)), far);
  slope += normalize(fromFall + 1e-3) * .06 * sin(fallen * 1.3 + 7. * wander.x + 5. * wander.y - 7.5 * uTime) * smoothstep(34., 12., fallen) * smoothstep(5., 13., fallen);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  float cosi = clamp(dot(n, -ray), .05, 1.), mirror = .02 + .98 * pow(1. - cosi, 5.);
  vec3 back = reflect(ray, n); back.y = abs(back.y);
  // Clear water over its bed near the shore, its own dark blue-green past it. Air beaten in by the fall
  // and the surf hangs in it and pales it.
  vec3 sun = card * 2.;
  vec3 body = vec3(.0085, .0138, .0172) * (1.2 + .32 * sun);
  // (Past the picture's own bed there is none to see.)
  vec3 through = exp(-max(depth, 0.) * vec3(.62, .44, .50)) * smoothstep(-3.8, -2.2, height);
  float milk = clamp(surf * .55 + pool * .8, 0., 1.);
  vec3 c = mix(body, under * .8, through) + milk * vec3(.013, .017, .0165) * sun * (1. - through);
  // The faces that lean to the sun take its light into the water; the others stay dark.
  c *= clamp(1. + 2.6 * dot(slope, vec2(.75, .35)), .45, 2.2);
  c = mix(c, skyAt(back), mirror * mix(.75, 1., far));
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
  amount = max(amount, .30 * edge);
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
  if (height < 1.6 && ray.y < -.02) {
    float way = (SEA - uEye.y) / ray.y;
    // The wall's shadow lies on moving water, so its edge breaks up; what light it leaves is the sky's, grey on white water.
    vec2 spot = uEye.xz + ray.xz * way, ruffle = texture2D(tWaves, (spot + vec2(1.3, 2.1) * uTime) / 23.).rg - .5;
    vec3 card = unpackLight(texture2D(tWater, uv + ruffle * .009).rgb);
    float light = dot(card, vec3(.3, .5, .2));
    card = mix(light * vec3(.93, 1., 1.08), card * vec3(.99, 1.04, .88), smoothstep(.15, 1.3, light));
    vec4 sea = seaAt(spot, height, ray, way, c, card);
    c = mix(c, sea.rgb, sea.a);
  }
  gl_FragColor = vec4(c, LAYER);
}`;

const RIVER_VERTEX = `attribute vec4 flow; attribute vec2 more;
varying vec3 vPlace; varying vec4 vFlow; varying vec2 vMore;
void main() { vPlace = position; vFlow = flow; vMore = more; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const RIVER_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tWater, tWaves, tLace;
uniform float uTime;
varying vec4 vFlow; varying vec2 vMore;
// The river's own way over the shelf, one for all of it: patterns turned by each place's flow would shear.
const mat2 ALONG = mat2(.8, -.6, .6, .8), STREAK = mat2(.44, -.6, .33, .8);
vec2 slopeAt(vec2 p, float size) { return texture2D(tWaves, p / size).rg - .5; }
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  float cover = texture2D(tData, uv).g;
  if (cover < .02) discard;
  vec2 p = vPlace.xz, run = vFlow.xy; float depth = max(vFlow.z, .02), broken = vFlow.w, churn = clamp(vMore.x, 0., 1.5), speed = length(run);
  vec2 way = run / max(speed, .2), side = vec2(-way.y, way.x);
  // The skin is carried along: two passes of it, each let go before it stretches too far.
  float turn = .9, cycle = uTime / turn + texture2D(tLace, p / 23.).b * 1.7, one = fract(cycle), two = fract(cycle + .5), blend = abs(1. - 2. * one);
  vec2 seedA = floor(cycle) * vec2(.37, .71), seedB = floor(cycle + .5) * vec2(.53, .29);
  vec2 a = p - run * (one - .5) * turn, b = p - run * (two - .5) * turn;
#ifndef LEAN
  vec2 ripple = mix(slopeAt(a, 5.1) + .8 * slopeAt(a + 3., 2.3), slopeAt(b, 5.1) + .8 * slopeAt(b + 3., 2.3), blend);
#else
  vec2 ripple = 1.4 * mix(slopeAt(a, 4.1), slopeAt(b, 4.1), blend);
#endif
  // Waves that stand where the bed makes them.
  vec2 still = slopeAt(ALONG * p * vec2(1., .6) + vec2(.5 * uTime, 0.), 7.7);
  float quick = smoothstep(.6, 5., speed);
  vec2 slope = ripple * (.10 + .30 * quick + .25 * churn) + (still.x * way + still.y * side) * (.10 + .28 * quick);
  vec3 ray = normalize(uForward + at.x * uRight + at.y * uUp), n = normalize(vec3(-slope.x, 1., -slope.y));
  float cosi = clamp(dot(n, -ray), .05, 1.), mirror = .02 + .98 * pow(1. - cosi, 5.);
  vec3 card = unpackLight(texture2D(tWater, uv).rgb), sun = card * 2.;
  // The bed, bent by the skin over it, through peat-brown water.
  vec2 bend = vec2(dot(vec3(slope.x, 0., slope.y), uRight), dot(vec3(slope.x, 0., slope.y), uUp)) * min(depth, 1.6) * .0042;
  vec3 bed = unpackLight(texture2D(tRock, uv + bend * uBox.zw).rgb);
  vec3 c = bed * exp(-depth * vec3(.52, .60, .92)) + vec3(.020, .021, .013) * sun * (1. - exp(-.45 * depth));
  vec3 back = reflect(ray, n); back.y = abs(back.y);
  c = mix(c, skyAt(back) * .9, mirror);
  // White only where the solved river breaks, torn along its run, gone again in the pools.
  vec3 la = texture2D(tLace, STREAK * a / 6.2 + seedA).rgb, lb = texture2D(tLace, STREAK * b / 6.2 + seedB).rgb, lace = mix(la, lb, blend);
#ifndef LEAN
  float fine = mix(texture2D(tLace, STREAK * a / 2.1 + seedB).g, texture2D(tLace, STREAK * b / 2.1 + seedA).g, blend);
#else
  float fine = .5;
#endif
  float amount = .62 * (1. - exp(-1.15 * max(broken - .55, 0.))) * smoothstep(1.2, 4., speed + churn);
  amount *= smoothstep(1.2, 7., vMore.y) ;
  lace.r = clamp(lace.r + (fine - .5) * .7, 0., 1.);
  float foam = smoothstep(1. - amount - .10, 1. - amount + .16, lace.r) * (.30 + .75 * amount);
  float rim = smoothstep(.22, .04, depth) * smoothstep(1.5, 4., speed) * .22 * smoothstep(.45, .8, lace.r);
  foam = clamp(max(foam, rim), 0., .82);
  c = mix(c, card * 1.45 * (.72 + .6 * (lace.r - .4) + dot(slope, vec2(-.9, -.2))), foam);
  float way2 = length(vPlace - uEye);
  c = mix(c, AIR, airOver(way2, vPlace.y - SEA));
  gl_FragColor = vec4(c, cover);
}`;

// A sheet's point is its place along the brink (`a`, ft) and its water's age; the row of the brink it left
// says from where and how fast. The folds a sheet falls in left with the water, so they fall with it.
const SHEET_VERTEX = `uniform vec3 uEye;
attribute vec4 brink; attribute vec4 left2; attribute vec4 along; attribute vec2 out2; attribute vec2 seat;
uniform float uTime, uLayer;
varying vec3 vPlace; varying vec4 vSheet; varying vec3 vOut; varying vec2 vThick;
float fold(float a, float t) {
  return sin(a * .62 + t * 2.1) * .45 + sin(a * 1.37 - t * 3.3 + 1.7) * .3 + sin(a * 2.9 + t * 5.9 + .6) * .18 + sin(a * .23 - t * 1.13) * .4;
}
void main() {
  float a = seat.x, age = seat.y, live = max(age, 0.), t = uTime - age;
  const float V = ${FALL.limit.toFixed(1)}, G = ${FALL.gravity.toFixed(1)};
  float q = G * live / V, fell = V * V / G * log(cosh(q)), carry = V / G * (1. - exp(-q));
  vec2 pace = left2.xy * ${FALL.throw.toFixed(2)};
  float slow = max(2.2 - length(left2.xy), 0.) * .6;
  pace += out2 * slow;
  vec3 at = vec3(brink.x + pace.x * (age < 0. ? age : carry), brink.z - fell, brink.y + pace.y * (age < 0. ? age : carry));
  float loose = pow(live, 1.25);
  float deep = .26 * loose, here = fold(a + 7. * uLayer, t), lean = (fold(a + 7. * uLayer + .2, t) - fold(a + 7. * uLayer - .2, t)) / .4 * deep;
  at.xz += out2 * (here * deep + uLayer * (.25 + .55 * loose));
  // Which way the sheet faces: across its own line, which spreads as it falls and folds.
  vec2 line = along.xy + along.zw * ${FALL.throw.toFixed(2)} * carry + out2 * lean, turned = normalize(vec2(line.y, -line.x));
  turned *= sign(dot(turned, out2) + 1e-4);
  vPlace = at; vSheet = vec4(a, age, fell, left2.z); vOut = vec3(turned, abs(dot(vec3(turned.x, 0., turned.y), normalize(at - uEye)))); vThick = vec2(brink.w, left2.w);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.);
}`;
const SHEET_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tSheetA, tSheetB, tFall, tLace;
uniform float uTime, uLayer;
varying vec4 vSheet; varying vec3 vOut; varying vec2 vThick;
const float AGES[6] = float[6](${SHEET.ages.map((v) => v.toFixed(2)).join(", ")});
// How much water stands at a place of the sheet, from the two pictures nearest its age.
float waterAt(vec2 uv, float age) {
  vec3 a = texture2D(tSheetA, uv).rgb, b = texture2D(tSheetB, uv).rgb;
  float s[6] = float[6](a.r, a.g, a.b, b.r, b.g, b.b), v = s[0];
  for (int i = 0; i < 5; i++) v = mix(v, s[i + 1], smoothstep(AGES[i], AGES[i + 1], age));
  return -log(max(1. - v, .004)) / 1.6;
}
void main() {
  vec2 at = plane(), uv = pictureAt(at);
  float hidden = texture2D(tData, uv).b;
  if (hidden > .98) discard;
  float a = vSheet.x, age = vSheet.y, flow = vSheet.w, live = max(age, 0.);
  // The back sheet is other water: another place and time of the same pictures, run a little slower.
  float t = uTime - age;
  vec2 p = vec2((a + ${SHEET.from.toFixed(1)}) / ${SHEET.width.toFixed(1)}, t / ${SHEET.seconds.toFixed(1)});
  // The picture sways along the lip, there and back in no whole number of its turns, so none comes back in its place.
  p.x += .022 * sin(t * .47) + .012 * sin(t * .173);
  if (uLayer > .5) p = vec2(p.x + .021 * sin(t * .7), t / 9.7 + .413);
  float water = waterAt(p, live), beside;
#ifndef LEAN
  beside = waterAt(p + vec2(.006, .0), live);
#else
  beside = water - .10 * (water - .5);
#endif
  // The river comes over in pulses, and falls in fronts.
  float pulse = texture2D(tLace, vec2(a / 43., t / 13.7)).b;
  water *= .52 + 1.05 * pulse;
  water *= smoothstep(0., .5, flow) * mix(1.25, 1., smoothstep(.1, .8, live));
  float fine = texture2D(tLace, vec2(a / 4.1, t * 1.9 + a * .03)).g;
  water *= mix(1., .55 + .9 * fine, smoothstep(.5, 1.4, live) * .7);
  // Its two sides fray: streams come loose there and thin out.
  float frayed = vThick.y - (1.1 + 1.6 * live) * texture2D(tLace, vec2(a / 13., t / 3.1)).r - .5 * live * fine;
  water *= smoothstep(-.2, 1.1 + .5 * live, frayed);
  float dense = 1. - exp(-(uLayer > .5 ? 2.1 : THICK) * water);
  // Glass first: the river's own skin bends over and only then tears white.
#ifndef LEAN
  float tear = age + (texture2D(tLace, vec2(a / 9., t / 5.)).b - .5) * .42 + (texture2D(tLace, vec2(a / 2.7, t / 1.9)).r - .5) * .20 - .10 * (vThick.x - .8);
  tear += (texture2D(tLace, vec2(a / 21., t / 7.)).b - .5) * .35;
  float white = smoothstep(.10, .56, tear);
  white = max(white, .55 * smoothstep(.62, .95, texture2D(tLace, vec2(a / 3.3, t / 2.6)).r) * smoothstep(.06, .34, live));
#else
  vec3 rag = texture2D(tLace, vec2(a / 9., t / 5.)).rgb;
  float tear = age + (rag.b - .5) * .55 + (rag.r - .5) * .25 - .10 * (vThick.x - .8), white = smoothstep(.10, .56, tear);
#endif
  vec3 lit = unpackLight(texture2D(tFall, uv).rgb);
  // Its own shade: strands stand out of the sheet and shade what is behind and beside them.
  float relief = clamp((water - beside) * 2.6, -.5, .5), thick = smoothstep(.05, .75, water);
  float shade = clamp(.50 + .46 * thick + .55 * relief, .30, 1.22);
  if (uLayer > .5) shade *= .74;
  vec3 snow = SUN * .29 * shade * mix(.72, 1., smoothstep(0., 1.6, dot(lit, vec3(.333)))) * clamp(dot(lit, vec3(.333)) * .72, .16, 1.) + SKY * .42 * (.6 + .5 * shade);
  // Clear water: dark and green over the wet stone, with the sky on its bend.
  vec3 ray = normalize(vPlace - uEye);
#ifndef LEAN
  float ribs = texture2D(tLace, vec2(a / 5.7, t / 4.3)).g - .5;
#else
  float ribs = rag.g - .5;
#endif
  vec3 n = normalize(vec3(vOut.x, .9 / (1. + 2.4 * live), vOut.y) + vec3(-vOut.y, 0., vOut.x) * ribs * .8);
  float mirror = .02 + .98 * pow(1. - clamp(dot(n, -ray), .05, 1.), 5.);
  vec3 back = reflect(ray, n);
  vec3 glass = vec3(.050, .052, .030) * (.7 + .5 * lit) + skyAt(vec3(back.x, abs(back.y), back.z)) * mirror;
  float clear = (uLayer > .5 ? 0. : .80) * smoothstep(0., .3, flow) * smoothstep(.95, .35, live) * smoothstep(-.06, .02, age);
  float whiteCover = dense * white, cover = 1. - (1. - whiteCover) * (1. - clear * (1. - white * .6));
  vec3 c = (snow * whiteCover + glass * (1. - whiteCover) * clear * (1. - white * .6)) / max(cover, 1e-3);
  c = mix(c, AIR, airOver(length(vPlace - uEye), vPlace.y - SEA));
  float low = vPlace.y - SEA;
  // (Where a fold turns edge on it would end in a line.)
  cover *= smoothstep(-.8, 1.2, low) * smoothstep(.06, .62, vOut.z + (fine - .5) * .35);
  gl_FragColor = vec4(c, cover * (1. - hidden));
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
    float up = (9. + 17. * r.x * r.x) * (.55 + .45 * seed.w); vec2 way = vec2(cos(6.283 * r.y), sin(6.283 * r.y)) * (1.5 + 5.5 * r.z);
    at += vec3((r.w - .5) * 2.4 + way.x * t, .3 + up * t - 14. * t * t, (r.z - .5) * 2.4 + way.y * t);
    float going = up - 28. * t;
    size = vec2(1.1 + 2.6 * k + r.y, 1.3 + 2.8 * k + .09 * abs(going) + .8 * r.x);
    show = smoothstep(0., .10, k) * (1. - smoothstep(.45, 1., k)) * smoothstep(-1.5, .5, at.y - SEA);
  }
  vPlace = at + (uRight * corner.x * size.x + uUp * corner.y * size.y);
  vCorner = corner; vPuff = vec4(r.x + seed.x, r.y + seed.z, k, show);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlace, 1.);
}`;
const PUFF_FRAGMENT = `${LIGHT_GLSL}
${PLANE_GLSL}
uniform sampler2D tLace, tWater;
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
    cover = .30 * body * vPuff.w * smoothstep(.22, .85, n + .30 * body);
    c = SUN * .125 * (.55 + .7 * n) + SKY * .42;
  } else {
    // Spray, not smoke: torn into drops and threads, more air than water toward its rim and its end.
    vec2 q = vCorner * vec2(.17, .12) + vPuff.xy * 5.3; q.y -= .07 * vPuff.z;
    vec3 l = texture2D(tLace, q).rgb; float g = texture2D(tLace, q * 3.1 + .3).g;
#ifndef LEAN
    float f = texture2D(tLace, q * 7.3).g;
#else
    float f = g;
#endif
    float much = 1.25 * body + .85 * (l.r - .5) + .75 * (g - .5) + .8 * (f - .5) - .42 * vPuff.z;
    cover = .62 * vPuff.w * smoothstep(.12, .95, much) * smoothstep(0., .12, body);
    vec3 lit = unpackLight(texture2D(tWater, uv).rgb);
    c = SUN * .30 * (.45 + .75 * g) * clamp(.62 + .3 * dot(lit, vec3(.333)), .6, 1.) + SKY * .42;
  }
  c = mix(c, AIR, airOver(length(vPlace - uEye), vPlace.y - SEA));
  gl_FragColor = vec4(c, cover * (1. - hidden * (uMist > .5 ? .55 : 1.)));
}`;

// How finely a tier draws its water.
const DETAIL = Object.freeze({
  high: Object.freeze({ rows: 72, puffs: 220, mist: 18 }),
  lean: Object.freeze({ rows: 36, puffs: 60, mist: 4 }),
  balanced: Object.freeze({ rows: 48, puffs: 120, mist: 11 }),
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
    pours = (i) => brink[i * F + 6] > 0.25;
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
    if (q > 0.6) line.push([x + ux * FALL.throw * carry, z + uz * FALL.throw * carry, q]);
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
    flow = [],
    more = [];
  for (let i = 0; i < points; i++) {
    const [x, y, z, u, v, depth, foam, churn, edge] = river.subarray(i * F, (i + 1) * F);
    place.push(x, y, z);
    flow.push(u, v, depth, foam);
    more.push(churn, edge);
  }
  const geometry = new BufferGeometry();
  attribute(geometry, "position", 3, place);
  attribute(geometry, "flow", 4, flow);
  attribute(geometry, "more", 2, more);
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

// The falls from their loaded parts: `maps` (textures: rock, data, water, fall, sheetA, sheetB, lace,
// waves, plan), the unpacked `form` and the picture's reach `box`; `view` is the lens (falls-lens.js FALLS_VIEW). `root` stands in the estate's frame.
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
            THICK: tier === "lean" ? "4.8" : "3.6",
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
  add("FallsRiver", riverGeometry(form), RIVER_VERTEX, RIVER_FRAGMENT, {});
  const line = landingLine(form, view.sea),
    sheet = sheetGeometry(form, detail.rows, view.sea),
    puffs = puffGeometry(line, detail.puffs, random, view.sea),
    mist = puffGeometry(line, detail.mist, random, view.sea);
  add("FallsMistBehind", mist, PUFF_VERTEX, PUFF_FRAGMENT, { uMist: { value: 1 } });
  // (An upright phone goes without: every layer is paid for there.)
  if (tier !== "lean")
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
