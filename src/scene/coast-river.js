import { BufferAttribute, BufferGeometry } from "three";
import { SEA_WAVES, waveMotion } from "./sea-waves.js";

// The river's last run in the coast's own shots: one skin laid on the ground's own triangles
// beside and over it, and on the falls' run to the lip (ocean.js createFalls()). Clear water over
// a bed of broken limestone, with stones standing out of it, the waves that stand over its
// ledges, what the current carries and the banks it keeps wet. The bed was laid and lit offline
// and the current solved over it (docs/ASSETS.md): one picture, made into two maps. About the
// tree the wet plain (plain-ground.js) and the ground's own river stay.
export const COAST_RIVER = Object.freeze({
  // The picture's frame, feet: the course's length s at its start, how much river it holds and
  // how far across. Past `turn` it runs back on itself, out of every shot's sight soon after.
  start: -119.2,
  size: Object.freeze([32, 10]),
  lip: 3.4,
  turn: 31.4,
  // The skin: how far up the course it lies, and how far to either side.
  reach: 58,
  wide: 7.5,
  // Height in the picture (feet over the water): value * scale + from.
  height: Object.freeze([2.2, -1.45]),
  // The steepest standing wave the picture holds.
  steep: 1.1,
  // Water ripples: [feet a tile, slope].
  ripples: Object.freeze([
    Object.freeze([13.7, 0.075]),
    Object.freeze([5.3, 0.1]),
    Object.freeze([2.7, 0.085]),
  ]),
  // The share of the solved current's own lead and lag that what it carries shows.
  drift: 0.22,
  // Light lost by feet of water, and what the water itself gives back.
  absorb: Object.freeze([0.52, 0.52, 0.72]),
  body: Object.freeze([0.034, 0.03, 0.025]),
  // The stone: the picture's grey (its square, over 1.9) in the shelf's own colour.
  stone: Object.freeze([0.4, 0.325, 0.25]),
  // How dark the river turns behind the text.
  text: 0.9,
});

const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6))),
  vec = (v) => `vec${v.length}(${v.map(f).join(",")})`;

// The skin's points: the ground's own triangles within reach (`terrain`, whose plane is x, -z)
// and the falls' run (`run`, in the world's axes). aRiver: feet up the course from the picture's
// start, feet across it, whether this is the water's own surface, and how far the point has gone
// over the lip (0 to 1). aWay: the way up the course (x, z).
export function coastRiverGeometry(terrain, run, riverAt, box, shape = COAST_RIVER) {
  const position = [],
    normal = [],
    river = [],
    way = [],
    index = [];
  const point = (x, y, z, n, surface, over) => {
    const at = riverAt(x, z);
    position.push(x, y, z);
    normal.push(...n);
    river.push(at.s - shape.start, at.d * at.side, surface, over);
    way.push(at.dx, at.dz);
    return position.length / 3 - 1;
  };
  if (terrain) {
    const p = terrain.attributes.position.array,
      n = terrain.attributes.normal.array,
      cap = terrain.attributes.slateRiverSurface?.array,
      ids = terrain.index.array,
      seen = new Map(),
      take = (v) => {
        if (!seen.has(v))
          seen.set(
            v,
            point(
              p[v * 3],
              p[v * 3 + 2],
              -p[v * 3 + 1],
              [n[v * 3], n[v * 3 + 2], -n[v * 3 + 1]],
              cap?.[v * 2] ?? 0,
              0,
            ),
          );
        return seen.get(v);
      },
      out = (v) =>
        p[v * 3] < box[0] || p[v * 3] > box[1] || -p[v * 3 + 1] < box[2] || -p[v * 3 + 1] > box[3];
    for (let i = 0; i < ids.length; i += 3) {
      const tri = [ids[i], ids[i + 1], ids[i + 2]];
      if (tri.some(out)) continue;
      const own = tri.map(take);
      if (own.some((k) => Math.abs(river[k * 4 + 1]) < shape.wide && river[k * 4] < shape.reach))
        index.push(...own);
    }
  }
  if (run) {
    const p = run.attributes.position.array,
      n = run.attributes.normal.array,
      course = run.attributes.aCourse.array,
      first = position.length / 3;
    for (let v = 0; v < p.length / 3; v++)
      point(...p.slice(v * 3, v * 3 + 3), n.slice(v * 3, v * 3 + 3), 1, course[v * 2 + 1]);
    for (const v of run.index.array) index.push(first + v);
  }
  const geometry = new BufferGeometry();
  for (const [name, data, size] of [
    ["position", position, 3],
    ["normal", normal, 3],
    ["aRiver", river, 4],
    ["aWay", way, 2],
  ])
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geometry.setIndex(index);
  return geometry;
}
// The land the skin may take, in the world's x and z: about the course from the lip up its reach.
export function coastRiverBox(riverPoint, from, shape = COAST_RIVER) {
  const box = [Infinity, -Infinity, Infinity, -Infinity];
  for (let s = 0; s <= shape.reach; s += 2) {
    const [x, z] = riverPoint(from + s);
    box[0] = Math.min(box[0], x - 12);
    box[1] = Math.max(box[1], x + 12);
    box[2] = Math.min(box[2], z - 12);
    box[3] = Math.max(box[3], z + 12);
  }
  return box;
}

export const coastRiverVertex = (level) => `uniform float coastStudy,waterOn;
attribute vec4 aRiver;
attribute vec2 aWay;
varying vec3 vW,vN;
varying vec4 vSlateClip,vRiver;
varying vec2 vWay;
varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=mat3(modelMatrix)*normal;vRiver=aRiver;vWay=aWay;vSeaY=modelMatrix[3].y+${f(level)};
gl_Position=projectionMatrix*viewMatrix*w*step(.5,coastStudy*waterOn);vSlateClip=gl_Position;
}`;

const ripple = ([tile, slope], i) => {
  const { turn } = waveMotion(tile);
  // Each lies its own way across the current; a wave too small for the pixel goes to the roughness.
  const a = [0, 0.32, -0.41][i],
    [c, s] = [Math.cos(a), Math.sin(a)].map((v) => +v.toFixed(4));
  return `{const mat2 m=mat2(${f(c)},${f(s)},${f(-s)},${f(c)});vec4 x=(texture2D(waterWaves,m*vec2(w.y*slow,w.x)/${f(tile)}+${f(0.37 * i)})-.5)*${f(2 * SEA_WAVES.range * slope)};float o=${f(turn * 0.6)}*t,k=1.-smoothstep(${f(tile * 0.02)},${f(tile * 0.11)},fp),e=${["mix(.7,1.2,gust)", "boil", "boil"][i]};vec2 r=(x.xy*cos(o)+x.zw*sin(o))*m;gm+=vec2(r.y,r.x*slow)*e*k;v+=${f(slope * slope)}*e*e*(1.-k*k)*.5;}`;
};
// pars: the sea's own light, noise, shadow, air and text guard (ocean.js); it also uses riverLight().
export const coastRiverFragment = ({ pars, dusk, air }, shape = COAST_RIVER) => `${pars}
uniform float riverFlow;
uniform sampler2D waterWaves,waterFoam,waterRiver,waterRiverRun;
varying vec3 vW,vN;
varying vec4 vRiver;
varying vec2 vWay;
vec2 riverUv(vec2 at){at.x=${f(shape.turn)}-abs(at.x-${f(shape.turn)});at.y=(4.8-abs(4.8-abs(at.y)))*sign(at.y);return at/${vec(shape.size)}+vec2(0.,.5);}
float riverHeight(float v){return v*${f(shape.height[0])}+(${f(shape.height[1])});}
// Seconds a place's water still has to the lip on the plain channel; of the picture's own shift it
// keeps a part: the current's eddies undo the rest, or its slack edges would draw all it carries into hair.
float riverClock(float x){return x<14.?3.156*(exp(x/20.2)-1.):3.156+(x-14.)*.3125;}
void main(){
float b=slateBehindText();vec3 V=normalize(vW-cameraPosition),E=-V,n=normalize(vN);float fp=max(length(fwidth(vW.xz)),1e-4),t=riverFlow;
seaSun=seaShadow(vW,vec3(0.,1.,0.));float on=seaSun;seaSun=0.;vec3 sky=riverLight(babelFlash.x*(1.-b));seaSun=on;
// The low sun's warmth comes back from the rock about it, as on the shelf beside it.
sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.2,1.,.78),mix(.35,.8,smoothstep(.1,.2,seaKey.y)));vec3 key=seaKeyColor*on*max(seaKey.y,0.)*1.35;
vec2 at=vRiver.xy,up=normalize(vWay+1e-6),ac=vec2(-up.y,up.x),uv=riverUv(at);
vec4 bed=texture2D(waterRiver,uv),run=texture2D(waterRiverRun,uv);
float surface=step(.5,vRiver.z),z0=riverHeight(bed.b),near=at.x-${f(shape.lip)},tau=riverClock(max(near,-3.))+(run.b*4.-1.)*${f(shape.drift)},name=at.y+run.a*2.-1.;
float slow=mix(1.,.5,clamp(near,0.,14.)/14.),D0=max(-z0,0.);
// Beside the drawn banks the skin lies on the ground itself, above the water.
float wet=surface*smoothstep(-.012,.045,-z0);
// What the current carries is laid out by its stream and its time to the lip: it slides, quickens and draws out.
vec2 w=vec2(name,(tau+t)*3.2);
float gust=seaNoise(vec2(w.x*.55+3.,w.y*.16)),boil=mix(.45,1.35,smoothstep(.25,.75,gust*.6+seaNoise(vec2(w.x*1.5,w.y*.45+7.))*.4)),still=smoothstep(0.,.35,D0);
vec2 gm=vec2(0.);float v=.0006;
${shape.ripples.map(ripple).join("\n")}
gm*=mix(.35,1.,still)*mix(.62,1.25,smoothstep(.25,.62,E.y));
float high=smoothstep(.25,.62,E.y),steep=mix(.09,.62,high),fine=1.-smoothstep(.10,.5,fp);
vec2 gs=(run.rg*2.-1.)*${f(shape.steep)}*vec2(at.x>${f(shape.turn)}?-1.:1.,1.)*steep*mix(.6,1.15,(boil-.45)/.9)*fine;
vec2 g2=vec2(gs.x+gm.y,gs.y+gm.x);vec2 g=up*g2.x+ac*g2.y;
vec3 N=normalize(n*vec3(surface)+vec3(0.,1.-surface,0.)+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=.02+.98*pow(1.-ne,5.*exp(-2.69*s))/(1.+22.7*v*s);
// The bed through the water, bent by the surface, its light lost with the way through.
vec3 B=refract(V,normalize(N+vec3(0.,mix(2.4,.9,high),0.)),.75);float lean=min(length(B.xz)/max(-B.y,.2),1.4);vec2 way=normalize(B.xz+1e-6)*lean;way=vec2(dot(way,up),dot(way,ac));
float D1=max(-riverHeight(texture2D(waterRiver,riverUv(at+way*D0*.8)).b),0.),D=mix(D0,D1,.6*smoothstep(0.,.12,D0));
// (Moving water blurs what lies under it, more the deeper it lies and the lower one looks.)
vec4 low=texture2D(waterRiver,riverUv(at+way*D),mix(2.6,.4,high)*smoothstep(0.,.5,D0));
vec3 gone=exp(-D*(1.+sqrt(1.+lean*lean))*${vec(shape.absorb)});
vec3 stone=${vec(shape.stone)}*low.r*low.r,body=stone*(1.+high*clamp(dot(g,normalize(seaKey.xz))*.9,-.35,.6))*mix(1.,.62,smoothstep(0.,.08,D))*mix(.42,1.,high)*(sky+key*low.g*low.g*3.2)*gone+${vec(shape.body)}*(sky+key)*(1.-gone);
vec3 back=seaEnv(normalize(R),clamp(.06+1.1*s,0.,1.))*${dusk};
// Low to the water the stones and the shelf stand between it and the lowest sky.
back*=mix(.42,1.,smoothstep(.05,.34,R.y));
vec3 glit=seaGGX(N,E,sqrt(v+.0025),.02);float gy=dot(glit,vec3(.2126,.7152,.0722));glit*=.8*(1.-exp(-gy/.8))/max(gy,1e-5)*mix(.35,1.,still);
// From above, the ripples that lean from the eye carry the sky in a net of small pale lights.
float net=high*smoothstep(.06,.42,-dot(g,normalize(E.xz)));
vec3 water=body*(1.-F)+(back*(F*(1.+1.2*high)+.09*net)+glit)*(1.-.7*b);
// The bank: the same stone dry, dark and shining where the water keeps it wet.
float broad=riverHeight(textureLod(waterRiver,uv,3.).b),damp=max(exp(-max(z0,0.)/.10),.55*exp(-max(broad,0.)/.22));
vec3 shore=vec3(1.1,1.,.84)*${vec(shape.stone)}*bed.r*bed.r*mix(1.,.55,damp)*(sky+key*bed.g*bed.g*3.2);
vec3 Rb=reflect(V,normalize(n+vec3(0.,1.,0.)));Rb.y=abs(Rb.y)+.02;shore+=seaEnv(normalize(Rb),.4)*${dusk}*(.02+.4*pow(1.-max(E.y,0.),5.))*damp*damp*(1.-.7*b);
vec3 c=mix(shore,water,wet);
// White water: born where the waves tumble and stones part them, carried on and torn; at the lip each stream tears by itself.
float A=bed.a*bed.a*mix(.65,1.5,(boil-.45)/.9);A=max(A,(1.-smoothstep(-1.6,2.4,near))*(.12+.72*smoothstep(.38,.68,seaNoise(vec2(at.y*2.3+3.,(tau+t)*1.7))*.6+seaNoise(vec2(at.y*6.1,(tau+t)*2.9))*.4)));
vec2 torn=vec2(seaNoise(w*vec2(2.1,1.3)),seaNoise(w.yx*vec2(1.7,2.4)+5.))-.5;name+=torn.x*.22;w.y+=torn.y*.5;
vec4 lace=texture2D(waterFoam,vec2(w.y*.55,name)/3.2),fine2=texture2D(waterFoam,vec2(w.y*.5+1.1,name*1.1+.6)/1.7);float rank=lace.r*.62+fine2.r*.38;
float white=mix(smoothstep(1.-A-.30,1.-A+.34,mix(.5,rank,1.5)),A*.6,smoothstep(.05,.3,fp))*smoothstep(.01,.12,A)*wet;
vec3 froth=${vec([0.4, 0.39, 0.375])}*(sky*.8+key*(.5+.8*lace.g))*mix(.6,1.,lace.g);
c=mix(c,froth,white*.8*(1.-${f(shape.text)}*b));
c=filmLimit(c,mix(babelLimit.x,babelLimit.y,white));
${air}
// It ends in the ground as wet rock does: broken, never along a line; and over the lip in the falls' own sheet.
float rim=broad+.5*(seaNoise(vW.xz*.8+9.)-.45)+.34*(seaNoise(vW.xz*2.9)-.5)+.2*(seaNoise(vW.xz*9.)-.5),side=1.-smoothstep(4.6,6.4,abs(at.y)+1.6*(seaNoise(vW.xz*.7)-.5));
float shown=max(side*(1.-smoothstep(.42,.72,rim)),wet)*(1.-smoothstep(${f(shape.reach - 14)},${f(shape.reach - 4)},at.x))*(1.-smoothstep(.55,1.,vRiver.w));
if(shown<.004)discard;
gl_FragColor=vec4(c,shown);
}`;
