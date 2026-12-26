import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  NearestFilter,
  CustomBlending,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RGBAFormat,
  RawShaderMaterial,
  RedFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import { createDrops, DROP, DROPS } from "./film-drops.js";
import { glsl, vec } from "./film-plain.js";
import { DRAIN, SHEET } from "./film-splash-sheet.js";

// Waves thrown up by stone (?film=water), made offline and only played here: three strikes were
// simulated drop by drop in moving air, lit by the shot's own sun and sky and drawn from the
// coast's lens (film/water/elements/splash/README.md). Each is some twenty-odd pictures of how
// much light the water stops, with its motion, its sunlight and its skylight beside them.
// Between two pictures the water is carried along its own motion, so it moves at every frame.
const RAD = Math.PI / 180;
const [NX, NZ] = [Math.cos(60 * RAD), Math.sin(60 * RAD)];
const [TX, TZ] = [-NZ, NX];
export const SPLASH = Object.freeze({
  // The most strikes in the air at once, and the card's cells across and up.
  most: 6,
  grid: Object.freeze([8, 18]),
  // Loose drops shed by one strike: how many, and the most seconds one is seen.
  drops: 9000,
  life: 1.15,
  // A great strike goes up between the stacks as a column: its share of the run's own width, and
  // how much higher it is thrown.
  slim: Object.freeze([0.54, 1.12]),
  // How high each strike was thrown in its own run (feet).
  tall: Object.freeze({ A: 9.4, B: 9.4, C: 5.8 }),
  // How much of the sun's and the sky's light it returns, and where the brightest is eased off.
  sun: 0.13,
  sky: 1.12,
  top: 1.05,
  // Of the sea's light behind it, how much its mist puts out; and how bright that mist is.
  veil: 0.94,
  gap: 0.42,
  // Its thick hearts keep their own shade, and hide what is behind them.
  form: 1.75,
  solid: 1.35,
  // The sun is lost in a thick heart: how thick (none, whole), and its share at the edge and there.
  heart: Object.freeze([0.28, 0.78, 1.1, 0.24]),
  // Seconds (of the run's own time) in which its last thin water goes.
  gone: 0.45,
  // Pictures are read this much sharper than their size on the screen asks for.
  crisp: 0.6,
});
// Where and when the bay's waves strike stone in its loop (read from the run itself): second,
// place (s, n), height thrown, the run it plays, and 1 or -1 for the way it leans (0: either).
const small = (time, s, n, height, way = 0) => [time, s, n, height, "C", way];
export const STRIKES = Object.freeze(
  [
    [1.95, -40.5, 159.5, 7, "A", -1],
    [8.0, -40.5, 159.5, 9.4, "A", 1],
    [14.0, -40.5, 159.5, 8.6, "A", -1],
    [19.2, -40.5, 159.5, 5, "A", 1],
    small(8.4, -55, 150.5, 5.4, -1),
    small(13.9, -55, 150.5, 4.6, -1),
    small(2.4, -26.5, 159.5, 4.6),
    small(13.6, -64.5, 154, 4.8),
    small(4.4, 4.5, 143.5, 5),
    small(5.4, 19.5, 134.5, 5),
    small(9.65, 8.5, 142.5, 4.8),
    small(10.4, 19.5, 134.5, 5.8),
    small(15.65, 19.5, 134.5, 4.8),
    small(20.9, 25.5, 132.5, 4.2),
    small(4.4, -87.5, 128.5, 4.8),
    small(10.15, -87.5, 128.5, 5.8),
    small(15.65, -87.5, 128.5, 6),
    small(9.65, -98.5, 134.5, 4.8),
    small(15.15, -100.5, 134.5, 5.4),
    small(11.4, -99.5, 177.5, 4.8),
    small(10.15, -8.5, 134.5, 4.2),
  ].map(Object.freeze),
);
const RUNS = Object.keys(SHEET.runs);
const chance = (a, b) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
// The strikes in the air at an instant, for the shader. Returns how many.
//  at: place (x, z), size (feet on the sea a foot of the run), lean (and its share of the width); now, next: each picture's
//  cell in the sheet; from: those cells' corners on the card (now, next); mix: how far between
//  them, the seconds between them in texels a foot a second, the run's box (left, top); last: how
//  much is still to be seen, which run, its age, a number of its own.
export function strikesAt(time, loop, { at, now, next, from, mix, last }) {
  let count = 0;
  STRIKES.forEach(([start, s, n, height, run, way], i) => {
    const turn = Math.floor((time - start) / loop),
      luck = chance(i + 1, ((turn % 977) + 977) % 977),
      great = run !== "C";
    if (count >= SPLASH.most || (!great && way === 0 && luck < 0.12)) return;
    const { times, cells, box, tex } = SHEET.runs[run],
      size = (height * (great ? SPLASH.slim[1] : 1) * (0.86 + 0.26 * luck)) / SPLASH.tall[run],
      // A smaller throw is a quicker one: gravity is the same.
      age = (time - start - turn * loop) / Math.sqrt(size),
      end = times.length - 1;
    if (age < 0 || age >= times[end]) return;
    let k = 0;
    while (k < end && age >= times[k + 1]) k++;
    if (age < times[0]) k = -1;
    const a = Math.max(k, 0),
      b = Math.min(k + 1, end),
      span = k < 0 ? times[0] : times[b] - times[a],
      f = k < 0 ? 1 - (times[0] - age) / span : (age - times[a]) / span;
    at[count].set(
      s * TX + n * NX,
      s * TZ + n * NZ,
      size,
      (way || (chance(i + 7, turn % 911) < 0.5 ? 1 : -1)) * (great ? SPLASH.slim[0] : 1),
    );
    now[count].set(...cells[a].slice(0, 4));
    next[count].set(...cells[b].slice(0, 4));
    from[count].set(cells[a][4], cells[a][5], cells[b][4], cells[b][5]);
    // Before the first picture there is nothing to fade from: it grows out of the water.
    mix[count].set(k < 0 ? 1 + (1 - f) : f, span * tex, box[0], box[3]);
    last[count].set(
      Math.min(1, (times[end] - age) / SPLASH.gone),
      RUNS.indexOf(run),
      age,
      (((turn % 97) + 97) % 97) * 31 + i,
    );
    count++;
  });
  return count;
}

const { width: WIDE, height: HIGH } = SHEET;
const TEX = SHEET.runs.A.tex;
// A great strike stands in a narrow column where it was drawn, seen against the low sun. The page opens it: it spreads as
// it climbs and sways, never between two upright sides; and seen from over the fault it is broader, lower and looser.
// f: feet on the card; at: as pAt. The card and the drops it sheds are opened alike.
const FLUNG = `uniform vec3 seaKey;
vec2 flung(vec2 f,vec4 at,float own){float up=clamp(f.y/(9.*at.z),0.,1.25),great=1.-smoothstep(.6,.95,abs(at.w)),day=smoothstep(.10,.22,seaKey.y);
f.x*=1.+great*(.85*up*up+day*(.35+.35*up));f.x+=at.z*great*up*(.55*sin(f.y*.8/at.z+own)+.30*sin(f.y*1.9/at.z+own*2.3));f.y*=1.-.16*great*day*smoothstep(0.,.5,up);return f;}`;
const vertex = ({ level, bay }) => `in vec2 aCard;${FLUNG}
uniform vec4 pAt[${SPLASH.most}],pNow[${SPLASH.most}],pNext[${SPLASH.most}],pFrom[${SPLASH.most}],pMix[${SPLASH.most}],pLast[${SPLASH.most}];uniform sampler2D wBayA;
varying vec3 vSeaW;varying vec4 vSlateClip;varying vec2 vCard;flat varying int vStrike;
float stand(vec2 w){return textureLod(wBayA,vec2((dot(w,${vec([NX, NZ])})-${glsl(bay[1])})/${glsl(bay[3])},(dot(w,${vec([TX, TZ])})+${glsl(-bay[0])})/${glsl(bay[2])}),1.).x;}
void main(){
int i=gl_InstanceID;vec4 at=pAt[i],a=pNow[i],b=pNext[i],c=pFrom[i],m=pMix[i];
// The card is as large as the two pictures together, and stands upright, square to the lens.
vec2 lo=min(c.xy,c.zw),hi=max(c.xy+a.zw,c.zw+b.zw),p=mix(lo,hi,aCard);vCard=p;vStrike=i;
vec2 right=normalize(vec2(viewMatrix[0].x,viewMatrix[2].x));
vec2 f=vec2(m.z+p.x/${glsl(TEX)},m.w-p.y/${glsl(TEX)})*at.z;
f=flung(f,at,pLast[i].w);vec2 w=at.xy+right*f.x*at.w;
// Under the waterline the card folds forward and lies on the sea along the same lines of sight:
// what was drawn there is the froth in front of the strike.
float sea=modelMatrix[3].y+${glsl(level)},high=cameraPosition.y-sea;
if(f.y<0.)w=cameraPosition.xz+(w-cameraPosition.xz)*high/max(high-f.y,.1);
// Its foot rides on the water there now; what is already in the air does not.
float low=exp(-max(f.y,0.)*.9);
// Seen from low down a swell just in front would hide it: it stands on the highest water there.
vec2 near=normalize(cameraPosition.xz-w);float lift=max(stand(w),max(stand(w+near*1.2),stand(w+near*2.6)));
vSeaW=vec3(w.x,sea+max(f.y,0.)+.08*step(f.y,0.)+mix(clamp(stand(at.xy),-.4,1.2),lift,low),w.y);
gl_Position=projectionMatrix*viewMatrix*vec4(vSeaW,1.);vSlateClip=gl_Position;
}`;
const fragment = ({ pars }) => `${pars}
uniform vec4 pAt[${SPLASH.most}],pNow[${SPLASH.most}],pNext[${SPLASH.most}],pFrom[${SPLASH.most}],pMix[${SPLASH.most}],pLast[${SPLASH.most}];
uniform sampler2D pSheet,pGoes;varying vec2 vCard;flat varying int vStrike;
const vec2 SIZE=${vec([WIDE, HIGH])};
// A place on the card, in a picture's own cell of the sheet; outside it there is no water.
vec2 spot(vec2 p,vec4 cell,vec2 from){return (cell.xy+clamp(p-from,vec2(2.),cell.zw-2.))/SIZE;}
float inside(vec2 p,vec4 cell,vec2 from){vec2 q=p-from;return step(2.,min(min(q.x,q.y),min(cell.z-q.x,cell.w-q.y)));}
vec2 pace(vec4 g){return (g.xy*2.-1.)*vec2(${glsl(SHEET.go)},-${glsl(SHEET.go)});}
void main(){
vec4 a=pNow[vStrike],b=pNext[vStrike],c=pFrom[vStrike],m=pMix[vStrike];float f=min(m.x,1.),grow=clamp(2.-m.x,0.,1.);
// Back to where this water was in the picture before, on to where it will be in the next.
vec4 g0=textureLod(pGoes,spot(vCard,a,c.xy),0.),g1=textureLod(pGoes,spot(vCard,b,c.zw),0.);
// (Its drops were drawn as upright dashes: here their paths wander, each a little its own way.)
vec2 own=fract(pLast[vStrike].w*vec2(.137,.0713))*40.,card=vCard+(1.-smoothstep(.6,.95,abs(pAt[vStrike].w)))*(vec2(30.,8.)*(vec2(seaNoise(vCard*.017+own+13.),seaNoise(vCard*.017+own.yx+67.))-.5)+vec2(9.,5.)*(vec2(seaNoise(vCard*.045+own),seaNoise(vCard*.045+own.yx+31.))-.5)+vec2(5.,3.5)*(vec2(seaNoise(vCard*.17+own+7.),seaNoise(vCard*.17+own.yx+53.))-.5));
vec2 go=mix(pace(g0),pace(g1),f)*m.y,p0=card-go*f,p1=card+go*(1.-f);
g0=textureLod(pGoes,spot(p0,a,c.xy),0.);g1=textureLod(pGoes,spot(p1,b,c.zw),0.);
p0=card-pace(g0)*m.y*f;p1=card+pace(g1)*m.y*(1.-f);
vec2 dx=dFdx(vCard)/SIZE,dy=dFdy(vCard)/SIZE;
dx*=${glsl(SPLASH.crisp)};dy*=${glsl(SPLASH.crisp)};
float A0=textureGrad(pSheet,spot(p0,a,c.xy),dx,dy).r*inside(p0,a,c.xy),A1=textureGrad(pSheet,spot(p1,b,c.zw),dx,dy).r*inside(p1,b,c.zw);
float k=smoothstep(.2,.8,f),A=(1.-pow(1.-mix(A0,A1,k),${glsl(SPLASH.solid)}))*grow*pLast[vStrike].x;
// It meets the sea in torn froth, never along a line. (Read with the water, so the tears ride with it.)
float low=m.w-vCard.y/${glsl(TEX)};A=min(A,.97)*smoothstep(-.75,.22,low+(1.*(seaNoise(p0*.055+c.xy)-.5)+.9*(seaNoise(p0*.16+c.xy)-.5))*smoothstep(2.,0.,low));
// How much water stands about this place, drop or gap: the light of the sea behind is lost in it.
float S0=textureLod(pSheet,spot(p0,a,c.xy),3.6).r*inside(p0,a,c.xy),S1=textureLod(pSheet,spot(p1,b,c.zw),3.6).r*inside(p1,b,c.zw),about=(1.-exp(-5.*mix(S0,S1,k)))*grow*pLast[vStrike].x*smoothstep(-.4,.5,low);
// (Its thin outer water is torn into separate sprays; its heart holds.)
float great=1.-smoothstep(.6,.95,abs(pAt[vStrike].w)),day=smoothstep(.10,.22,seaKey.y),heart=mix(S0,S1,k),clot=1.;
// (thrown: the pace, feet a second, each place's water left the stone with. It keeps that all its way, so these tears fly with it.)
if(great>0.){float t=pLast[vStrike].z+.06;vec2 thrown=vec2(m.z+card.x/${glsl(TEX)},m.w-card.y/${glsl(TEX)}+${glsl(DROPS.gravity / 2)}*t*t)/t*${glsl(TEX * 0.7)}+own*9.;
float tear=.55*seaNoise(thrown*vec2(.040,.026))+.30*seaNoise(thrown*vec2(.11,.07)+7.)+.15*seaNoise(thrown*.27),keep=mix(1.,smoothstep(.30,.62,tear+mix(.40,.6,day)*heart)*mix(1.,smoothstep(.1,1.5,low+2.2*(tear-.42)),day),great);A*=keep;
// (From over the fault it is seen against dark water, as clots and drops with gaps between them, never one soft cloud.)
{clot=.40*seaNoise(thrown*vec2(.060,.034)+3.)+.34*seaNoise(thrown*vec2(.15,.09)+11.)+.26*seaNoise(thrown*.33);
// (Against the low sun it hangs together more, and only its thinner water opens.)
A*=mix(1.,smoothstep(.31,.61,clot+mix(.20,.10,day)*heart),great*mix(.8,1.,day));
// (Its mist fills the gaps, so the sea shows through in no slats; but against the low sun the mist's own side is ragged too.)
about*=mix(1.,mix(.92*smoothstep(.10,.50,about+.9*(clot-.5)),keep*.30,day),great);clot=mix(1.,mix(.42,1.45,smoothstep(.38,.62,seaNoise(thrown*vec2(.045,.03)+19.)*.6+clot*.4)),great*mix(.6,1.,day));}}
if(max(A,about)<.004)discard;
vec2 light=mix(g0.zw,g1.zw,k);light.x=pow(light.x*light.x*${glsl(SHEET.sun)},${glsl(SPLASH.form)});
float shy=slateBehindText();vec3 E=normalize(cameraPosition-vSeaW);
// It was lit with the sun low behind it: from elsewhere, or by a higher sun, less comes through.
float through=clamp((.16+seaHG(dot(-seaKey,E),.6))/${glsl(0.16 + 0.64 / (4 * Math.PI * (1.36 - 1.2 * 0.967) ** 1.5))},mix(.34,.85,day),1.2);
vec3 sun=seaKeyColor*(light.x*through*${glsl(SPLASH.sun)});
float Y=dot(sun,vec3(.2126,.7152,.0722));sun*=${glsl(SPLASH.top)}*(1.-exp(-Y/${glsl(SPLASH.top)}))/max(Y,1e-4);
seaSun=0.;vec3 sky=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-shy));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*mix(vec3(1.08,.95,1.06),vec3(1.05,1.,.95),day),.86);
// The thin torn edge glows with the sun that comes through it; the thick heart has the sky's shade.
sun*=mix(${glsl(SPLASH.heart[2])},mix(${glsl(SPLASH.heart[3])},.62,day),smoothstep(${glsl(SPLASH.heart[0])},${glsl(SPLASH.heart[1])},mix(S0,S1,k)*(1.+.7*(seaNoise(p0*.045+c.xy)-.5))));
float thin=(1.-A)*(1.-A);sun*=clot*(vec3(1.06,.93,.82)+thin*vec3(1.5,1.05,.62));
// Between its drops is their own dim mist: so no bright streak of the sea shows through as a slat.
float cover=max(A,${glsl(SPLASH.veil)}*about);sky*=max(light.y,.3)*${glsl(SPLASH.sky)};
gl_FragColor=vec4((sun+sky*mix(.7,1.,A))*A+sky*${glsl(SPLASH.gap)}*(cover-A),cover)*(1.-.9*shy);
}`;

// The drops a strike sheds. Each is born on the thin water of one of the strike's own pictures, with
// the motion that water has there, and flies on alone: so they leave the tops and torn edges, and
// nothing else. pCells: a row a run, three texels a picture: its cell, its corner and moment.
const shedVertex = ({ level }) => `${DROP}
${FLUNG.replace("uniform vec3 seaKey;\n", "")}
uniform vec4 pAt[${SPLASH.most}],pMix[${SPLASH.most}],pLast[${SPLASH.most}];uniform sampler2D pCells,pSheet,pGoes;
void main(){
int i=gl_VertexID/${SPLASH.drops};vec4 at=pAt[i],last=pLast[i],m=pMix[i];
wSeed=uint(gl_VertexID)*1973u+uint(last.w)*9277u+26699u;next();
float u0=next(),u1=next(),u2=next(),r1=next(),r2=next(),r3=next(),r4=next(),r5=next();int run=int(last.y),count=int(texelFetch(pCells,ivec2(0,run),0).w);
// (Most leave while the water still climbs and tops out.)
int k=int(floor(u0*float(count)*.72));vec4 cell=texelFetch(pCells,ivec2(k*2+1,run),0),from=texelFetch(pCells,ivec2(k*2+2,run),0);
float t=last.z-from.z-r5*.07,life=${glsl(SPLASH.life)}*(.45+.55*r4);
vec2 p=vec2(u1,u2)*(cell.zw-4.)+2.,uv=(cell.xy+p)/${vec([WIDE, HIGH])};
float A=textureLod(pSheet,uv,1.).r;vec4 g=textureLod(pGoes,uv,0.);
// Thin water, or the last of it before the air: what lies just above is thinner still.
float over=textureLod(pSheet,uv-vec2(0.,7.)/${vec([WIDE, HIGH])}*step(9.,p.y),1.).r,edge=smoothstep(.03,.10,A)*(1.-smoothstep(.30,.75,max(A,.0)))+.55*smoothstep(.12,.5,A-over);
vec2 go=(g.xy*2.-1.)*${glsl(SHEET.go)},f0=vec2(m.z+(from.x+p.x)/${glsl(TEX)},m.w-(from.y+p.y)/${glsl(TEX)});
bool gone=t<=0.||t>life||r3>edge;
float a0=6.2831853*r1,out_=sqrt(-2.*log(1.-.995*r2));vec3 own=vec3(cos(a0),sin(a0),next()*2.-1.)*out_*vec3(2.1,1.5,2.0);
go=go*(1.+.16*(r4-.3))+own.xy;
vec2 right=normalize(vec2(viewMatrix[0].x,viewMatrix[2].x)),deep=vec2(-right.y,right.x);
vec3 q[2];for(int j=0;j<2;j++){float s=max(t+float(j)*${glsl(DROPS.shutter * 0.24)},0.),d=(1.-exp(-.55*s))/.55;
vec2 f=flung((f0+vec2(go.x*d,go.y*d-.5*${glsl(DROPS.gravity)}*s*s))*at.z,at,last.w);vec2 w=at.xy+right*f.x*at.w+deep*own.z*d*at.z;q[j]=vec3(w.x,modelMatrix[3].y+${glsl(level)}+f.y+.15,w.y);}
// A few are large. They tumble, and each flashes as it turns.
float size=.023*exp(1.25*(u1*7.-floor(u1*7.)+r4-1.))*(at.z<.8?1.15:1.)*(1.+.7*smoothstep(.10,.22,seaKey.y)*(1.-smoothstep(.6,.95,abs(at.w)))),flash=.35+1.9*pow(.5+.5*sin(t*(26.+30.*r4)+a0),5.);
show(q[0],q[1],size,min(1.,(.55+.6*r2)*flash)*smoothstep(life,life*.6,t)*smoothstep(0.,.05,t),.10*r3,false,gone||q[0].y<modelMatrix[3].y+${glsl(level)}-.4);
}`;
function createShed({ own, now, maps, glsl: lent, light, ready }) {
  const wide = 1 + 2 * Math.max(...RUNS.map((run) => SHEET.runs[run].cells.length)),
    data = new Float32Array(wide * RUNS.length * 4),
    cells = new DataTexture(data, wide, RUNS.length, RGBAFormat, FloatType);
  cells.minFilter = cells.magFilter = NearestFilter;
  RUNS.forEach((run, row) => {
    const { cells: list, times } = SHEET.runs[run],
      put = (at, values) => data.set(values, (row * wide + at) * 4);
    put(0, [0, 0, 0, list.length]);
    list.forEach(([x, y, w, h, left, top], k) => {
      put(k * 2 + 1, [x, y, w, h]);
      put(k * 2 + 2, [left, top, times[k], 0]);
    });
  });
  cells.needsUpdate = true;
  const points = createDrops("FilmShed", SPLASH.drops * SPLASH.most, 0.71, {
    own,
    extra: {
      pAt: { value: now.at },
      pMix: { value: now.mix },
      pLast: { value: now.last },
      pCells: { value: cells },
      pSheet: { value: maps.cover },
      pGoes: { value: maps.goes },
    },
    vertexShader: shedVertex(lent),
    glsl: lent,
    light,
    ready: (geometry) => geometry.setDrawRange(0, ready() * SPLASH.drops),
  });
  points.geometry.setDrawRange(0, 0);
  points.material.addEventListener("dispose", () => cells.dispose());
  return points;
}

// The sheet as it comes is one grey picture: opacity above, and under it, side by side at a
// quarter of the size, motion right and up, sunlight and skylight. The card keeps one map of
// opacity and one small map of the rest.
export function splashMaps(renderer, sheet, drain) {
  const target = (width, height, format, mips = format === RedFormat) => {
      const made = new WebGLRenderTarget(width, height, {
        type: UnsignedByteType,
        format,
        depthBuffer: false,
        minFilter: mips ? LinearMipmapLinearFilter : LinearFilter,
        magFilter: LinearFilter,
        generateMipmaps: mips,
      });
      made.texture.colorSpace = NoColorSpace;
      return made;
    },
    before = renderer.getRenderTarget(),
    { autoClear } = renderer,
    triangle = new BufferGeometry(),
    scene = new Scene(),
    lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    draw = (into, body, from = sheet) => {
      const material = new RawShaderMaterial({
          glslVersion: GLSL3,
          uniforms: { wTile: { value: from } },
          vertexShader: "in vec3 position;void main(){gl_Position=vec4(position.xy,0.,1.);}",
          fragmentShader: `precision highp float;precision highp sampler2D;uniform sampler2D wTile;out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);${body}}`,
          depthTest: false,
          depthWrite: false,
        }),
        mesh = new Mesh(triangle, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      renderer.setRenderTarget(into);
      renderer.render(scene, lens);
      scene.remove(mesh);
      material.dispose();
    },
    [w, h] = [WIDE / 4, HIGH / 4],
    cover = target(WIDE, HIGH, RedFormat),
    goes = target(w, h, RGBAFormat),
    stone = target(DRAIN.width, DRAIN.height, RGBAFormat, true),
    part = (i) => `texelFetch(wTile,p+ivec2(${w * i},${HIGH}),0).r`;
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  renderer.autoClear = false;
  draw(cover, "o=vec4(texelFetch(wTile,p,0).r);");
  draw(goes, `o=vec4(${[0, 1, 2, 3].map(part).join(",")});`);
  {
    const { width, height } = DRAIN,
      at = (x, y) => `texelFetch(wTile,p+ivec2(${x * width},${y * height}),0).r`;
    draw(stone, `o=vec4(${at(0, 0)},${at(1, 0)},${at(0, 1)},${at(1, 1)});`, drain);
  }
  renderer.setRenderTarget(before);
  renderer.autoClear = autoClear;
  triangle.dispose();
  return {
    cover: cover.texture,
    goes: goes.texture,
    stone: stone.texture,
    dispose() {
      cover.dispose();
      goes.dispose();
      stone.dispose();
    },
  };
}

export function createSplashes({ own, glsl: lent, bay, loop, light, clock, maps }) {
  const [columns, rows] = SPLASH.grid,
    card = [],
    index = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= columns; c++) card.push(c / columns, r / rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c,
        b = a + columns + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const geometry = new BufferGeometry(),
    set = () => Array.from({ length: SPLASH.most }, () => new Vector4()),
    now = { at: set(), now: set(), next: set(), from: set(), mix: set(), last: set() };
  geometry.setAttribute("aCard", new BufferAttribute(new Float32Array(card), 2));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  geometry.isInstancedBufferGeometry = true;
  geometry.instanceCount = 0;
  const material = new ShaderMaterial({
      name: "FilmSplashes",
      uniforms: {
        ...own,
        pAt: { value: now.at },
        pNow: { value: now.now },
        pNext: { value: now.next },
        pFrom: { value: now.from },
        pMix: { value: now.mix },
        pLast: { value: now.last },
        pSheet: { value: maps.cover },
        pGoes: { value: maps.goes },
      },
      vertexShader: vertex({ level: lent.level, bay }),
      fragmentShader: fragment(lent),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
      side: 2,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    }),
    mesh = new Mesh(geometry, material),
    relight = light(material, material.uniforms);
  mesh.name = "FilmSplashes";
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.7;
  mesh.onBeforeRender = () => {
    relight();
    geometry.instanceCount = strikesAt(clock.uniform.value, loop, now);
  };
  return [
    mesh,
    createShed({ own, now, maps, glsl: lent, light, ready: () => geometry.instanceCount }),
  ];
}

// The water left on a stone runs back down it. Its threads were followed down the full
// sculpt's own surface and are kept as the coast's lens sees them: how much ran at each place,
// how wet it left the stone, when it came and for how long. The map is laid on the rock's own
// mesh from that lens, so it sits on the stone from anywhere; where that lens saw the stone
// edge-on or not at all, it fades.
export const RUNOFF = Object.freeze({
  // Which strikes wet which stone: the least and greatest s and n, and the height that wets it as in the map.
  stones: Object.freeze({
    hero: Object.freeze({ mesh: "film-rock-hero", near: Object.freeze([-41, -40, 9.4]) }),
    side: Object.freeze({ mesh: "film-rock-side", near: Object.freeze([-56, -54, 5.4]) }),
  }),
  // Seconds until the stone has its own colour back, and how dark and how white the water is.
  life: 9,
  dark: 0.42,
  white: 0.62,
});
// The part of a rock (its mesh's geometry and world matrix) the map can reach, as its own small
// mesh in the scene group's frame (`home`, its world matrix: the sea joins it only after this), or null. Copied, so that neither can take the other's points away.
export function drainGeometry({ geometry, matrixWorld }, home, sea, stone) {
  const { position, normal } = geometry.attributes,
    { index } = geometry,
    m = home.clone().invert().multiply(matrixWorld).elements,
    [x0, y0, x1, y1] = DRAIN.stones[stone].px,
    l = DRAIN.lens,
    keep = new Int32Array(position.count).fill(-1),
    seen = new Uint8Array(position.count),
    points = [],
    normals = [],
    faces = [],
    turn = (x, y, z, w) =>
      [0, 1, 2].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12] * w);
  if (!normal) return null;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = turn(position.getX(i), position.getY(i), position.getZ(i), 1),
      [u, v, , w] = [0, 1, 2, 3].map(
        (r) => l[r] * x + l[r + 4] * (y - sea) + l[r + 8] * z + l[r + 12],
      ),
      px = (u / w + 1) * 960,
      py = (1 - v / w) * 540;
    seen[i] = w > 0 && px > x0 && px < x1 && py > y0 && py < y1 && y - sea < 10 ? 1 : 0;
  }
  const count = index ? index.count : position.count,
    at = (i) => (index ? index.getX(i) : i),
    own = (i) => {
      if (keep[i] < 0) {
        keep[i] = points.length / 3;
        points.push(...turn(position.getX(i), position.getY(i), position.getZ(i), 1));
        normals.push(...turn(normal.getX(i), normal.getY(i), normal.getZ(i), 0));
      }
      return keep[i];
    };
  for (let i = 0; i < count; i += 3) {
    const f = [at(i), at(i + 1), at(i + 2)];
    if (f.some((v) => seen[v])) faces.push(...f.map(own));
  }
  if (!faces.length) return null;
  const made = new BufferGeometry();
  made.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  made.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  made.setIndex(new BufferAttribute(new Uint32Array(faces), 1));
  return made;
}
export const drainVertex = ({ level }, stone) => {
  const { px, at } = DRAIN.stones[stone],
    [w, h] = [px[2] - px[0], px[3] - px[1]];
  return `varying vec3 vSeaW,vN,vMap;varying vec4 vSlateClip;varying float vSeaY;
const mat4 LENS=mat4(${DRAIN.lens.map((v) => (Number.isInteger(v) ? v.toFixed(1) : String(v))).join(",")});
void main(){vec4 p=modelMatrix*vec4(position,1.);vSeaW=p.xyz;vN=mat3(modelMatrix)*normal;vSeaY=${glsl(level)}+modelMatrix[3].y;
vec4 c=LENS*vec4(p.x,p.y-vSeaY,p.z,1.);
vec2 q=vec2((c.x+c.w)*960.-${glsl(px[0])}*c.w,(c.w-c.y)*540.-${glsl(px[1])}*c.w)*${glsl(at[2] / w)};
vMap=vec3(q+vec2(${glsl(at[0])},${glsl(at[1])})*c.w,c.w);
gl_Position=projectionMatrix*viewMatrix*p;vSlateClip=gl_Position;}`;
};
export const drainFragment = ({ pars }, stone) => {
  const [x, y, w, h] = DRAIN.stones[stone].at;
  return `${pars}
uniform sampler2D pStone;uniform vec4 pRuns[2];varying vec3 vN,vMap;
void main(){
vec2 q=vMap.xy/vMap.z;if(q.x<${glsl(x + 1)}||q.y<${glsl(y + 1)}||q.x>${glsl(x + w - 1)}||q.y>${glsl(y + h - 1)})discard;
vec4 m=texture2D(pStone,q/vec2(${glsl(DRAIN.width)},${glsl(DRAIN.height)}),-.5);
vec3 n=normalize(vN),E=normalize(cameraPosition-vSeaW),from=normalize(${vec(DRAIN.eye)}+vec3(0.,vSeaY,0.)-vSeaW);
float met=smoothstep(.0,.16,dot(n,from)),came=m.z*${glsl(DRAIN.seconds)},b=slateBehindText();
float wet=0.,thread=0.,skin=0.;
for(int i=0;i<2;i++){float age=pRuns[i].x,much=pRuns[i].y;if(age<0.)continue;
float on=age-(came-1.1*m.w),gone=max(on-.7*m.w,0.),there=smoothstep(0.,.14,on),a=clamp(m.x*much,0.,1.);
// Beads and thin places travel down each thread at the pace the water itself ran.
float r=.6*seaNoise(vec2(q.x/8.,(came-age)*3.2))+.4*seaNoise(vec2(q.x/3.6+7.,(came-age)*5.5));
float run=a*(.35+.9*seaNoise(q/vec2(19.,34.)))*there*exp(-gone/(.22+.6*m.w+.75*a));
// Thin water is a gleam; only where it gathers or trips does it whiten.
thread=max(thread,run*(.42+.4*r)+.8*smoothstep(.4,.8,r)*run*run);
skin=max(skin,m.y*much*there*exp(-gone/(.2+.5*m.w))*smoothstep(.34,.78,r)*.6);
wet=max(wet,m.y*min(much*1.2,1.)*there*(1.-smoothstep(${glsl(RUNOFF.life * 0.35)},${glsl(RUNOFF.life)},age)));}
float white=max(thread*(.72+.5*(seaNoise(q*vec2(.9,.22))-.5)),skin)*${glsl(RUNOFF.white)},dark=clamp(wet*${glsl(RUNOFF.dark)}+.25*thread,0.,.7);
float A=(1.-(1.-white)*(1.-dark))*met*(1.-.9*b);if(A<.004)discard;
seaSun=seaShadow(vSeaW,n);float lit=seaSun;
vec3 R=reflect(-E,n);R.y=max(R.y,.03);
// Dark wet stone with the sky's thin shine on it; the threads are broken white water in the shade.
vec3 shine=seaEnv(normalize(R),.3)*(.02+.4*pow(1.-max(dot(n,E),0.),5.))+min(seaGGX(n,E,.28,.02),vec3(.3))*.3+vec3(.008,.0068,.0066);
seaSun=0.;vec3 sky=seaLight(normalize(n+vec3(0.,.6,0.)),0.);seaSun=lit;sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.05,.98,1.08),.5);
vec3 foam=.72*(sky+seaKeyColor*lit/SEA_PI*(.6*max(dot(n,seaKey),0.)+.14));
gl_FragColor=vec4(mix(shine,foam,white/max(1.-(1.-white)*(1.-dark),1e-3)),A);
}`;
};
// The last two strikes on a stone, for the shader: seconds ago and how much water, as a share of the map's own.
export function drainsAt(time, loop, stone, out) {
  const [least, most, tall] = RUNOFF.stones[stone].near,
    last = [];
  STRIKES.forEach(([start, s, , height], i) => {
    if (s < least || s > most) return;
    const turn = Math.floor((time - start) / loop),
      age = time - start - turn * loop,
      size = (height * (0.86 + 0.26 * chance(i + 1, ((turn % 977) + 977) % 977))) / tall;
    if (age < RUNOFF.life) last.push([age, Math.min(1.15, size * size)]);
  });
  last.sort((a, b) => a[0] - b[0]);
  out.forEach((v, k) => v.set(last[k]?.[0] ?? -1, last[k]?.[1] ?? 0, 0, 0));
  return out;
}
