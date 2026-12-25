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

// c: the light that leaves this place, T: the share of what lies under the skin that stays.
// Uses film-plain.js's own landLight(), mirrored() and the page's sea functions.
export const riverMain = `{
vec2 at=riverPlace(),up=normalize(vFlow.xy+1e-6),ac=vec2(-up.y,up.x),uv=riverUv(at);
vec4 form=texture2D(rForm,uv),wide=texture2D(rForm,uv,3.);vec2 ck=texture2D(rClock,uv).rg;
float z0=riverHeight(form),near_=at.x-${f(RIVER.lip)},tau=riverClock(near_)+ck.x*4.-1.,name=at.y+ck.y*2.-1.;
float slow=mix(1.,.5,1.-clamp(near_,0.,14.)/14.),smooth_=1.-smoothstep(1.,10.,near_),t=seaTime;
float down=smoothstep(.25,.60,-V.y);
// (Seen from above in the coast's shots its depth is taken broadly, or every stone would be ringed by its own shallows.)
float D0=mix(max(-z0,0.),max(-riverHeight(wide),0.),.70*down*coastStudy);
// (Along the banks the streams crowd together: there what they carry is laid out by the bank's own feet, or it would comb into threads.)
float crowd=1.+(texture2D(rClock,uv+vec2(0.,.012)).g-texture2D(rClock,uv-vec2(0.,.012)).g)*2./.304;name=mix(name,at.y,smoothstep(1.35,2.4,abs(crowd)));
// The surface: the waves that stand over the stones, and what the current carries through them,
// laid out by stream and by time to the lip, so it slides on, quickens and draws out smooth.
vec2 w=vec2(name,(tau+t)*3.2);
float gust=seaNoise(vec2(w.x*.55+3.,w.y*.16)),boil=smoothstep(.25,.75,gust*.6+seaNoise(vec2(w.x*1.5,w.y*.45+7.))*.4);
vec4 s0=texture2D(wSlopeC,vec2(w.x,w.y*.45)/5.3),s1=texture2D(wSlopeB,vec2(w.x,w.y*.38)/13.7+vec2(.3,0.)),s2=texture2D(wSlopeC,vec2(w.x*.92+w.y*.22,w.y*.62-w.x*.2)/2.7+.4);
float still=smoothstep(.0,.35,D0),k0=mix(.45,1.35,boil)*mix(.35,1.,still),k1=mix(.7,1.2,gust)*still;
vec2 gm=(s0.xy*vec2(1.,.45*slow)*k0*1.7+s1.xy*vec2(1.,.38*slow)*k1*.8+(s2.xy*vec2(.92,.62*slow))*k0*1.2)*mix(1.,.72,smooth_)*mix(.42,1.7,down);
vec2 gs=(mix(form.gb,wide.gb,.45*down*coastStudy)*2.-1.)*vec2(at.x>${f(RIVER.turn)}?-1.1:1.1,1.1)*mix(.30,.95,boil)*mix(.42,1.15,down);
// (Where a stream is drawn out across the river, or pressed thin, its ripples would go to hairs with it.)
// (Read broadly: the clock's fine steps would leave single dark pixels in a glint.)
vec2 ckw=texture2D(rClock,uv,2.5).rg;float nameW=at.y+ckw.y*2.-1.,tauW=riverClock(near_)+ckw.x*4.-1.;
float ratio=length(fwidth(nameW))/max(length(fwidth(at)),1e-6),whole=smoothstep(.25,.8,ratio)*(1.-smoothstep(1.3,2.2,ratio)),shear=length(fwidth(tauW))*3.2/(slow*max(length(fwidth(at)),1e-6));whole*=smoothstep(.2,.6,shear)*(1.-smoothstep(1.5,3.,shear));gm*=mix(.3,1.,whole);
vec2 g2=vec2(gs.x+gm.y,gs.y+gm.x);
float v=(max(s0.z-dot(s0.xy,s0.xy),0.)*k0*k0+max(s1.z-dot(s1.xy,s1.xy),0.)*k1*k1+max(s2.z-dot(s2.xy,s2.xy),0.)*k1*k1)*.6+.0005;
float wetIn=smoothstep(-.006,.05,-z0);
vec2 g=(up*g2.x+ac*g2.y)*mix(.25,1.,still);
vec3 N=normalize(n+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=.02+.98*pow(max(1.-ne,1e-4),5.*exp(-2.69*s))/(1.+22.7*v*s);
// The bed, bent through the surface.
vec3 B=refract(V,N,.75);float run=min(length(B.xz)/max(-B.y,.2),1.4);vec2 way=normalize(B.xz+1e-6)*run;way=vec2(dot(way,up),dot(way,ac));
float D1=max(-riverHeight(texture2D(rForm,riverUv(at+way*D0*.8))),0.),D=mix(D0,D1,.6*smoothstep(0.,.12,D0)*(1.-.70*down*coastStudy));
vec4 bed=texture2D(rBed,riverUv(at+way*D));vec3 stone=bed.rgb*bed.rgb;
// (Moving water blurs what lies under it and dyes it brown: the deeper, the less one stone stands out from the next.)
{vec4 broad=textureLod(rBed,riverUv(at+way*D),4.6);float deep=smoothstep(.0,.26,D0);stone=mix(stone,broad.rgb*broad.rgb,.35+.55*deep);bed.a=mix(bed.a,broad.a,.75*deep*down*coastStudy);stone=mix(stone,vec3(dot(stone,vec3(.2126,.7152,.0722)))*vec3(1.16,.97,.84),.8);}
// (Its sun was laid for a sun fourteen degrees up; a lower one gives it less.)
float share=bed.a*.8*min(seaKey.y/.242,1.4),keepSun=seaSun;vec3 key=seaKeyColor*.36*seaSun;seaSun=0.;vec3 sky3=landLight(vec3(0.,1.,0.),P,sky,lampOn);seaSun=keepSun;
// The evening's gold, not the clouds' violet: as film-plain.js lights its ground.
sky3=mix(sky3,vec3(dot(sky3,vec3(.2126,.7152,.0722)))*vec3(1.18,1.,.78),.75);
vec4 cz=texture2D(wSlopeC,vec2(w.x,w.y*.6)/3.7+vec2(t*.013,0.));float net=mix(1.,.45+.95*pow(clamp(1.8-cz.w,0.,1.7),3.),smoothstep(.08,.4,D)*near);
float path=D*sqrt(1.+run*run);vec3 gone=exp(-path*vec3(.70,.62,.88));
vec3 body=stone*mix(.55,1.5,smoothstep(0.,.24,D0))*mix(1.,.74,smoothstep(0.,.1,D))*(sky3+key*share*net)*gone+vec3(.036,.034,.030)*(sky3+key*.2)*(1.-gone);
body*=mix(1.,mix(.40,.50,smoothstep(.2,.6,E.y)),coastStudy);
// (From above the current shows in it too: darker and paler threads, drawn out the way it runs.)
body*=mix(1.,.62+.42*seaNoise(vec2(w.x*2.6+5.,w.y*.33))+.40*seaNoise(vec2(w.x*7.,w.y*.8)),down*coastStudy);
vec3 refl=mirrored(normalize(R),.08+1.0*s+.06*down*coastStudy);F=min(F*(1.+1.5*down*smoothstep(.02,.30,dot(g,E.xz))),1.);
vec3 glit=seaGGX(N,E,sqrt(v+mix(.0010,.0050,down)),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));{float gk=mix(1.1,.34,down);glit*=gk*(1.-exp(-gY/gk))/max(gY,1e-5)*mix(vec3(1.),vec3(1.12,.94,.70),down);}
// Over the lip every stream bends at its own place, so the light there is torn into threads, never one bar.
float thread=mix(1.,.10+1.25*smoothstep(.40,.72,seaNoise(vec2(at.y*3.1+.5*seaNoise(vec2(at.x*2.,t*.8)),t*.7))*.5+seaNoise(vec2(at.y*8.7,at.x*.9-t*1.6))*.5),down);glit*=thread;glit*=mix(.35,1.,still)*mix(.12,1.,whole)*mix(.25,1.,smoothstep(-1.2,2.6,near_));
vec3 water=body*(1.-F)+(refl*F*(1.-smoothstep(.1,.7,gY)*(1.-coastStudy))*mix(.35,1.,smoothstep(.02,.22,D0))*mix(vec3(1.),mix(mix(vec3(1.25,1.02,.84),vec3(.24,.22,.25),smoothstep(.05,.27,R.y)),vec3(5.6,4.3,3.5)*(.45+.55*thread)*mix(.12,1.,smoothstep(-1.2,2.6,near_)),down),coastStudy)+glit)*(1.-.35*b);
// The banks: the same picture dry, dark and shining where the water keeps it wet.
vec4 dry=texture2D(rBed,uv);float damp=exp(-max(z0,0.)/.09)*.6+.4*exp(-max(riverHeight(wide),0.)/.20);
vec3 sand=dry.rgb*dry.rgb*mix(vec3(1.),vec3(.60,.585,.58),damp)*(sky3+key*dry.a*.8*min(seaKey.y/.242,1.4))*.74;
{vec3 Rb=reflect(V,vec3(0.,1.,0.));Rb.y=abs(Rb.y)+.02;float fb=.03+.6*pow(1.-max(E.y,0.),5.);sand+=mirrored(normalize(Rb),.38)*fb*damp*damp*dry.a*1.6;}
vec3 c2=mix(sand,water,wetIn);
// White water: born where the standing waves tumble and stones part them, carried on and torn.
float A=form.a*form.a;A*=mix(.55,1.35,boil);
// (And where it bends over the lip the streams tear into white, the falls' own beginning.)
A=max(A,(1.-smoothstep(-1.4,2.2,near_))*(.20+.75*smoothstep(.36,.66,seaNoise(vec2(at.y*2.3+3.,(tau+t)*1.7))*.6+seaNoise(vec2(at.y*6.1,(tau+t)*2.9))*.4)));vec2 fu=vec2(name/${f(RIVER.foam[0])},(tau+t)/${f(RIVER.foam[1])});vec2 fm=texture2D(rFoam,fu,.8).rg;float rank=.5+.5*fm.r;
float white=smoothstep(1.-A-.26,1.-A+.26,rank)*smoothstep(.006,.08,A)*wetIn;
// (Not where a stream is drawn out across the river.)
white*=mix(1.,whole,smoothstep(-1.,2.4,near_));
white=mix(white,A*.8*wetIn,smoothstep(.06,.4,fp));
vec3 froth=(sky3*.62+key*min(seaKey.y/.242,1.)*.242*2.2*fm.g*fm.g*2.*.75)*vec3(1.,.985,.97)*(.55+.45*smoothstep(.55,1.,rank))*(1.-.5*b);
c2=mix(c2,froth*1.35,white*.9);
float keep_=1.-smoothstep(.10,.42,riverHeight(wide)+.62*(seaNoise(p*.8+9.)-.42)+.30*(seaNoise(p*2.9)-.5)+.16*(seaNoise(p*9.)-.5));
// (Its surface ends at a cut edge on the cliff's side, where no skin lies: there it runs out in wet earth.)
vec3 earth=vec3(.098,.072,.053)*clamp(dot(dry.rgb*dry.rgb,vec3(3.1)),.3,1.9)*(.8+.4*seaNoise(p*3.))*(sky3+key*dry.a*.5);
if(vFlow.w>.5&&vFlow.w<1.5&&at.y>0.){float rim_=smoothstep(.05,.75,vRiver.w+.5*(seaNoise(p*2.3)-.5)+.25*(seaNoise(p*7.)-.5));c2=mix(earth*mix(.6,1.,rim_),c2,rim_);}
if(vFlow.w<.5&&at.y>0.)c2=mix(c2,earth*.72,1.-wetIn);
keep_=max(keep_,wetIn);
// (Over the lip the sheet thins out where the plain river's does.)
if(vFlow.w>1.5)keep_*=1.-max(1.-smoothstep(0.,.30,vFlow.z),smoothstep(.35,1.,vRiver.w));
c=mix(c,c2*keep_,pic);T=mix(T,1.-keep_,pic);}`;
