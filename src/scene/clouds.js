// The sky's clouds: few, large, calm masses with real billows, eroded edges and natural shade.
// Path-traced volumetric plates (cloud-plate.js) lie on the sky shell, their colour their own,
// premultiplied over the sky's gradient, and seen from the lens, so the clouds stand at a
// cloud's distance and never slide with the camera.

// Each plate runs once round the sky and from the horizon to the zenith, u the azimuth and v
// the altitude, but spends its pixels where its shot looks: `az` the middle azimuth (degrees),
// `half` the half width of the fine window and `share` the part of the width it takes; `alt`
// the fine band's altitudes (degrees) and `band` the shares of the height below and in it.
// `sun`: the shown sun's azimuth as rendered, which the plate follows (none: its sun is never
// in frame); The watch's stands where no body is drawn (`bare`), about which the air scatters nothing. `fill`: what the amber horizon lends the rocks, the sand and the sea
// (HORIZON_FILL). `watch-phone` is The watch's for upright phones, whose lens sees a sixth of the
// width: its one cloud, near enough to show its smallest billows. `flow`: how far, at most, a place
// moves on the way to the plate's later state (a share of the plate; see CLOUD_GROWTH). `far`: how
// much of the thin far layer shows (CLOUD_FAR). `aside`: the window a phone turned on its side holds the
// upright plate in until the wide one is here: larger, so its cut edge stays out of the frame. A plate rendered anew needs its files and its own figures here.
export const PLATE_WINDOWS = Object.freeze({
  watch: {
    az: 155,
    half: 54,
    share: 0.84,
    alt: [3, 54],
    band: [0.03, 0.9],
    sun: 180,
    bare: true,
    flow: 0.025,
    far: 1,
  },
  "watch-phone": {
    az: 184.9,
    half: 9.7,
    share: 0.88,
    alt: [5, 26],
    band: [0.03, 0.92],
    sun: 180,
    bare: true,
    flow: 0.05,
    far: 1,
    aside: { az: 186.9, half: 15.5, alt: [5, 38.5] },
  },
  moon: { az: 85, half: 72, share: 0.86, alt: [0, 27], band: [0, 0.88], fill: 7 },
  "broken-coast": {
    az: 52,
    half: 40,
    share: 0.86,
    alt: [0, 14],
    band: [0, 0.9],
    sun: 59.2,
    fill: 11,
  },
});
const RAD = Math.PI / 180;
// The window as the shader reads it: [middle, knee, inner slope, outer slope] over half a turn,
// then [low knee, high knee] and the three slopes over a quarter turn.
export function plateWarp(key, aside = false) {
  const own = PLATE_WINDOWS[key],
    { az, half, share, alt, band } = aside ? { ...own, ...own.aside } : own,
    knee = half / 180,
    lo = alt[0] / 90,
    hi = alt[1] / 90;
  return {
    turn: [az * RAD, knee, share / knee, (1 - share) / (1 - knee)],
    rise: [lo, hi, lo > 0 ? band[0] / lo : band[1] / (hi - lo), band[1] / (hi - lo)],
    top: [lo > 0 ? band[0] : 0, (1 - band[0] - band[1]) / (1 - hi)],
  };
}

// The clouds' drift past the sun (radians, `seconds` after the shot's cut): always the same way, from a
// little before the plate's own place to past it, a fourteenth of a degree a second as the shot
// opens and ever slower, so that however long a view is held they stay within a degree of it.
export const cloudDrift = (seconds) => RAD * (1 - 1.6 * Math.exp(-seconds / 22));
// The watch's clouds grow: a second picture of the same clouds a little later (`-later`) and the way
// each place goes from one to the other (`-flow`, two planes, half grey standing still). Each picture
// is carried along that way, so that edges and folds lie on one another as the light and the new
// billows of the later one come up in them, each part of the cloud in its own time (`stagger`), never
// the whole at once. It runs `seconds` from the cut, ever slower, and stays there.
export const CLOUD_GROWTH = Object.freeze({ seconds: 26, stagger: 0.8 });
export const cloudGrowth = (seconds) =>
  1 - (1 - Math.min(1, Math.max(0, seconds) / CLOUD_GROWTH.seconds)) ** 2;
// Higher clouds are nearer and pass faster: over these altitudes (degrees) they gain this share.
export const CLOUD_NEARER = Object.freeze({ from: 8, to: 46, share: 0.8 });
// The masses billow: broad swellings and smaller heads on them, each a slow noise whose slope pushes
// the plate's own edges and folds out and in (never a second picture faded over the first, which would
// blur them), so their shape changes and never comes round again. cell: degrees across; swing: how
// far it pushes, about (degrees); turn: how fast it changes (radians a second); rise: how fast it climbs
// through the mass (degrees a second). Low, far clouds keep `far` of it. light: how much the sun on
// a mass comes and goes with the broad ones.
export const CLOUD_ROLL = Object.freeze({
  layers: Object.freeze([
    Object.freeze({ cell: 12, swing: 0.32, turn: 0.13, rise: 0 }),
    Object.freeze({ cell: 4.6, swing: 0.06, turn: 0.22, rise: 0.06 }),
  ]),
  far: 0.3,
  near: 24,
  light: 0.1,
});
// Far above and behind The watch's masses a thin sheet of high cloud, drawn out along the wind, drifts
// at a third of their pace: it is there to set them forward, and stays barely seen. light: the colour
// it leans to, and how far at most; along, across: its streaks a unit of the sheet; pace: units a second.
export const CLOUD_FAR = Object.freeze({
  light: Object.freeze([0.5, 0.39, 0.42]),
  most: 0.2,
  along: 0.55,
  across: 2.1,
  pace: 0.0011,
});
const float = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6)));
// The noise's mean slope a cell (simplex noise whose lattice gradients turn, each at its own pace).
const ROLL_SLOPE = 2.571;
const CLOUD_ROLL_GLSL = `uniform float uCloudTime;
float cloudHash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 cloudNoise(vec2 p,float a){
vec2 i=floor(p+dot(p,vec2(.3660254))),x0=p-i+dot(i,vec2(.2113249)),o=x0.x>x0.y?vec2(1.,0.):vec2(0.,1.),x1=x0-o+.2113249,x2=x0-.5773503;
vec3 h=vec3(cloudHash(i),cloudHash(i+o),cloudHash(i+1.)),r=h*6.2831853+a*(h-.5)*4.;
vec2 g0=vec2(cos(r.x),sin(r.x)),g1=vec2(cos(r.y),sin(r.y)),g2=vec2(cos(r.z),sin(r.z));
vec3 t=max(.5-vec3(dot(x0,x0),dot(x1,x1),dot(x2,x2)),0.),t2=t*t,t4=t2*t2,gx=vec3(dot(g0,x0),dot(g1,x1),dot(g2,x2)),m=-8.*t2*t*gx;
return 70.*vec3(dot(t4,gx),m.x*x0+m.y*x1+m.z*x2+t4.x*g0+t4.y*g1+t4.z*g2);}
// How far (degrees of azimuth and altitude) the plate is read aside at p, and the broad swelling's own height.
vec3 cloudRoll(vec2 p){
float near=mix(${float(CLOUD_ROLL.far)},1.,smoothstep(0.,${float(CLOUD_ROLL.near)},p.y));vec3 n,d=vec3(0.);
${CLOUD_ROLL.layers
  .map(
    ({ cell, swing, turn, rise }, i) =>
      `n=cloudNoise(vec2(p.x,p.y-${float(rise)}*uCloudTime)/${float(cell)}+${float(i * 7.3)},${float(turn)}*uCloudTime);d+=vec3(${float(swing / ROLL_SLOPE)}*n.yz,${i ? "0." : "n.x"});`,
  )
  .join("\n")}
return vec3(near*d.xy,d.z);}
`;

// cloudPlate(view): the plate's premultiplied colour and cover along a view direction. Its u
// wraps at one azimuth, so it is read with the smaller of the plain and the half-turned u's
// gradients, or the mip jump there draws a dashed line up the sky.
export const CLOUD_GLSL = `${CLOUD_ROLL_GLSL}uniform sampler2D uCloudMap,uCloudNext,uCloudFlow;uniform float uCloudMix,uPlateTurn,uCloudDrift,uCloudGrow,uCloudReach,uCloudFar;
uniform vec4 uPlateAz,uPlateAlt,uPlateSun;uniform vec2 uPlateTop;
vec4 cloudPlate(vec3 view){
float a=(view.x*view.x+view.z*view.z<1e-10?0.:atan(view.z,view.x))-uPlateTurn-uPlateAz.x;
a=(fract(a*.15915494+.5)-.5)*2.;
float e=asin(clamp(view.y,0.,1.))*.63661977;
vec3 roll=cloudRoll(vec2(a*180.,e*90.));
a+=roll.x*.0055555556-uCloudDrift*.31830989*smoothstep(${float(CLOUD_NEARER.from / 90)},${float(CLOUD_NEARER.to / 90)},e);
e=clamp(e+roll.y*.011111111,0.,1.);
float s=a<0.?-1.:1.,q=abs(a);
float u=.5+.5*s*(q<uPlateAz.y?q*uPlateAz.z:1.-(1.-q)*uPlateAz.w);
float h=e<uPlateAlt.x?e*uPlateAlt.z:(e<uPlateAlt.y?uPlateTop.x+(e-uPlateAlt.x)*uPlateAlt.w:1.-(1.-e)*uPlateTop.y);
vec2 cu=vec2(u,1.-h);
#if __VERSION__>=300
vec2 w=vec2(fract(cu.x+.5),cu.y),gX=dFdx(cu),gY=dFdy(cu),hX=dFdx(w),hY=dFdy(w);
if(abs(hX.x)<abs(gX.x))gX.x=hX.x;if(abs(hY.x)<abs(gY.x))gY.x=hY.x;
#define PLATE(map,at) textureGrad(map,at,gX,gY)
#else
#define PLATE(map,at) texture2D(map,at)
#endif
vec4 c;
if(uCloudGrow>0.){
vec2 way=(texture2D(uCloudFlow,cu).rg-.50196)*2.*uCloudReach;
float turned=smoothstep(0.,1.,uCloudGrow*${float(1 + CLOUD_GROWTH.stagger)}-${float(CLOUD_GROWTH.stagger)}*clamp(.5+.5*roll.z,0.,1.));
c=mix(PLATE(uCloudMap,cu-way*uCloudGrow),PLATE(uCloudNext,cu+way*(1.-uCloudGrow)),turned);
}else c=PLATE(uCloudMap,cu);
c.rgb*=1.+${float(CLOUD_ROLL.light)}*roll.z;return c;
}
`;
// The sky about these plates is nearly clear: what it lends the rocks, the sand and the sea (the
// captured environment only, night-environment.js) keeps the amber of its horizon.
export const HORIZON_FILL = `if(uHorizonFill>0.)col+=vec3(.5,.2,.085)*uHorizonFill*exp(-abs(direction.y)*3.);
`;
// The air's own forward scatter about the shown sun (uPlateSun: its direction from the lens,
// w 1), [near gain, its degrees, far gain, its degrees]: smooth, over cloud and sky alike,
// never a ray; the disc stays the solar body's.
export const SUN_SCATTER = Object.freeze([0.22, 4.2, 0.046, 16.5]);
// Lays the clouds and the scatter over the sky's gradient `col`, which the shell still scales
// by its opacity (`shell`).
const FAR_GLSL = (lift) => `if(uCloudFar>0.&&cp.a<.99&&lookAt.y>0.){
vec2 sheet=lookAt.xz/(lookAt.y+.12);
sheet=vec2(sheet.x*.42+sheet.y*.9075+${float(CLOUD_FAR.pace)}*uCloudTime,sheet.y*.42-sheet.x*.9075);
vec3 broad=cloudNoise(sheet*vec2(${float(CLOUD_FAR.along)},${float(CLOUD_FAR.across)}),0.);
float thin=.5+.5*broad.x+.22*cloudNoise(sheet*vec2(${float(CLOUD_FAR.along * 3)},${float(CLOUD_FAR.across * 3.4)})+.12*broad.yz+5.,0.).x;
thin=smoothstep(.35,1.15,thin)*smoothstep(.06,.2,lookAt.y)*(1.-smoothstep(.55,.85,lookAt.y));
col=mix(col,vec3(${CLOUD_FAR.light.map(float).join(",")})*${lift},${float(CLOUD_FAR.most)}*uCloudFar*thin);
}`;
export const cloudsMain = (shell) => {
  const [near, nearReach, far, farReach] = SUN_SCATTER,
    lift = (1 / shell).toFixed(6);
  return `if(uCloudMix>0.){
vec3 lookAt=normalize(vWorldPosition-cameraPosition);
vec4 cp=cloudPlate(lookAt)*uCloudMix;
// Behind the text the frame's knee brings pale cloud down to the sky's own brightness, where
// cream reads green beside amber: the clouds there lean to rose first.
cp.rgb*=mix(vec3(1.),vec3(1.035,.975,.985),cloudTextAt(vCloudClip));
${FAR_GLSL(lift)}
col=col*(1.-cp.a)+cp.rgb*${lift};
float away=degrees(acos(clamp(dot(lookAt,uPlateSun.xyz),-1.,1.)));
vec3 shine=vec3(1.,.66,.34)*(${near.toFixed(3)}*exp(-away/${nearReach.toFixed(1)})+${far.toFixed(3)}*exp(-away/${farReach.toFixed(1)}))*uPlateSun.w;
col+=shine*max(1.-col*${shell.toFixed(3)},0.)*${lift};
}
`;
};
