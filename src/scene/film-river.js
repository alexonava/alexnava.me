// The river's last run, seen from above (part of ?film=water; laid on the ground by
// film-plain.js). Its bed and banks were path traced, its current and the waves that stand on
// it solved over that very bed (Assets/.../film/water/elements/river): one picture, made here
// into three maps the card can filter. The page moves the water, bends the bed through it,
// and lights it with the scene's own sun and sky.
const f = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6)));

export const RIVER = Object.freeze({
  // The picture's frame, feet: the course's own length s at its least edge (the lip lies 3.4 ft
  // up from there), how much river it holds, how far across (the course's middle in its middle).
  start: -119.2,
  size: Object.freeze([24, 12 + 2 / 3]),
  lip: 3.4,
  // Past here the picture runs back on itself (its bed is stones either way), and beyond the
  // fade the plain river of film-plain.js takes over, out of every shot's sight.
  turn: 23.4,
  fade: Object.freeze([32, 38]),
  // The three maps: their size and where their planes lie in the picture.
  maps: Object.freeze({ rBed: [1152, 608], rForm: [576, 304], rClock: [288, 152] }),
  // One tile of foam: feet across the streams, seconds along them.
  foam: Object.freeze([8 + 8 / 15, 10.24]),
});

// The wind's patches (film-water.js WIND) share one map, a layer each: how far patches A and B move the
// water, and all three's slopes. A shader may read 16 maps, and the sea needs nearly every one.
export const WIND_LAYER = Object.freeze({ moveA: 0, slopeA: 1, moveB: 2, slopeB: 3, slopeC: 4 });
export const WIND_MAP = "uniform highp sampler2DArray wWind;";

const HEAD = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
vec4 at(int x,int y){return texelFetch(wTile,ivec2(gl_FragCoord.xy)+ivec2(x,y),0);}`;
// Each map's own bake, run once (film-water.js createWaterPasses().bake()).
export const RIVER_BAKE = Object.freeze({
  rBed: `${HEAD}void main(){o=vec4(at(0,0).rgb,at(0,608).g);}`,
  rForm: `${HEAD}void main(){o=vec4(at(0,1216).g,at(576,1216).g,at(0,1520).g,at(576,1520).g);}`,
  // (Smoothed over five points: the picture's own packing would shake the streams.)
  rClock: `${HEAD}vec2 near(ivec2 d){ivec2 q=clamp(ivec2(gl_FragCoord.xy)+d,ivec2(0),ivec2(287,151));return vec2(texelFetch(wTile,q+ivec2(0,1824),0).g,texelFetch(wTile,q+ivec2(288,1824),0).g);}
void main(){vec3 s=vec3(0.);for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){float k=exp(-float(x*x+y*y)*.18);s+=vec3(near(ivec2(x,y))*k,k);}o=vec4(s.xy/s.z,0.,1.);}`,
});

export const riverGlsl = `uniform sampler2D rBed,rForm,rClock,rFoam;
// Its place in the picture (feet up the course, feet across), and how far the picture reaches.
vec2 riverPlace(){return vec2(vRiver.x+${f(-RIVER.start)},vRiver.y);}
float riverHas(vec2 at){return (1.-smoothstep(${RIVER.fade.map(f).join(",")},at.x))*smoothstep(.5,2.6,at.x)*(1.-smoothstep(5.9,6.3,abs(at.y)));}
vec2 riverUv(vec2 at){at.x=${f(RIVER.turn)}-abs(at.x-${f(RIVER.turn)});return at/vec2(${RIVER.size.map(f).join(",")})+vec2(0.,.5);}
float riverHeight(vec4 m){return m.r*2.2-1.45;}
// Seconds a place's water still has to the lip, on the plain channel (its own shift is in rClock).
float riverClock(float x){return x<14.?3.156*(exp(x/20.2)-1.):3.156+(x-14.)*.3125;}
`;

// The current's ripples: three of the wind's own patches (film-water.js WIND) laid on the moving
// water, each its own way and at its own pace. [patch, feet a tile, turn, strength, its own drift
// (across, along) in feet a second]. turned: how each patch's slopes lie to its picture.
export const RIVER_RIPPLES = Object.freeze({
  turned: Object.freeze({ B: -1.8504, C: -2.95 }),
  // The share of the solved current's own lead and lag that what it carries shows.
  drift: 0.22,
  layers: Object.freeze([
    Object.freeze(["B", 15, 0.3, 0.75, [0.1, 0.35]]),
    Object.freeze(["C", 5.1, 1.1, 1.5, [-0.16, 0.3]]),
    Object.freeze(["C", 2.3, -0.7, 1.35, [0.22, -0.25]]),
  ]),
});
const rippled = ([patch, tile, turn, strength, [side, on]], i) => {
  const mat = (a) => {
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return `mat2(${[c, s, -s, c].map(f).join(",")})`;
    },
    k = ["mix(.7,1.2,gust)", "boil", "boil"][i];
  return `{vec4 x=texture(wWind,vec3(${mat(turn)}*(w+vec2(${f(side)},${f(on)})*t)/${f(tile)}+${f(0.37 * i)},${WIND_LAYER[`slope${patch}`]}.));float k=${f(strength)}*${k};v+=max(x.z-dot(x.xy,x.xy),0.)*k*k;gm+=x.xy*${mat(turn + RIVER_RIPPLES.turned[patch])}*k;}`;
};

// c: the light that leaves this place, T: the share of what lies under the skin that stays.
// Uses film-plain.js's own landLight(), mirrored() and the page's sea functions.
export const riverMain = `{
vec2 at=riverPlace(),up=normalize(vFlow.xy+1e-6),ac=vec2(-up.y,up.x),uv=riverUv(at);
vec4 form=texture2D(rForm,uv),wide=texture2D(rForm,uv,3.);vec2 ck=texture2D(rClock,uv).rg;
float day=smoothstep(.10,.22,seaKey.y),z0=riverHeight(form),near_=at.x-${f(RIVER.lip)},t=seaTime,D0=max(-z0,0.),still=smoothstep(0.,.30,D0),lip_=smoothstep(-1.2,2.8,near_);
// (Its picture's banks run too straight: gravel spits stand out from them into the shallows.)
{float spit=.52*seaNoise(p*.62+21.)+.31*seaNoise(p*1.7+4.)+.17*seaNoise(p*5.3);z0+=1.5*smoothstep(.40,.66,spit)*smoothstep(1.9,4.,abs(at.y)+.9*(spit-.5))*(1.-smoothstep(-.02,.15,z0))*smoothstep(1.,4.,near_);D0=max(-z0,0.);still=smoothstep(0.,.30,D0);}
// Seconds this place's water still has to the lip. (Of the solved current's own lead and lag it keeps a part:
// all of it would draw whatever lies on the water out into long smears beside the slack banks.)
float tau=riverClock(max(near_,-3.))+(ck.x*4.-1.)*${f(RIVER_RIPPLES.drift)},name=at.y+(ck.y*2.-1.)*${f(RIVER_RIPPLES.drift)},slow=mix(.5,1.,clamp(near_,0.,14.)/14.);
vec2 w=vec2(name,(tau+t)*3.2);
float gust=seaNoise(vec2(w.x*.55+3.,w.y*.16)),boil=mix(.45,1.35,smoothstep(.25,.75,gust*.6+seaNoise(vec2(w.x*1.5,w.y*.45+7.))*.4));
vec2 gm=vec2(0.);float v=.0004;
${RIVER_RIPPLES.layers.map(rippled).join("\n")}
gm*=mix(.35,1.,still)*mix(1.,.8,day);gm.y*=slow;
// The waves that stand over the stones.
vec2 gs=(mix(form.gb,wide.gb,.4)*2.-1.)*vec2(at.x>${f(RIVER.turn)}?-1.1:1.1,1.1)*mix(.12,.30,boil);
vec2 g2=vec2(gs.x+gm.y,gs.y+gm.x),g=(up*g2.x+ac*g2.y)*mix(.3,1.,still);
vec3 N=normalize(n+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=.02+.98*pow(max(1.-ne,1e-4),5.*exp(-2.69*s))/(1.+22.7*v*s);
// The bed, bent through the surface.
vec3 B=refract(V,N,.75);float run=min(length(B.xz)/max(-B.y,.2),1.4);vec2 way=normalize(B.xz+1e-6)*run;way=vec2(dot(way,up),dot(way,ac));
float D1=max(-riverHeight(texture2D(rForm,riverUv(at+way*D0*.8))),0.),D=mix(D0,D1,.6*smoothstep(0.,.12,D0));
// (Moving water softens what lies under it, the more the deeper it lies, and wets every stone to one brown family.)
vec2 bedAt=riverUv(at+way*D);float deep=smoothstep(.05,.75,D0);vec4 bed=texture2D(rBed,bedAt,1.1*deep-.3),broad=textureLod(rBed,bedAt,4.6);
vec3 stone=mix(bed.rgb*bed.rgb,broad.rgb*broad.rgb,.05+.36*deep);bed.a=mix(bed.a,broad.a,.35+.35*deep);stone=mix(stone,vec3(dot(stone,vec3(.2126,.7152,.0722)))*vec3(1.16,.98,.80),.55);
// (Its sun was laid for a sun fourteen degrees up; a lower one gives it less.)
float share=bed.a*.8*min(seaKey.y/.242,1.4),keepSun=seaSun;vec3 key=seaKeyColor*.36*seaSun;seaSun=0.;vec3 sky3=landLight(vec3(0.,1.,0.),P,sky,lampOn);seaSun=keepSun;
// The evening's gold, not the clouds' violet: as film-plain.js lights its ground.
sky3=mix(sky3,vec3(dot(sky3,vec3(.2126,.7152,.0722)))*vec3(1.18,1.,.78),.75);
// The ripples gather what light comes down into moving threads on the bed.
vec4 cz=texture(wWind,vec3((w+vec2(.2,.3)*t)/3.4+.2,${WIND_LAYER.slopeC}.)),cy=texture(wWind,vec3(mat2(.6,.8,-.8,.6)*(w-vec2(.2,.1)*t)/4.7,${WIND_LAYER.slopeC}.));float net=mix(1.,.62+.75*pow(clamp(1.9-(cz.w+cy.w)*.5,0.,1.7),3.),smoothstep(.04,.3,D)*(1.-smoothstep(.6,1.3,D))*near);
float path=D*sqrt(1.+run*run);vec3 gone=exp(-path*vec3(.62,.72,1.05));
vec3 body=stone*mix(.92,.78,smoothstep(0.,.1,D))*mix(1.,.82,deep)*(sky3+key*share)*net*gone+vec3(.036,.029,.022)*(sky3+key*.2)*(1.-gone);
body*=mix(.34,1.,day);
// What it mirrors: under the low sun brown gold on every ripple that leans away; from above, under the higher one, a cool, faint sky.
vec3 refl=mirrored(normalize(R),.05+.9*s);float rY=dot(refl,vec3(.2126,.7152,.0722));
refl=mix(mix(refl,rY*vec3(1.42,.96,.66),.8),mix(refl,rY*vec3(1.02,.99,1.04),.7)*2.2,day)*F*mix(.3,1.,lip_)*mix(.4,1.,smoothstep(.0,.18,D0));
rY=dot(refl,vec3(.2126,.7152,.0722));{float k=mix(.16,.5,day);refl*=k*(1.-exp(-rY/k))/max(rY,1e-5);}
// The sun itself on the finest of them: small, few and gold.
vec3 glit=seaGGX(N,E,sqrt(v+.0012),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));{float gk=mix(.10,.42,day);glit=gk*(1.-exp(-gY/gk))*vec3(1.30,.96,.62)*mix(.3,1.,still)*lip_;}
vec3 water=body*(1.-F)+(refl+glit)*(1.-.35*b);
// The banks: the same picture dry, dark and shining where the water keeps it wet.
vec4 dry=texture2D(rBed,uv);float wetIn=smoothstep(-.006,.05,-z0),damp=exp(-max(z0,0.)/.09)*.6+.4*exp(-max(riverHeight(wide),0.)/.20);
vec3 sand=dry.rgb*dry.rgb*mix(vec3(1.),vec3(.60,.585,.58),damp)*(sky3+key*dry.a*.8*min(seaKey.y/.242,1.4))*.74;
{vec3 Rb=reflect(V,vec3(0.,1.,0.));Rb.y=abs(Rb.y)+.02;float fb=.03+.6*pow(1.-max(E.y,0.),5.);vec3 m=mirrored(normalize(Rb),.38);sand+=mix(vec3(dot(m,vec3(.2126,.7152,.0722)))*vec3(1.2,.98,.76),m,.3)*fb*damp*damp*dry.a*1.2;}
vec3 c2=mix(sand,water,wetIn);
// White water: born where the standing waves tumble and stones part them, carried on and torn.
// (In the picture its streams run side by side and all end in one place: here each wanders, begins where it likes, and
// thickens and gives out along its way.)
vec2 stray=vec2(at.x*mix(.62,1.45,seaNoise(vec2(at.y*.95+31.,at.x*.06)))+1.3*(seaNoise(p*.7+13.)-.5),at.y+1.5*(seaNoise(p*vec2(.33,.41)+27.)-.5)+.5*(seaNoise(p*1.1+3.)-.5));
float A=texture2D(rForm,riverUv(stray)).a;A*=A*mix(.55,1.35,(boil-.45)/.9)*mix(.16,1.8,smoothstep(.28,.70,.65*seaNoise(vec2(w.x*.8+17.,w.y*.21))+.35*seaNoise(vec2(w.x*2.1,w.y*.55+9.))));
// (And where it bends over the lip the streams tear into white, the falls' own beginning.)
A=max(A,(1.-smoothstep(-1.4,2.2,near_))*(.12+.66*smoothstep(.38,.70,seaNoise(vec2(at.y*2.3+3.,(tau+t)*1.7))*.6+seaNoise(vec2(at.y*6.1,(tau+t)*2.9))*.4)));
vec2 torn=vec2(seaNoise(w*vec2(2.1,1.3)),seaNoise(w.yx*vec2(1.7,2.4)+5.))-.5,fu=vec2((name+torn.x*.22)/${f(RIVER.foam[0])},(tau+t+torn.y*.16)/${f(RIVER.foam[1])}),fm=texture2D(rFoam,fu*2.3+.37,-.5).rg;
// (Broad streams only say where it gathers; what is seen of them is thin threads and torn bubbles.)
float rank=.5+.17*texture2D(rFoam,fu,1.).r+.38*fm.r+.36*(texture2D(rFoam,fu*vec2(5.1,3.3)+.61,-.5).r-.1)+.16*(seaNoise(w*vec2(5.3,3.1))-.5);
float white=smoothstep(1.-A-.30,1.-A+.36,rank)*smoothstep(.006,.08,A)*wetIn;
white=mix(white,A*.8*wetIn,smoothstep(.06,.4,fp));
vec3 froth=(sky3*.62+key*min(seaKey.y/.242,1.)*.242*2.2*fm.g*fm.g*2.*.75)*vec3(1.,.985,.97)*(.55+.45*smoothstep(.55,1.,rank))*(1.-.5*b);
c2=mix(c2,froth*1.2,white*.85);
float keep_=1.-smoothstep(.10,.42,riverHeight(wide)+.62*(seaNoise(p*.8+9.)-.42)+.30*(seaNoise(p*2.9)-.5)+.16*(seaNoise(p*9.)-.5));
// (Its surface ends at a cut edge on the cliff's side, where no skin lies: there it runs out in wet earth.)
vec3 earth=vec3(.098,.072,.053)*clamp(dot(dry.rgb*dry.rgb,vec3(3.1)),.3,1.9)*(.8+.4*seaNoise(p*3.))*(sky3+key*dry.a*.5);
if(vFlow.w>.5&&vFlow.w<1.5&&at.y>0.){float rim_=smoothstep(.05,.75,vRiver.w-.35+1.7*(seaNoise(p*.62+4.)-.5)+.9*(seaNoise(p*1.7+8.)-.5)+.35*(seaNoise(p*6.)-.5));c2=mix(earth*mix(.6,1.,rim_),c2,rim_);}
if(vFlow.w<.5&&at.y>0.)c2=mix(c2,earth*.72,1.-wetIn);
keep_=max(keep_,wetIn);
// (Over the lip the sheet thins out where the plain river's does.)
if(vFlow.w>1.5)keep_*=1.-max(1.-smoothstep(0.,.30,vFlow.z),smoothstep(.35,1.,vRiver.w));
c=mix(c,c2*keep_,pic);T=mix(T,1.-keep_,pic);}`;
