import { BufferAttribute, BufferGeometry } from "three";
import { FORM } from "./film-falls-form.js";
import { glsl, vec } from "./film-plain.js";

// The film's falls (part of ?film=water, landed by film-water.js): one body of water leaving the
// river over its whole slanted lip, thick at the middle, thinning to strands, trickles and drops
// at its sides. Its pictures (water-falls.webp) are laid out by the place along the sheet and by
// the moment each drop left the lip, so the water stretches as it speeds up and never slides.
const cells = FORM.ages.length,
  span = FORM.hi - FORM.lo,
  mix = (a, b, k) => a + (b - a) * k,
  table = (list, b) => {
    const x = (Math.min(Math.max(b, FORM.lo), FORM.hi) - FORM.lo) * ((list.length - 1) / span),
      i = Math.min(Math.floor(x), list.length - 2);
    return mix(list[i], list[i + 1], x - i);
  };
const toWorld = (a, t, y) => [
  FORM.lip[0] + FORM.across[0] * a + FORM.along[0] * t,
  y,
  FORM.lip[1] + FORM.across[1] * a + FORM.along[1] * t,
];
// The water at b, feet along the sheet, `age` seconds after the lip: [a, t], then in the world.
// push: a layer's share of the launch speed.
const drift = (b, age, push = 1) => [
  table(FORM.from, b) + table(FORM.turn, b) * age,
  table(FORM.brink, b) + table(FORM.speed, b) * push * age,
];
export const flight = (b, age, push = 1) =>
  toWorld(...drift(b, age, push), FORM.top - 0.5 * FORM.g * age * age);
// How much water passes there, 0 to 1: how much spray and foam belong to a stream.
export const discharge = (b) =>
  b > FORM.wet[0] && b < FORM.wet[1]
    ? Math.min((table(FORM.depth, b) * table(FORM.speed, b)) / 11, 1)
    : 0;

export const FALLS_FILM = Object.freeze({
  // Its layers, back to front: share of the launch speed, when their water left (s), cover, light.
  layers: Object.freeze([
    Object.freeze([0.84, 2.31, 0.85, 0.5]),
    Object.freeze([1, 0, 1, 1]),
    Object.freeze([1.07, 3.77, 0.4, 1.12]),
  ]),
  grid: Object.freeze([56, 40]),
  // What stands on the pool where it lands: packets of thrown water, and mist.
  cards: Object.freeze([18, 9]),
  lip: Object.freeze([48, 14]),
});

const made = (attributes, index) => {
  const geometry = new BufferGeometry();
  for (const [name, [data, size]] of Object.entries(attributes))
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  return geometry;
};
// The whole fall in one mesh, its layers back to front. aCourse: b, the seconds since the lip,
// the layer's place in time, its cover; aLight: its light. rise: from the form's heights to the page's.
export function fallsGeometryFilm(rise = 0, shape = FALLS_FILM) {
  const [columns, rows] = shape.grid,
    position = [],
    normal = [],
    course = [],
    light = [],
    index = [];
  for (const [push, when, cover, lit] of shape.layers) {
    const base = position.length / 3,
      points = [],
      // Rows crowd toward the lip, where the path bends most.
      // (The last lie under the pool, for when it is low.)
      age = (j) => (FORM.fall + 0.035) * (0.45 * (j / rows) + 0.55 * (j / rows) ** 2),
      b = (i) => mix(FORM.lo, FORM.hi, i / columns),
      get = (i, j) =>
        points[Math.min(Math.max(i, 0), columns) * (rows + 1) + Math.min(Math.max(j, 0), rows)];
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= rows; j++) points.push(flight(b(i), age(j), push));
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= rows; j++) {
        const u = get(i + 1, j).map((v, k) => v - get(i - 1, j)[k]),
          w = get(i, j + 1).map((v, k) => v - get(i, j - 1)[k]),
          c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
          side = c[0] * FORM.along[0] + c[2] * FORM.along[1] + c[1] * 0.2 < 0 ? -1 : 1,
          l = Math.hypot(...c) || 1,
          [x, y, z] = get(i, j);
        position.push(x, y + rise, z);
        normal.push(...c.map((v) => (v * side) / l));
        course.push(b(i), age(j), when, cover);
        light.push(lit);
        if (i === columns || j === rows) continue;
        const a = base + i * (rows + 1) + j,
          d = a + rows + 1;
        index.push(a, d, d + 1, a, d + 1, a + 1);
      }
  }
  return made(
    { position: [position, 3], normal: [normal, 3], aCourse: [course, 4], aLight: [light, 1] },
    index,
  );
}

// The river's last feet, from the page's own first row over the shelf (body: its points, by rows
// of `ring`) to the slanted lip and a little past it, in the river's own frame (film-plain.js).
export function wideLip({ body, across }, { lip, riverAt }, rise = 0, shape = FALLS_FILM) {
  const [columns, rows] = shape.lip,
    end = riverAt(...lip),
    side = riverAt(lip[0] - end.dz * 0.5, lip[1] + end.dx * 0.5).side,
    position = [],
    aRiver = [],
    aFlow = [],
    index = [];
  for (let i = 0; i <= columns; i++) {
    const u = i / columns,
      b = mix(FORM.lo, FORM.hi, u),
      c = u * (across - 1),
      k = Math.min(Math.floor(c), across - 2),
      start = [0, 1, 2].map((axis) => mix(body[k * 3 + axis], body[(k + 1) * 3 + axis], c - k)),
      brink = flight(b, 0),
      depth = table(FORM.depth, b);
    brink[1] += rise;
    for (let j = 0; j <= rows + 2; j++) {
      const a = Math.min(j / rows, 1),
        past = j > rows ? (j - rows) * 0.05 : 0,
        p = past
          ? flight(b, past).map((v, n) => v + (n === 1 ? rise : 0))
          : [0, 1, 2].map((n) => mix(start[n], brink[n], n === 1 ? a * a : a)),
        off = [p[0] - lip[0], p[2] - lip[1]];
      position.push(...p);
      aRiver.push(
        end.s + off[0] * end.dx + off[1] * end.dz,
        (off[1] * end.dx - off[0] * end.dz) * side,
        end.w * 1.25,
        0,
      );
      // It thins toward the lip, most at its sides, and is gone where the falling sheet begins.
      aFlow.push(
        end.dx,
        end.dz,
        mix(1.45 * (1 - (2 * u - 1) ** 8), depth, a ** 1.5) * (1 - 0.6 * (past / 0.1)),
        1,
      );
      if (i === columns || j === rows + 2) continue;
      const at = i * (rows + 3) + j,
        next = at + rows + 3;
      index.push(at, next, at + 1, at + 1, next, next + 1);
    }
  }
  const geometry = made(
    {
      position: [position, 3],
      aRiver: [aRiver, 4],
      aFlow: [aFlow, 4],
      aShade: [new Array(position.length).fill(0), 3],
    },
    index,
  );
  geometry.computeVertexNormals();
  const { array } = geometry.attributes.normal;
  // Whichever way its faces wind, its water faces up.
  for (let i = 0; i < array.length; i += 3)
    if (array[i + 1] < 0) for (let k = 0; k < 3; k++) array[i + k] *= -1;
  return geometry;
}

const list = (name, values) =>
    `const float ${name}[${values.length}]=float[](${values.map(glsl).join(",")});`,
  // Reading the pictures: (cover, light) of the water at b that left the lip at `left` seconds.
  READ = `uniform sampler2D wFalls;
${list("FLOW_AGE", FORM.ages)}
vec2 flowCell(float c,vec2 p,vec2 dx,vec2 dy){p.x=clamp(p.x,${glsl(0.5 / FORM.cell[0])},${glsl(1 - 0.5 / FORM.cell[0])});const vec2 g=vec2(${glsl(1 / cells)},1.);return textureGrad(wFalls,vec2((c+p.x)*g.x,p.y),dx*g,dy*g).rg;}
float flowStep(float age){float s=0.;for(int i=0;i<${cells - 1};i++)s+=clamp((age-FLOW_AGE[i])/(FLOW_AGE[i+1]-FLOW_AGE[i]),0.,1.);return s;}
vec2 flowWater(float b,float age,float left){
vec2 p=vec2((b-(${glsl(FORM.lo)}))/${glsl(span)},left/${glsl(FORM.loop)}),dx=dFdx(p),dy=dFdy(p);float s=flowStep(age),c=min(floor(s),${glsl(cells - 2)}),k=s-c;
vec2 m=mix(flowCell(c,p,dx,dy),flowCell(c+1.,p,dx,dy),k);m.y=m.y*m.y*1.6;return m;}`;

export const wideFallVertex = ({ level }) => `uniform float seaTime;uniform sampler2D wFalls;
attribute vec4 aCourse;attribute float aLight;varying vec3 vSeaW,vN;varying vec4 vSlateClip,vF;varying float vSeaY,vLight;
void main(){
// Broad clumps push the sheet out, so its outline is never a cut edge.
float left=seaTime-aCourse.y-aCourse.z,s=aCourse.y<.3?2.:aCourse.y<.6?3.:4.,g=smoothstep(.10,.55,aCourse.y);
float c=textureLod(wFalls,vec2((s+clamp((aCourse.x-(${glsl(FORM.lo)}))/${glsl(span)},.02,.98))/${glsl(cells)},left/${glsl(FORM.loop)}),4.).r;
vec4 w=modelMatrix*vec4(position+normal*g*(c-.45)*.6*(1.-smoothstep(.6,.88,aCourse.y)),1.);
vSeaW=w.xyz;vN=normal;vF=aCourse;vLight=aLight;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
export const wideFallFragment = ({ pars }) => `${pars}
varying vec3 vN;varying vec4 vF;varying float vLight;
${READ}
void main(){
float age=vF.y,left=seaTime-age-vF.z,b=slateBehindText();vec2 m=flowWater(vF.x,age,left);
// The same water read finer: loose drops and torn edges where the picture runs out of detail.
vec2 d=flowWater(${glsl((FORM.lo + FORM.hi) / 2)}+(abs(fract((vF.x+3.1)*.21)*2.-1.)-.5)*3.6,.46,left*2.63+1.7);
float rim=m.x*(1.-m.x)*4.;m.x=clamp(m.x+(d.x-.45)*.55*rim*smoothstep(.12,.35,age),0.,1.);m.y*=1.+(d.y-.7)*.30;
float white=max(m.x-.07,0.)/.93*vF.w,light=m.y*vLight;
float wide=smoothstep(${glsl(FORM.wet[0])},${glsl(FORM.wet[0] + 1.6)},vF.x)*(1.-smoothstep(${glsl(FORM.wet[1] - 0.9)},${glsl(FORM.wet[1])},vF.x));
float glass=wide*smoothstep(-.01,.035,age)*(1.-smoothstep(.10,.36,age))*step(.99,vF.w);
vec3 E=normalize(cameraPosition-vSeaW),N=normalize(vN);if(dot(N,E)<0.)N=-N;
float A=max(white,glass*.85);A*=smoothstep(vSeaY-.05,vSeaY+.7,vSeaW.y);if(A<.004)discard;
seaSun=seaShadow(vSeaW,N);float on=seaSun;vec3 sun=seaKeyColor*on*.80/SEA_PI;
seaSun=0.;vec3 sky=.80*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));seaSun=on;
// Lit on its face, and through it toward an eye that looks into the sun: thin edges glow.
float l=pow(light,1.7),h=.75/pow(1.5625-1.25*dot(-seaKey,E),1.5);
sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722))),.3);
vec3 c=sun*l*(.30+.16*h*(1.-.5*white))+sky*(.3+.7*l)*.6;
// The clear skin at the lip: dark water with the sky and the low sun on it.
vec3 R=reflect(-E,normalize(N+vec3((m.x-.5)*.25,0.,(d.x-.5)*.25)));R.y=max(R.y,.2);float F=.02+.5*pow(1.-max(dot(N,E),0.),5.);
vec3 clear=vec3(.050,.046,.036)*seaLight(vec3(0.,1.,0.),0.)*1.5+seaEnv(normalize(R),.25)*F+sun*.10*h;
c=mix(clear,c,clamp(white/max(A,.01),0.,1.));
float cY=dot(c,vec3(.2126,.7152,.0722));c*=2.2*(1.-exp(-cY/2.2))/max(cY,1e-4);
gl_FragColor=vec4(c,A*(1.-.9*b));}`;

// Cards that stand on the pool along the landing line. aCentre; aCard: half-width, its beat (s),
// its start, mirrored or mist (0).
export function footGeometry(level, shape = FALLS_FILM) {
  const [splashes, mists] = shape.cards,
    position = [],
    centre = [],
    card = [],
    index = [];
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < splashes + mists; i++) {
    const mist = i < mists,
      k = mist ? i : i - mists,
      b = mix(
        FORM.wet[0] + 0.2,
        FORM.wet[1] - 0.3,
        (k + 0.5 + (random() - 0.5) * 0.7) / (mist ? mists : splashes),
      ),
      much = Math.max(Math.sqrt(discharge(b)), 0.28),
      [x, , z] = flight(b, FORM.fall),
      out = mist ? 0.7 + random() * 1.4 : (random() - 0.35) * 0.9,
      at = [x + FORM.along[0] * out, level, z + FORM.along[1] * out],
      own = [
        mist ? mix(1.7, 2.9, random()) * mix(0.75, 1, much) : mix(1.6, 3, random()) * much,
        mist ? mix(4.5, 7, random()) : mix(1.4, 1.9, random()),
        random(),
        mist ? 0 : random() < 0.5 ? -1 : 1,
      ];
    for (let n = 0; n < 4; n++) {
      position.push(n & 1 ? 1 : -1, n >> 1, 0);
      centre.push(...at);
      card.push(...own);
    }
    index.push(...[0, 1, 2, 1, 3, 2].map((n) => i * 4 + n));
  }
  return made({ position: [position, 3], aCentre: [centre, 3], aCard: [card, 4] }, index);
}
export const footVertex = () => `uniform float seaTime;
attribute vec3 aCentre;attribute vec4 aCard;varying vec3 vSeaW,vAt;varying vec4 vSlateClip,vCard;varying float vSeaY;
void main(){
float mist=step(abs(aCard.w),.5),k=fract(seaTime/aCard.y+aCard.z),w=aCard.x*mix(1.,.65+.75*k,mist);
vec3 r=normalize(vec3(viewMatrix[0].x,0.,viewMatrix[2].x)+1e-6),p=aCentre+r*position.x*w+vec3(0.,(position.y*2.-mist*.55)*w*mix(1.,.8,mist),0.);
p+=mist*${vec([FORM.along[0], 0.35, FORM.along[1]])}*(k*2.1);
vec4 q=modelMatrix*vec4(p,1.);vSeaW=q.xyz;vAt=vec3(position.xy,k);vCard=aCard;vSeaY=modelMatrix[3].y+aCentre.y;
gl_Position=projectionMatrix*viewMatrix*q;vSlateClip=gl_Position;}`;
export const footFragment = ({ pars }) => `${pars}
uniform sampler2D wSplash;varying vec3 vAt;varying vec4 vCard;
void main(){
vec3 v=vAt;vec2 q=vec2(v.x*.5*(vCard.w<0.?-1.:1.)+.5,1.-v.y),dx=dFdx(q)*vec2(.125,.25),dy=dFdy(q)*vec2(.125,.25),m=vec2(0.);
bool mist=abs(vCard.w)<.5;
if(mist){float r=length(vec2(v.x,(v.y-.42)*1.75)),t=seaTime,z=vCard.z;
float n=.5*seaNoise(v.xy*vec2(1.5,2.)+z*31.+vec2(0.,-t*.25))+.3*seaNoise(v.xy*vec2(3.6,4.4)+z*57.+vec2(t*.2,-t*.5))+.2*seaNoise(v.xy*vec2(8.,9.)+z*11.-vec2(0.,t*.8));
m=vec2(smoothstep(1.,.15,r)*smoothstep(.28,.85,n)*sin(3.14159*v.z)*.62,.80);
}else{float k=min(v.z*vCard.y*24.,31.999),j=floor(k),e=k-j;q=clamp(q,.01,.99);
for(int i=0;i<2;i++){float c=min(j+float(i),31.);m+=textureGrad(wSplash,(vec2(mod(c,8.),floor(c/8.))+q)/vec2(8.,4.),dx,dy).rg*(i==0?1.-e:e);}
m.x*=step(v.z*vCard.y,31./24.)*smoothstep(0.,.12,v.y-.07*seaNoise(vec2(v.x*4.,vCard.z*37.)));m.y=m.y*m.y*1.6;}
float A=m.x*smoothstep(-.15,.5,vSeaW.y-vSeaY),b=slateBehindText();if(A<.004)discard;
vec3 E=normalize(cameraPosition-vSeaW);seaSun=seaShadow(vSeaW,vec3(0.,1.,0.));float on=seaSun,l=pow(m.y,1.7);
seaSun=0.;vec3 sky=.8*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722))),.3);seaSun=on;
float h=.75/pow(1.5625-1.25*dot(-seaKey,E),1.5);
vec3 c=seaKeyColor*on*.80/SEA_PI*l*(.30+.16*h*(1.-.5*m.x))+sky*(.3+.7*l)*.6;
gl_FragColor=vec4(c,min(A,1.)*(1.-.9*b));}`;

// For the sea's own shader: the white water the falls make at p (world x, z), how much its rings
// tilt the surface, and the way they do (the churn runs out that way).
const LAND = Array.from({ length: 9 }, (_, i) => {
  const b = mix(FORM.wet[0] + 0.1, FORM.wet[1] - 0.1, i / 8);
  return [...drift(b, FORM.fall), Math.max(discharge(b) ** 0.5, 0.2)];
});
export const landingGlsl = `const vec3 LAND[9]=vec3[](${LAND.map(vec).join(",")});
vec4 flowLanding(vec2 xz,float t){vec2 d=xz-${vec(FORM.lip)},A=${vec(FORM.across)},S=${vec(FORM.along)},p=vec2(dot(d,A),dot(d,S)),g=vec2(0.);float r=99.,q=0.;
if(dot(p-vec2(0.,5.),p-vec2(0.,5.))>196.)return vec4(0.);
for(int i=0;i<8;i++){vec2 e=LAND[i+1].xy-LAND[i].xy,o=p-LAND[i].xy;float k=clamp(dot(o,e)/dot(e,e),0.,1.),l=length(o-e*k);if(l<r){r=l;g=(o-e*k)/max(l,.05);q=mix(LAND[i].z,LAND[i+1].z,k);}}
float seaward=smoothstep(-.6,.8,g.y),white=q*(.62*exp(-r*.42)*seaward+.35*smoothstep(4.6,.6,r));white=max(white,(.55+.45*q)*exp(-r*r*.55));
float rings=(sin(r*4.6-t*7.5)*.6+sin(r*7.7-t*9.6+p.x)*.4)*exp(-r*.38)*smoothstep(.5,1.6,r)*q;return vec4(clamp(white,0.,1.),rings*.16,g.x*A+g.y*S);}`;

// The stone the falls keep wet, and the last water clinging to it: threads that run down the wall
// at their two thin edges. Laid over the cliff's own points.
export const wetStoneVertex = ({
  level,
}) => `varying vec3 vSeaW;varying vec4 vSlateClip;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.));vSlateClip=gl_Position;}`;
export const wetStoneFragment = ({ pars }) => `${pars}
void main(){
vec2 d=vSeaW.xz-${vec(FORM.lip)};float a0=dot(d,${vec(FORM.across)}),y=vSeaW.y+7.5,l=smoothstep(-.5,-12.,y),a=a0;
if(abs(a0)>9.||abs(dot(d,${vec(FORM.along)}))>9.||y>.75)discard;
a+=.35*sin(a*2.3+y*.9)*sin(y*1.7+a)+.2*sin(y*4.1+a*5.);
float back=dot(d,${vec(FORM.along)})-.85*a0,wet=(1.-smoothstep(1.2,2.4,back))*smoothstep(-5.2-1.5*l,-3.9-1.3*l,a)*(1.-smoothstep(3.6+.8*l,4.6+1.2*l,a))*(1.-smoothstep(.35,.75,y));
float side=(1.-smoothstep(.6,1.6,back))*(smoothstep(-4.5,-3.8,a0)*smoothstep(-2.2,-3.,a0)+smoothstep(2.4,3.,a0)*smoothstep(3.9,3.4,a0));
float bed=a0+.22*(seaNoise(vec2(a0*1.7,y*.8))-.5)+.10*(seaNoise(vec2(a0*5.,y*2.6))-.5),run=seaNoise(vec2(bed*9.,(y+seaTime*3.1)*.75))*.6+seaNoise(vec2(bed*17.,(y+seaTime*3.6)*1.7))*.4;
float rill=side*smoothstep(.58,.92,seaNoise(vec2(bed*6.5,7.))*.6+run*.5)*smoothstep(.5,-.3,y)*.7,b=slateBehindText();
float A=1.-(1.-.55*wet)*(1.-rill);if(A<.004)discard;
vec3 E=normalize(cameraPosition-vSeaW),n=normalize(cross(dFdx(vSeaW),dFdy(vSeaW)));if(dot(n,E)<0.)n=-n;
seaSun=seaShadow(vSeaW,n);vec3 R=reflect(-E,n);R.y=max(R.y,.05);
vec3 skin=seaEnv(normalize(R),.35)*(.03+.5*pow(1.-max(dot(n,E),0.),5.))*wet+seaGGX(n,E,.22,.02)*wet*.5;
gl_FragColor=vec4((skin+.42*seaLight(n,0.)*rill)/max(A,.05),A*(1.-.9*b));}`;
