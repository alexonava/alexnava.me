// The sky's clouds: few, large, calm masses with real billows, eroded edges and natural shade.
// Path-traced volumetric plates (cloud-plate.js) lie on the sky shell, their colour their own,
// premultiplied over the sky's gradient, and seen from the lens, so the clouds stand at a
// cloud's distance and never slide with the camera.

// Each plate runs once round the sky and from the horizon to the zenith, u the azimuth and v
// the altitude, but spends its pixels where its shot looks: `az` the middle azimuth (degrees),
// `half` the half width of the fine window and `share` the part of the width it takes; `alt`
// the fine band's altitudes (degrees) and `band` the shares of the height below and in it.
// `sun`: the shown sun's azimuth as rendered, which the plate follows (none: its sun is never
// in frame); The watch's is the moon's place (`moon`), about which the air scatters nothing. `fill`: what the amber horizon lends the rocks, the sand and the sea
// (HORIZON_FILL). A plate rendered anew needs its files and its own figures here.
export const PLATE_WINDOWS = Object.freeze({
  watch: { az: 155, half: 54, share: 0.84, alt: [3, 54], band: [0.03, 0.9], sun: 180, moon: true },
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
  "close-up": { az: 14, half: 40, share: 0.82, alt: [0, 33], band: [0, 0.88], sun: 58.5 },
  "root-and-lantern": {
    az: 52,
    half: 36,
    share: 0.82,
    alt: [0, 22],
    band: [0, 0.86],
    sun: 45.8,
    fill: 0.6,
  },
});
const RAD = Math.PI / 180;
// The window as the shader reads it: [middle, knee, inner slope, outer slope] over half a turn,
// then [low knee, high knee] and the three slopes over a quarter turn.
export function plateWarp(key) {
  const { az, half, share, alt, band } = PLATE_WINDOWS[key],
    knee = half / 180,
    lo = alt[0] / 90,
    hi = alt[1] / 90;
  return {
    turn: [az * RAD, knee, share / knee, (1 - share) / (1 - knee)],
    rise: [lo, hi, lo > 0 ? band[0] / lo : band[1] / (hi - lo), band[1] / (hi - lo)],
    top: [lo > 0 ? band[0] : 0, (1 - band[0] - band[1]) / (1 - hi)],
  };
}

// The clouds' calm drift past the sun (radians at the sky's clock, still under reduced motion):
// one degree either way over five minutes, at most about 0.7 CSS px/s, so none covers the sun.
export const cloudDrift = (seconds) => RAD * Math.sin((seconds * Math.PI) / 150);

// cloudPlate(view): the plate's premultiplied colour and cover along a view direction. Its u
// wraps at one azimuth, so it is read with the smaller of the plain and the half-turned u's
// gradients, or the mip jump there draws a dashed line up the sky.
export const CLOUD_GLSL = `uniform sampler2D uCloudMap;uniform float uCloudMix,uPlateTurn;
uniform vec4 uPlateAz,uPlateAlt,uPlateSun;uniform vec2 uPlateTop;
vec4 cloudPlate(vec3 view){
float a=(view.x*view.x+view.z*view.z<1e-10?0.:atan(view.z,view.x))-uPlateTurn-uPlateAz.x;
a=(fract(a*.15915494+.5)-.5)*2.;
float s=a<0.?-1.:1.,q=abs(a);
float u=.5+.5*s*(q<uPlateAz.y?q*uPlateAz.z:1.-(1.-q)*uPlateAz.w);
float e=asin(clamp(view.y,0.,1.))*.63661977;
float h=e<uPlateAlt.x?e*uPlateAlt.z:(e<uPlateAlt.y?uPlateTop.x+(e-uPlateAlt.x)*uPlateAlt.w:1.-(1.-e)*uPlateTop.y);
vec2 cu=vec2(u,1.-h);
#if __VERSION__>=300
vec2 w=vec2(fract(cu.x+.5),cu.y),gX=dFdx(cu),gY=dFdy(cu),hX=dFdx(w),hY=dFdy(w);
if(abs(hX.x)<abs(gX.x))gX.x=hX.x;if(abs(hY.x)<abs(gY.x))gY.x=hY.x;
return textureGrad(uCloudMap,cu,gX,gY);
#else
return texture2D(uCloudMap,cu);
#endif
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
export const cloudsMain = (shell) => {
  const [near, nearReach, far, farReach] = SUN_SCATTER,
    lift = (1 / shell).toFixed(6);
  return `if(uCloudMix>0.){
vec3 lookAt=normalize(vWorldPosition-cameraPosition);
vec4 cp=cloudPlate(lookAt)*uCloudMix;
// Behind the text the frame's knee brings pale cloud down to the sky's own brightness, where
// cream reads green beside amber: the clouds there lean to rose first.
cp.rgb*=mix(vec3(1.),vec3(1.035,.975,.985),cloudTextAt(vCloudClip));
col=col*(1.-cp.a)+cp.rgb*${lift};
float away=degrees(acos(clamp(dot(lookAt,uPlateSun.xyz),-1.,1.)));
vec3 shine=vec3(1.,.66,.34)*(${near.toFixed(3)}*exp(-away/${nearReach.toFixed(1)})+${far.toFixed(3)}*exp(-away/${farReach.toFixed(1)}))*uPlateSun.w;
col+=shine*max(1.-col*${shell.toFixed(3)},0.)*${lift};
}
`;
};
