// The film's river in Over the fault, the one shot that looks down on its last run (part of
// ?film=water; film-plain.js draws it in place of its other two). Its banks are the page's own
// broken slabs (coast-river.js coastBankGeometry()), so its bed, height, current and foam are read
// from the same picture as theirs, and what lies under it is that same bed, cut and lit anew at twice the size.
import { WIND_LAYER } from "./film-river.js";

const f = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6)));

export const FAULT = Object.freeze({
  // The page's own frame of that picture (coast-river.js COAST_RIVER; the tests hold them together).
  start: -119.2,
  size: Object.freeze([32, 12.5]),
  lip: 3.4,
  turn: 31.4,
  // Where the skin over the lip begins, feet up the course, how that grows across it, and how long it is.
  swing: Object.freeze([6.2, 0.72, 2.2]),
  height: Object.freeze([2.2, -1.45]),
  steep: 1.1,
  drift: 0.22,
  // Its own bed (images/film/water-fault.webp): the lit stone over the sun on it, 64 texels a foot.
  maps: Object.freeze({ rFault: [2048, 800] }),
  // The ripples: the wind's patches (film-water.js WIND) laid on the moving water.
  // [patch, feet a tile, turn, strength, its own drift (across, along) in feet a second].
  ripples: Object.freeze([
    Object.freeze(["B", 11, 0.3, 0.8, [0.1, 0.35]]),
    Object.freeze(["C", 4.3, 1.1, 1.3, [-0.16, 0.3]]),
    Object.freeze(["C", 1.9, -0.7, 1.2, [0.22, -0.25]]),
  ]),
  turned: Object.freeze({ B: -1.8504, C: -2.95 }),
  // Light lost by feet of water, and what the water itself gives back.
  absorb: Object.freeze([2.05, 2.08, 2.5]),
  body: Object.freeze([0.016, 0.015, 0.013]),
});

export const FAULT_BAKE = Object.freeze({
  rFault: `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);o=vec4(texelFetch(wTile,p,0).rgb,texelFetch(wTile,p+ivec2(0,${FAULT.maps.rFault[1]}),0).g);}`,
});
export const faultGlsl = (shape = FAULT) => {
  const edge = f(shape.size[1] / 2 - 0.15);
  return `uniform sampler2D rFault,waterRiver,waterRiverRun,waterSlabs;
vec2 faultUv(vec2 at){at.x=${f(shape.turn)}-abs(at.x-${f(shape.turn)});at.y=(${edge}-abs(${edge}-abs(at.y)))*sign(at.y);return at/vec2(${shape.size.map(f).join(",")})+vec2(0.,.5);}
float faultHeight(float v){return v*${f(shape.height[0])}+(${f(shape.height[1])});}
// The bed's stone under the open sky, and its share of the sun.
vec4 faultBed(vec2 uv,float bias){vec4 s=texture2D(rFault,uv,bias);return s*s*vec4(vec3(.5263),1.);}
`;
};
const rippled = ([patch, tile, turn, strength, [side, on]], i) => {
  const mat = (a) => {
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return `mat2(${[c, s, -s, c].map(f).join(",")})`;
    },
    k = ["mix(.7,1.2,gust)", "boil", "boil"][i];
  return `{vec4 x=texture(wWind,vec3(${mat(turn)}*(w+vec2(${f(side)},${f(on)})*t)/${f(tile)}+${f(0.37 * i)},${WIND_LAYER[`slope${patch}`]}.));float k=${f(strength)}*${k};v+=max(x.z-dot(x.xy,x.xy),0.)*k*k;gm+=x.xy*${mat(turn + FAULT.turned[patch])}*k;}`;
};
// Leaves c (the light) and T (the share of what lies under the skin that stays), as the skin's
// other rivers do. Uses film-plain.js's landLight() and mirrored() and film-river.js's riverClock().
export const faultMain = (shape = FAULT) => `{
vec2 at=vec2(vRiver.x+${f(-shape.start)},vRiver.y),up=normalize(vFlow.xy+1e-6),ac=vec2(-up.y,up.x);float lane=at.y;
// Over the slanted lip its streams swing round (film-falls.js wideLip()), each along a bend and not from one straight
// line into another; the bed under them lies where it is.
if(vFlow.w>1.5){at.y=dot(P.xz-pLip.xy,ac);lane=mix(at.y,lane,clamp((${f(shape.swing[0])}+${f(shape.swing[1])}*lane-at.x)/${f(shape.swing[2])},0.,1.));}
vec2 uv=faultUv(at);
vec4 m=texture2D(waterRiver,uv),run=texture2D(waterRiverRun,uv);
float z0=faultHeight(m.b),near_=at.x-${f(shape.lip)},t=seaTime,D0=max(-z0,0.),still=smoothstep(0.,.30,D0),thin=smoothstep(-.02,.14,D0),lip_=smoothstep(-1.2,2.8,near_);
float tau=riverClock(max(near_,-3.))+(run.b*4.-1.)*${f(shape.drift)},name=lane+run.a*2.-1.,slow=mix(.5,1.,clamp(near_,0.,14.)/14.);
vec2 w=vec2(name,(tau+t)*3.2);
float gust=seaNoise(vec2(w.x*.55+3.,w.y*.16)),boil=mix(.45,1.35,smoothstep(.25,.75,gust*.6+seaNoise(vec2(w.x*1.5,w.y*.45+7.))*.4));
vec2 gm=vec2(0.);float v=.0004;
${shape.ripples.map(rippled).join("\n")}
gm*=mix(.35,1.,mix(thin,still,.4));gm.y*=slow;
vec2 gs=(run.rg*2.-1.)*${f(shape.steep)}*vec2(at.x>${f(shape.turn)}?-1.:1.,1.)*mix(.16,.42,(boil-.45)/.9);
vec2 g2=vec2(gs.x+gm.y,gs.y+gm.x),g=up*g2.x+ac*g2.y;
vec3 N=normalize(n+vec3(-g.x,0.,-g.y));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=.02+.98*pow(max(1.-ne,1e-4),5.*exp(-2.69*s))/(1.+22.7*v*s);
// The bed, bent through the surface.
vec3 B=refract(V,N,.75);float lean=min(length(B.xz)/max(-B.y,.2),1.4);vec2 way=normalize(B.xz+1e-6)*lean;way=vec2(dot(way,up),dot(way,ac));
float D1=max(-faultHeight(texture2D(waterRiver,faultUv(at+way*D0*.8)).b),0.),D=mix(D0,D1,.6*smoothstep(0.,.12,D0));
vec4 bed=faultBed(faultUv(at+way*D),-.5);
float cloud=cloudBreak(P.xz),share=bed.a*min(seaKey.y/.242,1.4)*mix(.25,1.,cloud),keepSun=seaSun;vec3 key=seaKeyColor*.36*seaSun;seaSun=0.;vec3 sky3=landLight(vec3(0.,1.,0.),P,sky,lampOn);seaSun=keepSun;
sky3=mix(sky3,vec3(dot(sky3,vec3(.2126,.7152,.0722)))*vec3(1.06,1.,.92),.6)*mix(.66,1.,cloud);
// The ripples gather what light comes down into moving threads on the bed.
vec4 cz=texture(wWind,vec3((w+vec2(.2,.3)*t)/2.6+.2,${WIND_LAYER.slopeC}.)),cy=texture(wWind,vec3(mat2(.6,.8,-.8,.6)*(w-vec2(.2,.1)*t)/3.7,${WIND_LAYER.slopeC}.));
float net=mix(1.,.55+.9*pow(clamp(1.9-(cz.w+cy.w)*.5,0.,1.7),3.),smoothstep(.04,.3,D)*(1.-smoothstep(.7,1.4,D)));
float path=D*sqrt(1.+lean*lean);vec3 gone=exp(-path*vec3(${shape.absorb.map(f).join(",")}));
vec3 body=bed.rgb*vec3(1.06,.97,.95)*mix(.40,.50,smoothstep(0.,.06,D)+smoothstep(.12,.5,z0))*(sky3*.9+key*share*net*1.6)*gone+vec3(${shape.body.map(f).join(",")})*(sky3+key*.3)*(1.-gone);
// What it mirrors: the open sky on the side of every ripple that leans from the lens. (So steep a look finds little of
// it on real water; its ripples count double here, or nothing would show that it runs.)
vec3 Ns=normalize(n+vec3(-g.x,0.,-g.y)*2.4),Rs=reflect(V,Ns);Rs.y=abs(Rs.y)+.01;vec3 refl=mirrored(normalize(Rs),.05+.9*s)*(F+.40*smoothstep(.03,.30,-dot(g,normalize(E.xz))))*mix(.4,1.,thin);
refl=mix(refl,dot(refl,vec3(.2126,.7152,.0722))*vec3(.98,1.,1.06),.7);
vec3 glit=seaGGX(Ns,E,sqrt(v+.012),.02)*cloud;{float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=.6*(1.-exp(-gY/.6))/max(gY,1e-5);}
vec3 water=body*(1.-F)+(refl+glit)*(1.-.35*b);
// White water.
float A=min(m.a*m.a*mix(.26,.60,(boil-.45)/.9)*mix(.62,1.15,smoothstep(.32,.66,seaNoise(vec2(w.x*.9+11.,w.y*.33)))),.36);
// (A few flecks ride the open water between, so the eye sees it run.)
A=max(A,.16*smoothstep(.55,.8,seaNoise(vec2(w.x*1.3+40.,w.y*.5))*.6+seaNoise(vec2(w.x*3.7,w.y*1.3+9.))*.4)*thin);
A=max(A,(1.-smoothstep(-1.4,2.2,near_))*(.05+.50*smoothstep(.40,.72,seaNoise(vec2(at.y*2.3+3.,(tau+t)*1.7))*.6+seaNoise(vec2(at.y*6.1,(tau+t)*2.9))*.4)));
vec2 torn=vec2(seaNoise(w*vec2(2.1,1.3)),seaNoise(w.yx*vec2(1.7,2.4)+5.))-.5,fu=vec2((name+torn.x*.22)/8.533333,(tau+t+torn.y*.16)/10.24),fm=texture2D(rFoam,fu*2.3+.37,-.5).rg;
float rank=.5+.17*texture2D(rFoam,fu,1.).r+.38*fm.r+.24*(texture2D(rFoam,fu*vec2(4.3,3.9)+.61,-.5).r-.1)+.26*(seaNoise(w*vec2(5.3,3.1))-.5);
float wet=smoothstep(-.012,.045,-z0),white=smoothstep(1.-A-.30,1.-A+.36,rank)*smoothstep(.006,.08,A)*wet;
white=mix(white,A*.8*wet,smoothstep(.06,.4,fp));
vec3 froth=(sky3*.62+key*.242*2.2*fm.g*fm.g*2.*.75)*vec3(1.03,.98,.87)*(1.-.5*b);
vec3 c2=mix(water,froth*1.2,white*.76);
float keep_=step(.5,vFlow.w)*(1.-smoothstep(.09,.17,z0));
// (Past the left bank the picture holds no bed: the lip's water ends there, over the page's own broken stone.)
{float far_=at.y+.6*(seaNoise(P.xz*2.3)-.5)+.4*(seaNoise(P.xz*6.1)-.5)-mix(2.3,2.9,smoothstep(6.4,7.8,at.x));keep_*=1.-smoothstep(0.,.35,far_)*(1.-smoothstep(9.,9.6,at.x));}
if(vFlow.w>1.5)keep_*=1.-max(1.-smoothstep(0.,.30,vFlow.z),smoothstep(.35,1.,vRiver.w));
// Between the bank's pieces, where no water comes, the eye meets wet stone deep in their shade, never the bare ground.
else{c2=mix(vec3(.43,.322,.238)*(.05+.16*seaNoise(P.xz*4.7)*seaNoise(P.xz*13.))*sky3,c2,keep_);keep_=step(.5,vFlow.w);}
c=c2*keep_;T=1.-keep_;}`;
