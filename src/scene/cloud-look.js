// The sky's clouds. `blend` (the default) is film's few, large, calm masses with photoreal's
// billows, eroded edges and natural shade; ?clouds=film|photoreal|painted shows the looks it was
// chosen between. `painted` is the cel sky (estate-sky.js). The others put path-traced volumetric
// plates on the same shell: their colour is the plate's own (no two-tone ramp), premultiplied over
// the sky's gradient, and seen from the lens, so the clouds stand at a cloud's distance and never
// slide with the camera.
export const CLOUD_LOOKS = Object.freeze(["blend", "film", "photoreal", "painted"]);
export function readCloudLook(search = globalThis.location?.search ?? "") {
  const value = new URLSearchParams(search).get("clouds");
  return CLOUD_LOOKS.includes(value) ? value : CLOUD_LOOKS[0];
}

// Each plate still runs once round the sky and from the horizon to the zenith, u the azimuth
// and v the altitude, but spends its pixels where its shot looks: `az` the middle azimuth
// (degrees), `half` the half width of the fine window and `share` the part of the width it
// takes; `alt` the fine band's altitudes (degrees) and `band` the shares of the height below,
// in and above it. `sun`: the shown sun's azimuth as rendered, which the plate follows.
export const PLATE_WINDOWS = Object.freeze({
  watch: { az: 155, half: 54, share: 0.84, alt: [3, 54], band: [0.03, 0.9], sun: 180 },
  moon: { az: 85, half: 72, share: 0.86, alt: [0, 27], band: [0, 0.88] },
  "close-up": { az: 14, half: 40, share: 0.82, alt: [0, 33], band: [0, 0.88], sun: 12.2 },
  "root-and-lantern": { az: 52, half: 36, share: 0.82, alt: [0, 22], band: [0, 0.86], sun: 45.8 },
  "broken-coast": { az: 52, half: 40, share: 0.86, alt: [0, 14], band: [0, 0.9], sun: 59.2 },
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

export const CLOUD_LOOK_GLSL = `uniform sampler2D uCloudMap;uniform float uCloudMix,uPlateTurn;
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
// The camera's white on the star in these looks (solar-body.js SOLAR_LOOK.white): a pale gold
// disc, so among real clouds it never reads as a moon.
// `bloom` where the frame's bloom adds its own light to the disc, `plain` where none draws
// (balanced and below), so every tier shows the same pale gold.
export const LOOK_SUN_WHITE = Object.freeze({
  bloom: Object.freeze([1.7, 0.55, 0.26]),
  plain: Object.freeze([1.7, 0.7, 0.385]),
});
// The low suns' sky is nearly clear in these looks: what it lends the rocks, the sand and the sea
// (the captured environment only, night-environment.js) keeps the amber of its horizon.
export const LOOK_LOW_FILL = `if(uLowFill>0.)col+=vec3(.5,.2,.085)*uLowFill*exp(-abs(direction.y)*3.);
`;
// Over the sky's gradient `col` (still to be scaled by the shell's opacity, `shell`).
// The air's own forward scatter about the shown sun (uPlateSun: its direction from the lens, w 1),
// smooth, over cloud and sky alike; never a ray, and the disc stays the solar body's.
export const LOOK_GLOW = Object.freeze({
  photoreal: Object.freeze([0.2, 4, 0.04, 16]),
  film: Object.freeze([0.25, 4.5, 0.055, 17]),
  blend: Object.freeze([0.22, 4.2, 0.046, 16.5]),
});
export const cloudLookMain = (shell, look) => `if(uCloudMix>0.){
vec3 lookAt=normalize(vWorldPosition-cameraPosition);
vec4 cp=cloudPlate(lookAt)*(uClouds*uCloudMix);
// Behind the text the frame's knee brings pale cloud down to the sky's own brightness, where
// cream reads green beside amber: the clouds there lean to rose first.
cp.rgb*=mix(vec3(1.),vec3(1.035,.975,.985),cloudTextAt(vCloudClip));
col=col*(1.-cp.a)+cp.rgb*${(1 / shell).toFixed(6)};
float away=degrees(acos(clamp(dot(lookAt,uPlateSun.xyz),-1.,1.)));
vec3 shine=vec3(1.,.66,.34)*(${LOOK_GLOW[look][0].toFixed(3)}*exp(-away/${LOOK_GLOW[look][1].toFixed(1)})+${LOOK_GLOW[look][2].toFixed(3)}*exp(-away/${LOOK_GLOW[look][3].toFixed(1)}))*uPlateSun.w;
col+=shine*max(1.-col*${shell.toFixed(3)},0.)*${(1 / shell).toFixed(6)};
}
`;
