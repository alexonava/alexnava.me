import { glsl, vec } from "./film-plain.js";

// White water (part of ?film=water): froth simulated and lit offline (film/water/elements/froth),
// laid on the bay by the fronts of the bay's own run. The page only places, moves and blends it.
//
// Frame: s along the shore, n out to sea, in feet; a tile's u is s and its v is n.
export const FROTH = Object.freeze({
  size: 512,
  // The tile's width, feet.
  tile: 20,
  // Four ages of the same froth, for the rollers: .18, .55, 1.05 and 1.75 s, evenly apart in log(1 + age / .6).
  ages: 4,
  age: Object.freeze([0.6, 0.262, 0.3644]),
  // The same froth from close to (water-crest.webp), the array's last layer: its tile's width, feet.
  crest: 7,
  // The seconds in which froth keeps 1/e of its life.
  tau: 4.2,
  // How many pictures of the bay's run (4 a second) a parcel of water is followed back.
  trace: 26,
  // The fronts' packing: seconds either side of a layer's own plane, and those planes: seconds at
  // the middle (n 138, s -39), seconds for every 10 ft along n and along s.
  slack: 2.2,
  fronts: Object.freeze(
    [
      [16.21885, -1.00579, 0.31219],
      [10.5995, -1.10731, -0.0838],
      [4.97132, -1.19624, 0.01971],
      [22.43218, -1.72167, 0.72786],
      [19.71907, -0.0814, 0.42415],
      [9.19697, -0.8264, 0.04683],
      [14.77023, -0.9512, -0.01985],
      [2.01208, -0.63129, 0.90165],
    ].map(Object.freeze),
  ),
  // The map the fronts are read from: 2 x 2 cells of 156 x 192, 8 cells of 66 x 66 under them, and the
  // current's 12 x 8 cells of 41 x 50 beside and under those.
  map: Object.freeze([528, 850]),
  // How high the roller stands behind its front (feet), how fast its froth falls back over it.
  heap: 1.15,
  back: 2.6,
});
const { tile, ages, age, tau, slack, fronts, map, size } = FROTH,
  HEAD = `precision highp float;precision highp int;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;`;
// One age of the froth, from its picture: how thick it lies, the sun on it, its height.
export const FROTH_LAYER = `${HEAD}uniform float wLayer;
float at(vec2 cell,vec2 u,float w,float y){vec2 p=clamp(fract(u)*w,.5,w-.5);return texture(wTile,(cell*w+p+vec2(0.,y))/vec2(2048.,768.)).r;}
float wrap(vec2 cell,vec2 u,float w,float y){vec2 p=fract(u)*w-.5,i=floor(p),f=p-i;float s=0.;for(int k=0;k<4;k++){ivec2 d=ivec2(k&1,k>>1),q=(ivec2(i)+d+int(w))%int(w);s+=(d.x==0?1.-f.x:f.x)*(d.y==0?1.-f.y:f.y)*texelFetch(wTile,ivec2(cell*w+vec2(q)+vec2(0.,y)),0).r;}return s;}
void main(){float k=wLayer;o=vec4(at(vec2(k,0.),vUv,512.,0.),wrap(vec2(k,0.),vUv,256.,512.),wrap(vec2(k+4.,0.),vUv,256.,512.),1.);}`;
// Froth from close to: torn peaks, drops and bubbles, the sun on them (g: as above) and how open each place is to the sky.
export const FROTH_CREST = `${HEAD}void main(){vec2 p=fract(vUv);o=vec4(.5,texture(wTile,vec2(p.x,p.y*2./3.)).r,texture(wTile,vec2(clamp(p.x,.002,.998)*.5,clamp(p.y,.002,.998)/3.+2./3.)).r,1.);}`;
// The fronts (seconds off their plane, strength; two layers a texel), smoothed, and how froth moves from age to age.
export const FRONTS = `${HEAD}
float px(ivec2 c,ivec2 cell,int y){c=clamp(c,ivec2(0),ivec2(155,191));return texelFetch(wTile,c+cell*ivec2(156,192)+ivec2(0,y),0).r;}
vec2 soft(ivec2 c,int k){ivec2 cell=ivec2(k%4,k/4);vec2 s=vec2(0.);float n=0.;for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){float w=exp(-float(i*i+j*j)*.42);s+=w*vec2(px(c+ivec2(i,j),cell,0),px(c+ivec2(i,j),cell,384));n+=w;}s/=n;return vec2((s.x-.5)*${glsl(slack * 2)},max(s.y-.012,0.)*1.012);}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);
if(p.y<384){if(p.x>311){o=vec4(0.);return;}ivec2 c=p/ivec2(156,192),q=p-c*ivec2(156,192);int k=(c.y*2+c.x)*2;o=vec4(soft(q,k),soft(q,k+1));return;}
if(p.y>=450){ivec2 u=p-ivec2(0,450),c=u/ivec2(41,50),q=clamp(u-c*ivec2(41,50)-1,ivec2(0),ivec2(38,47))+c*ivec2(39,48)+ivec2(0,896);if(c.x>11){o=vec4(0.);return;}vec2 v=vec2(texelFetch(wTile,q,0).r,texelFetch(wTile,q+ivec2(0,384),0).r)*2.-1.;o=vec4(sign(v)*v*v*14.,0.,1.);return;}
int c=p.x/66;if(c>7){o=vec4(0.);return;}ivec2 q=(ivec2(p.x-c*66,p.y-384)-1+64)%64+ivec2(c*64,768);o=vec4((vec2(texelFetch(wTile,q,0).r,texelFetch(wTile,q+ivec2(0,64),0).r)-.5)*2.,0.,1.);}`;

const plane = (k) => fronts.slice(k, k + 4);
const four = (list, i) => vec(list.map((f) => f[i]));
const speed = (list) => vec(list.map(([, n, s]) => 10 / Math.hypot(n, s)));
const way = (list, i) => vec(list.map((f) => f[3 - i] / Math.hypot(f[1], f[2])));
// Everything reads the fronts through this. c: feet inside the bay's pictures (n, s). Gives the seconds since each of
// the eight fronts passed (below 0: still to come) and how hard it breaks here.
export const frontsGlsl = `uniform sampler2D wFronts;uniform float wClock;
void frontsAt(vec2 c,float t,out vec4 pa,out vec4 pb,out vec4 sa,out vec4 sb){
c=clamp(c,vec2(.5),vec2(155.5,191.5));vec4 a=textureLod(wFronts,c/${vec(map)},0.),b=textureLod(wFronts,(c+vec2(156.,0.))/${vec(map)},0.),d=textureLod(wFronts,(c+vec2(0.,192.))/${vec(map)},0.),e=textureLod(wFronts,(c+vec2(156.,192.))/${vec(map)},0.);
vec2 g=(c-vec2(60.5,96.5))*.1;sa=vec4(a.yw,b.yw);sb=vec4(d.yw,e.yw);
pa=mod(t-${four(plane(0), 0)}-g.x*${four(plane(0), 1)}-g.y*${four(plane(0), 2)}-vec4(a.xz,b.xz)+5.,24.)-5.;
pb=mod(t-${four(plane(4), 0)}-g.x*${four(plane(4), 1)}-g.y*${four(plane(4), 2)}-vec4(d.xz,e.xz)+5.,24.)-5.;}
`;
// In the bay's own pass (GLSL ES 3): the parcel of water that is here now is followed back along the run's speeds to the
// front that last broke over it. Returns (how far it has come since, s and n; the life its froth still has). The froth so
// rides on the water, and nothing of it is ever drawn from the run's coarse white map. the speed (n, s) is read in
// picture j, feet a second (the current's broad strokes: froth is torn, not wound up, by what turns quicker).
export const traceGlsl = `${frontsGlsl}
vec2 go(vec2 q,float j){j=mod(j,96.);return textureLod(wFronts,(vec2(1.,451.)+vec2(mod(j,12.),floor(j/12.))*vec2(41.,50.)+clamp(q/4.,vec2(0.),vec2(39.,48.)))/${vec(map)},0.).yx;}
vec3 traced(vec2 p,float frame){vec2 q=p,to;float j=floor(frame),h=(frame-j)*.25,gone=0.;vec4 pa,pb,sa,sb,qa,qb,ra,rb;vec3 r=vec3(0.);
frontsAt(p,frame*.25,pa,pb,sa,sb);if(h<.001){h=.25;j-=1.;}
for(int i=0;i<${FROTH.trace};i++){to=q-go(q-.5*h*go(q,j),j)*h;frontsAt(to,frame*.25-gone-h,qa,qb,ra,rb);
for(int k=0;k<8;k++){int m=k&3;float now=k<4?pa[m]:pb[m],was=k<4?qa[m]:qb[m];
if(now>=0.&&was<0.&&now<2.&&was>-2.){float f=now/(now-was),S=mix(k<4?sa[m]:sb[m],k<4?ra[m]:rb[m],f),L=S*exp(-(gone+f*h)/${glsl(tau)});if(L>r.z){vec2 d=p-mix(q,to,f);r=vec3(d.yx,L);}}}
if(r.z>.30)break;q=to;gone+=h;h=.25;j-=1.;pa=qa;pb=qb;sa=ra;sb=rb;}
return r;}`;

// The froth itself. p: feet (s, n) in the froth's own frame, that is the place less how far it has come; life: 1 new, 0 gone.
// Returns (thickness, sun on it, height, its age's number).
export const frothTileGlsl = `uniform highp sampler2DArray wFroth;
float frothAge(float life){return clamp((log(1.+(-${glsl(tau)}*log(clamp(life,.02,1.)))/${glsl(age[0])})-${glsl(age[1])})/${glsl(age[2])},0.,${glsl(ages - 1)});}
vec2 frothMove(vec2 u,float k){return textureLod(wFronts,(fract(u)*64.+vec2(1.+66.*k,385.))/${vec(map)},0.).xy;}
vec4 frothTile(vec2 p,vec2 dx,vec2 dy,float life){float a=frothAge(life),i=min(floor(a),${glsl(ages - 2)}),f=a-i;vec2 m=frothMove(p/${glsl(tile)},i+1.);
vec4 x=textureGrad(wFroth,vec3((p-m*f)/${glsl(tile)},i),dx/${glsl(tile)},dy/${glsl(tile)}),y=textureGrad(wFroth,vec3((p+m*(1.-f))/${glsl(tile)},i+1.),dx/${glsl(tile)},dy/${glsl(tile)});
vec4 r=mix(x,y,f);return vec4(r.x,r.y*r.y*3.,r.z*.8-.25,a);}
// The same froth from close to, at two sizes so its tile never shows. Returns (sun on it, how open to the sky), 1 in the mean.
vec2 frothCrest(vec2 p,vec2 dx,vec2 dy,float mixed){vec2 a=textureGrad(wFroth,vec3(p/${glsl(FROTH.crest)},${glsl(ages)}),dx/${glsl(FROTH.crest)},dy/${glsl(FROTH.crest)}).gb,b=textureGrad(wFroth,vec3(p/${glsl(FROTH.crest * 0.61)}+vec2(.37,.71),${glsl(ages)}),dx/${glsl(FROTH.crest * 0.61)},dy/${glsl(FROTH.crest * 0.61)}).gb;
a=mix(a,b,mixed);return vec2(a.x*a.x*6.3,a.y*1.47);}
`;
// The front that has just broken here. sn: the place (s, n); c: the same in the bay's pictures (n, s). Returns (feet behind
// the front, how hard it breaks, seconds since, the height it heaps the water to); way: where the roller's froth has come from.
export const rollerGlsl = `
float frothLump(vec2 p){vec2 i=floor(p),f=p-i;f*=f*(3.-2.*f);vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1.,0.),vec2(127.1,311.7)),dot(i+vec2(0.,1.),vec2(127.1,311.7)),dot(i+1.,vec2(127.1,311.7))))*43758.547);return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y)-.5;}
vec2 rollWay=vec2(0.);
// The mesh takes the roller without its finest fingers, and a softer toe: its points stand too far apart for them, and
// between two of them each would stand up as a tooth.
float rollFine=1.;
float heapShape(float d,float S){return ${glsl(FROTH.heap)}*smoothstep(mix(-.9,-.10,rollFine),mix(2.1,1.25,rollFine),d)*(.34+.66*exp(-max(d-1.4,0.)/3.2))*(1.-smoothstep(9.,22.,d))*smoothstep(.02,.55,S);}
vec4 rollerAt(vec2 sn,vec2 c,out vec2 come){come=vec2(0.);vec4 pa,pb,sa,sb;frontsAt(c,wClock,pa,pb,sa,sb);
vec4 any=max(sa,sb);if(max(max(any.x,any.y),max(any.z,any.w))<.004)return vec4(-1.,0.,9.,0.);
const vec4 va=${speed(plane(0))},vb=${speed(plane(4))};
// Its toe runs in lobes and fingers that travel with it, never as a drawn line.
// (Its lobes are broad and narrow by turns: of one width they stood along the crest like teeth.)
float wide_=frothLump(vec2(sn.x/13.,wClock*.2+5.)),bent=mix(1.15,1.75,rollFine)*frothLump(vec2(sn.x/4.7+4.6*wide_,wClock*.45+sn.y/9.))+1.5*wide_+mix(.12,1.1,rollFine)*frothLump(vec2(sn.x/1.7+7.,wClock*.9+sn.y/4.))+.55*rollFine*frothLump(sn/.62+vec2(3.,wClock*1.3));
vec4 da=pa*min(va,9.)+bent,db=pb*min(vb,9.)+bent,wa=sa*exp(-max(pa,0.)*.9)*step(-.4,da)*step(da,vec4(60.)),wb=sb*exp(-max(pb,0.)*.9)*step(-.4,db)*step(db,vec4(60.));
int k=0;float best=0.;for(int i=0;i<4;i++){if(wa[i]>best){best=wa[i];k=i;}if(wb[i]>best){best=wb[i];k=i+4;}}
if(best<.004)return vec4(-1.,0.,9.,0.);int m=k&3;bool one=k<4;float d=one?da[m]:db[m],S=one?sa[m]:sb[m],p=max(one?pa[m]:pb[m],0.),v=min(one?va[m]:vb[m],9.);
const vec4 xa=${way(plane(0), 1)},ya=${way(plane(0), 2)},xb=${way(plane(4), 1)},yb=${way(plane(4), 2)},ca=${four(plane(0), 0)},cb=${four(plane(4), 0)};
float own=mod(wClock-(one?ca[m]:cb[m])+12.,24.)-12.;rollWay=vec2(one?xa[m]:xb[m],one?ya[m]:yb[m]);come=rollWay*(v-${glsl(FROTH.back)})*own;
return vec4(d,S,p,heapShape(d,S));}
`;
// Froth's light. f: its thickness, the sun on it, its height, how open it is to the sky. E: the sun's light on level froth; the picture holds how the sun falls among its lumps; Nm: the slope of the
// water under it, by which the whole patch turns to the sun or away. Many bubbles deep, light keeps little of the sun's colour:
// warm white in the sun, a cool violet grey out of it.
export const frothLitGlsl = `
// Behind the name and intro froth lies as in a rock's shade: cool, its broad brightness (broad: the light on level froth here)
// drawn well down, its lumps' own light and dark kept (grain: the finest of it, 1 in the mean), and its brightest just under the frame's own knee (postprocess.js
// TEXT_KNEE), which would leave one flat tone of all that passes it.
vec3 frothText(vec3 c,vec3 broad,float grain){float b=slateBehind(slateText,vSlateClip.xy/vSlateClip.w*.5+.5,.17);if(b<=0.)return c;
const vec3 W=vec3(.2126,.7152,.0722);float Y=max(dot(c,W),1e-4),M=max(dot(broad,W),1e-4),T=.34*pow(M,.42)*pow(Y/M,.85)*pow(grain,.5);T/=sqrt(1.+pow(T/.88,2.));return mix(c/Y,vec3(.945,.985,1.13),.72*b)*Y*pow(min(T/Y,1.),b);}
vec3 frothLit(vec4 f,vec3 Nm,vec3 sunTo,vec3 sun,vec3 sky){
float Y=dot(sun,vec3(.2126,.7152,.0722)),low=max(sunTo.y,.14),turn=max(dot(Nm,sunTo)*.82+.045,0.)/low;
vec3 key=mix(vec3(Y),sun,.42)*low*.60,shade=mix(vec3(dot(sky,vec3(.2126,.7152,.0722))),sky,.13)*vec3(1.025,.985,.965);
// (Its hollows see less of the sky, and what light goes round among the lumps fills them again a little.)
return ${vec([0.84, 0.835, 0.82])}*(key*(3.*(1.-exp(-turn*f.y*(.36+.64*min(f.y,1.6))/3.))+.04)+shade*1.75*(.55+.45*smoothstep(-.10,.09,f.z))*(.50+.50*min(f.y,1.6))*f.w);}
`;

// What a roller leaves behind it, and all white water that is not a roller: torn sheets that thin to lace, on the beach's
// own foam pattern (water-foam.webp) at several sizes, so no one cell ever repeats or reads as a cell. p: feet (s, n) in the
// froth's own frame; k: cover, 0 to 1. Low cover is threads that hang together, thin and part see-through; more closes the
// holes; full cover is froth. slope: its own relief's. Returns (how white, how open to the sky, its height, its cover here).
export const laceGlsl = `uniform sampler2D wFoam;
vec4 laceTile(vec2 p,vec2 dx,vec2 dy,float a,float size){float c=cos(a),s=sin(a);mat2 T=mat2(c,s,-s,c);vec4 t=textureGrad(wFoam,T*p/size+a,T*dx/size,T*dy/size);t.yz=(t.yz-.5)*T;return t;}
// (The broad ones only say how much and how far aside, so a plain read serves them.)
vec2 laceBroad(vec2 p,float lod,float a,float size){float c=cos(a),s=sin(a);return textureLod(wFoam,mat2(c,s,-s,c)*p/size+a,max(lod-log2(size),0.)).xw;}
vec4 laceAt(vec2 p,vec2 dx,vec2 dy,float k,out vec2 slope){slope=vec2(0.);if(k<.012)return vec4(0.,1.,0.,0.);
float px=max(length(dx),length(dy)),lod=9.+.5*log2(max(length(dx)*length(dy),1e-9)),A=clamp(k+1.7*(laceBroad(p,lod,.9,17.3).x-.5)*k*(1.-k)*2.,0.,1.)*smoothstep(.012,.10,k),thin=smoothstep(.03,.36,A);
// Under a third of cover the lace keeps its threads and fades whole: thinner threads would snap into flecks.
A=max(A,.33*smoothstep(0.,.03,A));
vec2 q=p+.72*(vec2(laceBroad(p,lod,.2,10.4).y,laceBroad(p,lod,1.7,8.1).y)-.5);const vec2 L=vec2(1.,.72);
vec4 r=laceTile(q*L,dx*L,dy*L,.35,3.2),f=laceTile(q,dx,dy,1.45,.83);
float near=1.-smoothstep(.006,.03,px);vec4 b=near>0.?laceTile(q,dx,dy,2.65,.27):vec4(.5,0.,0.,.5);float fine=f.x-.5,bead=(b.x-.5)*near,w=mix(.15+.08*A,.5,smoothstep(.02,.25,px));
r.x=clamp(r.x+(.32*fine+.20*bead)*(.35+.65*A),0.,1.);
float op=smoothstep(1.-A-w,1.-A+w*1.15,r.x)*mix(.30+.45*A,1.,smoothstep(0.,.28+.35*A,r.x-1.+A+w)),milk=clamp(.75+1.1*fine+.45*bead,0.,1.2)*.62*smoothstep(.22,.95,A),top=.6*r.w+.4*f.w;
slope=(r.yz*1.5+f.yz*1.3+b.yz*near*.9)*(1.-smoothstep(.03,.25,px));
return vec4((1.-(1.-op)*(1.-milk))*(.12+.88*thin)*smoothstep(0.,.04,thin)*.97,mix(.58,1.12,smoothstep(.20,.70,top)),(top-.45)*.34,A);}
`;
// The cover that froth of a given life still has.
export const laceCover = (life) => `(1.-exp(-2.3*${life}))`;
