import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector4,
  ZeroFactor,
} from "three";
import { glsl, vec } from "./film-plain.js";

// Waves thrown up by stone (?film=water): drops, not pictures. A strike sends water up along
// a line at the stone's foot, for as long as the wave takes to run along it; the stone's own
// joints part it into fingers, each tears into drops, and every drop then flies its own way,
// slowed by the air (the flight of film/water/source/burst.py, worked out by the card from a
// drop's number alone: nothing is stored, nothing is simulated).
const RAD = Math.PI / 180;
const [NX, NZ] = [Math.cos(60 * RAD), Math.sin(60 * RAD)];
const [TX, TZ] = [-NZ, NX];
export const THROW = Object.freeze({
  // Drops in a block; blocks a strike of size 0 (small) and 1 (the great stack's) takes; most at once.
  drops: 9000,
  blocks: Object.freeze([1, 5]),
  most: 11,
  // Seconds a strike lasts, and seconds of a film frame a drop streaks over.
  life: 2.6,
  shutter: 1 / 52,
  gravity: 32.2,
});
// Where and when the bay's waves strike stone in its loop (read from the run itself): the
// second, the foot's line (s, n to s, n), how high the water is thrown, and 1 for the great
// stack's own, lit from behind. Each comes back at its own height, and now and then the small
// ones not at all, so no two sets repeat.
const small = (time, s, n, height, half = 1.9) => [time, s - half, n, s + half, n + 0.4, height, 0];
const great = (time, height) => [time, -44.6, 157.6, -35.9, 161.9, height, 1];
export const BURSTS = Object.freeze(
  [
    great(1.95, 7),
    great(8.0, 11),
    great(14.0, 9.4),
    great(19.2, 5),
    small(2.4, -26.5, 159.5, 6),
    small(8.4, -56.5, 151.5, 5),
    small(13.6, -64.5, 154, 6),
    small(4.4, 4.5, 143.5, 6.5),
    small(5.4, 19.5, 134.5, 6.5),
    small(9.65, 8.5, 142.5, 6),
    small(10.4, 19.5, 134.5, 7.5),
    small(15.65, 19.5, 134.5, 6),
    small(20.9, 25.5, 132.5, 5),
    small(4.4, -87.5, 128.5, 6),
    small(10.15, -87.5, 128.5, 7.5),
    small(15.65, -87.5, 128.5, 8),
    small(9.65, -98.5, 134.5, 6),
    small(15.15, -100.5, 134.5, 7),
    small(11.4, -99.5, 177.5, 6),
    small(10.15, -8.5, 134.5, 5),
  ].map(Object.freeze),
);
const chance = (a, b) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
// The strikes in the air at an instant: one entry a block, [line (x, z, x, z)], [age, height,
// seed, 1 for the great stack's]. Returns how many blocks fly.
export function strikesAt(time, loop, lines, throws) {
  let count = 0;
  BURSTS.forEach(([at, s0, n0, s1, n1, height, kind], i) => {
    const turn = Math.floor((time - at) / loop),
      age = time - at - turn * loop;
    if (age >= THROW.life) return;
    const luck = chance(i + 1, ((turn % 977) + 977) % 977);
    if (!kind && luck < 0.12) return;
    const own = height * (kind ? 0.86 + 0.26 * luck : 0.55 + 0.63 * luck);
    for (let k = 0; k < THROW.blocks[kind] && count < THROW.most; k++, count++) {
      lines[count].set(s0 * TX + n0 * NX, s0 * TZ + n0 * NZ, s1 * TX + n1 * NX, s1 * TZ + n1 * NZ);
      throws[count].set(age, own, (((turn % 97) + 97) % 97) * 20 + i, kind + k * 2);
    }
  });
  return count;
}

// What every drop shares: its random numbers, the shadow it flies through, and how it is drawn.
const DROP = `uniform float seaTime,wPixel;uniform vec2 wView;
uniform vec3 seaKey;uniform sampler2D seaShadowMap;uniform mat4 seaShadowMatrix;uniform vec2 seaShadowSet;
varying vec3 vSeaW;varying vec4 vSlateClip,vStreak;varying vec3 vDrop;
uint wSeed;
float next(){wSeed=wSeed*747796405u+2891336453u;uint w=((wSeed>>((wSeed>>28u)+4u))^wSeed)*277803737u;return float((w>>22u)^w)/4294967296.;}
float lattice(vec2 i){vec3 p=fract(vec3(i.xyx)*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float value(vec2 p){vec2 i=floor(p),f=p-i;f*=f*(3.-2.*f);return mix(mix(lattice(i),lattice(i+vec2(1.,0.)),f.x),mix(lattice(i+vec2(0.,1.)),lattice(i+1.),f.x),f.y);}
// Rough noise about 0, near -1 to 1.
float fingers(vec2 p){return (value(p)+.6*value(p*2.03+7.7)+.36*value(p*4.1+3.1)+.2*value(p*8.3+1.9)-1.08)*1.75;}
float lit(vec3 w){if(seaShadowSet.x<.5)return 1.;vec4 c=seaShadowMatrix*vec4(w,1.);c.xyz/=c.w;if(any(lessThan(c.xy,vec2(0.)))||any(greaterThan(c.xy,vec2(1.)))||c.z>1.)return 1.;
return step(c.z-.001,dot(texture2D(seaShadowMap,c.xy),vec4(255./256.)/vec4(16777216.,65536.,256.,1.)));}
// a, b: where it is and where it will be when the shutter closes; size in feet; deep: 0 at the
// torn edge, which passes the sun on, 1 in the heart, which hides it.
void show(vec3 a,vec3 b,float size,float A,float deep,bool puff,bool gone){
vec4 c0=projectionMatrix*viewMatrix*vec4(a,1.),c1=projectionMatrix*viewMatrix*vec4(b,1.);vSeaW=a;gl_Position=mix(c0,c1,.5);vSlateClip=gl_Position;
float px=size*wPixel/max(gl_Position.w,1e-3);A*=min(1.,px*px/.8);px=max(px,1.2);
vec2 go=(c1.xy/max(c1.w,1e-3)-c0.xy/max(c0.w,1e-3))*wView*.5;float run=puff?0.:length(go),ps=clamp(px+run,1.5,96.);
vStreak=vec4(run>.01?vec2(go.x,-go.y)/max(length(go),1e-4):vec2(1.,0.),run/ps,px/ps);A*=sqrt(px/(px+run));
gl_PointSize=ps;vDrop=vec3(A,clamp(deep,0.,1.),puff?1.:0.);
if(gone||A<.004)gl_Position=vec4(2.,2.,2.,1.);else vDrop.y+=2.*floor(1.5-lit(a));}`;
const burstVertex = ({ level, bay }) => `${DROP}
uniform vec4 wLine[${THROW.most}],wThrow[${THROW.most}];uniform sampler2D wBayA;
void main(){
int block=gl_VertexID/${THROW.drops};vec4 line=wLine[block],how=wThrow[block];
bool great=mod(how.w,2.)>.5;
wSeed=uint(gl_VertexID)*1973u+uint(how.z)*9277u+26699u;next();
float q=next(),u0=next(),r1=next(),r2=next(),r3=next(),r4=next(),r5=next(),r6=next(),seed=how.z*.37;
vec2 way=line.zw-line.xy;float wide=length(way);way/=wide;vec2 off=vec2(way.y,-way.x);if(dot(off,${vec([NX, NZ])})<0.)off=-off;
// The wave runs along the foot: the water leaves it later the farther from where it met it.
float along=great?mix(q,.72+.34*(q-.5),step(.42,r6)):q,late=(great?1.1:.7)*pow(.5*u0,1.3)+.22*abs(along-(great?.72:.45))*(great?1.6:1.),t=how.x-late,x=along*wide;
float f=mix(.22,1.12,smoothstep(-.62,.72,fingers(vec2(x/.85+seed,late*1.5))));
float env=great?mix(.16,1.,smoothstep(.0,.74,along))*smoothstep(1.06,.92,along):pow(sin(3.14159*clamp(along*.94+.03,0.,1.)),.6);
float pl=1.-pow(1.-pow(r1,.62),.9),up=sqrt(2.*${glsl(THROW.gravity)}*how.y)*f*env*(.35+.65*pl)*exp(-late*1.1);
float fs=2.6*fingers(vec2(x/1.3+31.+seed,late*2.2))+(great?1.0+5.*(along-.72):2.2*(q-.5)*2.),fo=(great?1.4:2.6)*(1.+.7*fingers(vec2(x/1.1+57.+seed,late*2.)));
float k=.55+.25*(1.-pl),g=${glsl(THROW.gravity)};
// It tears as it flies: every drop leaves its finger's middle a little faster than the last.
vec3 tear=vec3(sqrt(-2.*log(1.-.999*r2))*cos(6.2831853*r3),sqrt(-2.*log(1.-.999*r2))*sin(6.2831853*r3),r4*2.-1.)*(.35+1.25*(1.-pl))*(1.+1.5*r6*r6*r6);
bool puff=r5<.12;
vec3 p[2];
for(int i=0;i<2;i++){float a=max(t+float(i)*${glsl(THROW.shutter)},0.),d=(1.-exp(-k*a))/k;
vec2 at=line.xy+way*(x+fs*d)+off*(fo*d);
p[i]=vec3(at.x,(up+g/k)*d-g/k*a,at.y)+vec3(way.x*tear.x+off.x*tear.z,tear.y*.8,way.y*tear.x+off.y*tear.z)*(.05+.30*a);}
float y0=modelMatrix[3].y+${glsl(level)};
vec2 uv=vec2((dot(p[0].xz,${vec([NX, NZ])})-${glsl(bay[1])})/${glsl(bay[3])},(dot(p[0].xz,${vec([TX, TZ])})+${glsl(-bay[0])})/${glsl(bay[2])});
float water=textureLod(wBayA,uv,1.).x,foot=y0+water-.25;p[0].y+=foot;p[1].y+=foot;
float left=pow(f,1.3)*exp(-max(t,0.)*1.0)*(.4+pl);
// A drop's size, a few of them large; a puff is the fine water between them, thick at the heart.
float size=puff?(.34+.5*r1)*(.75+.8*max(t,0.)):.027*exp(1.3*(r3+r4-1.))*(great?1.:1.15);
// How deep in its finger it flies: the heart hides the sun, the torn edge passes it on.
vec2 eye=normalize(p[0].xz-cameraPosition.xz);float aside=dot(p[0].xz-line.xy-way*x-off*0.,vec2(-eye.y,eye.x)),own=fs*(1.-exp(-k*max(t,0.)))/k*dot(way,vec2(-eye.y,eye.x));
aside=(aside-own)/(.12+.30*max(t,0.));
float deep=smoothstep(.30,.66,f)*exp(-aside*aside*.5)*exp(-max(t,0.)*.32);
show(p[0],p[1],size,puff?(.08+.34*deep)*min(left*1.4,1.)*smoothstep(1.25,.45,t):min(1.,.35+left),deep,puff,t<=0.||p[0].y<foot);
}`;
const burstFragment = ({ pars }) => `${pars}
varying vec4 vStreak;varying vec3 vDrop;
void main(){
vec2 c=gl_PointCoord*2.-1.;float r=length(vec2(max(abs(dot(c,vStreak.xy))-vStreak.z,0.),dot(c,vec2(-vStreak.y,vStreak.x))));
float shape=vDrop.z>.5?pow(max(1.-dot(c,c),0.),1.5):1.-smoothstep(.45*vStreak.w,vStreak.w,r);
if(shape<=.01)discard;
float b=slateBehindText(),shade=step(1.5,vDrop.y),deep=vDrop.y-2.*shade;
vec3 E=normalize(cameraPosition-vSeaW);
// Drops pass the sun on, forward most of all: the torn edge burns, the heart takes the sky's light.
vec3 sun=seaKeyColor*(1.-shade)*(seaHG(dot(-seaKey,E),.72)*.34+.045)*mix(1.,.05,deep)*mix(1.,.30,vDrop.z);
float sY=dot(sun,vec3(.2126,.7152,.0722)),top=1.5;sun*=top*(1.-exp(-sY/top))/max(sY,1e-4);
seaSun=0.;vec3 sky=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.10,1.,.98),.72);vec3 c0=mix(.36,.32,deep)*sky+sun*vec3(1.06,1.,.90);
gl_FragColor=vec4(c0,shape*vDrop.x*(1.-.9*b));
}`;

// Where the falls strike their pool: drops that leap from the churn all along the landing, most
// where most water lands, each its own small flight over and over.
export const LEAP = Object.freeze({ drops: 15000, line: 9 });
// line: [x, z, how much water lands, how high the pool stands] from end to end; out: the way (x, z) the water was heading.
const leapVertex = ({ level, out }) => `${DROP}
uniform vec4 wLand[${LEAP.line}];
void main(){
wSeed=uint(gl_VertexID)*1973u+9277u;next();float q=next()*${glsl(LEAP.line - 1)},r1=next(),r2=next(),r3=next(),r4=next(),r5=next(),r6=next(),at=min(floor(q),${glsl(LEAP.line - 2)});
vec4 land=mix(wLand[int(at)],wLand[int(at)+1],q-at);
bool puff=r5<.10;float g=${glsl(THROW.gravity)},v=(puff?mix(1.6,4.2,r1):mix(2.2,9.5,r1*r1*r1)+1.4*r6)*mix(.6,1.,land.z),life=puff?.95:2.*v/g+.05,beat=seaTime/life+r2,turn=floor(beat),t=(beat-turn)*life;
// It comes in gusts, as the clumps that fall come.
float gust=.5+.5*fingers(vec2(q*1.7+3.,(seaTime-t)*2.3));vec2 way=${vec(out)},side=vec2(way.y,-way.x);
float a0=lattice(vec2(float(gl_VertexID%4096),mod(turn,511.)))*6.2831853,far=(.4+2.1*r3)*(puff?.5:1.);
vec2 go=(way*(.55+.8*cos(a0))+side*sin(a0))*far;vec3 from=vec3(land.x,0.,land.y)+vec3(way.x,0.,way.y)*(r4*1.5-.55)+vec3(side.x,0.,side.y)*(r6-.5)*.5;
from.y=modelMatrix[3].y+${glsl(level)}+land.w;
vec3 p[2];for(int i=0;i<2;i++){float s=t+float(i)*${glsl(THROW.shutter)};p[i]=from+vec3(go.x*s,puff?v*s*(1.-.42*s):v*s-.5*g*s*s,go.y*s);}
float size=puff?(.30+.45*r3)*(.7+1.1*t):.034*exp(1.2*(r3+r4-1.)),cover=clamp(gust*1.5-.15,0.,1.)*land.z;
show(p[0],p[1],size,puff?.15*cover*sin(3.14159*t/life):min(1.,.3+cover)*step(r6,cover+.1),puff?.7:.35*(1.-r3),puff,false);
}`;
function createDrops(name, count, order, { own, extra, vertexShader, glsl: lent, light, ready }) {
  const geometry = new BufferGeometry();
  // The card counts the drops itself; these bytes only say how many there are.
  geometry.setAttribute("position", new BufferAttribute(new Uint8Array(count * 4), 4));
  const material = new ShaderMaterial({
      name,
      uniforms: {
        ...own,
        ...extra,
        wPixel: { value: 1 },
        wView: { value: { x: 1, y: 1 } },
      },
      vertexShader,
      fragmentShader: burstFragment(lent),
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      extensions: { derivatives: true },
    }),
    points = new Points(geometry, material),
    relight = light(material, material.uniforms),
    view = new Vector4();
  points.name = name;
  points.frustumCulled = false;
  points.renderOrder = order;
  points.onBeforeRender = (renderer, _scene, camera) => {
    relight();
    ready?.(geometry);
    renderer.getCurrentViewport(view);
    material.uniforms.wView.value.x = view.z;
    material.uniforms.wView.value.y = view.w;
    material.uniforms.wPixel.value = 0.5 * view.w * camera.projectionMatrix.elements[5];
  };
  return points;
}
export function createLeap({ own, glsl: lent, light, line, out }) {
  return createDrops("FilmLeap", LEAP.drops, 0.7, {
    own,
    extra: { wLand: { value: line.map((v) => new Vector4(...v)) } },
    vertexShader: leapVertex({ level: lent.level, out }),
    glsl: lent,
    light,
  });
}
export function createBursts({ own, glsl: lent, bay, loop, light, clock }) {
  const lines = Array.from({ length: THROW.most }, () => new Vector4()),
    throws = Array.from({ length: THROW.most }, () => new Vector4()),
    points = createDrops("FilmBursts", THROW.drops * THROW.most, 0.7, {
      own,
      extra: { wLine: { value: lines }, wThrow: { value: throws } },
      vertexShader: burstVertex({ level: lent.level, bay }),
      glsl: lent,
      light,
      ready: (geometry) =>
        geometry.setDrawRange(0, strikesAt(clock.uniform.value, loop, lines, throws) * THROW.drops),
    });
  points.geometry.setDrawRange(0, 0);
  return points;
}

// The water that runs back down the great stack after a strike: threads that follow the fall
// line, gather in the joints and thin toward the top, on the stone's own points.
export const RUNOFF = Object.freeze({
  // How much of the stone it needs: heights over the still sea, and as far along the shore.
  from: -1.2,
  to: 9.5,
  along: Object.freeze([-46, -20]),
  // Seconds a strike's water takes to drain away.
  life: 5,
});
// The part of a rock (its mesh's geometry and world matrix) the water can reach, or null.
export function runoffGeometry({ geometry, matrixWorld }, sea) {
  const { position, normal } = geometry.attributes,
    { index } = geometry,
    m = matrixWorld.elements,
    keep = new Int32Array(position.count).fill(-1),
    reach = new Uint8Array(position.count),
    [least, most] = RUNOFF.along,
    points = [],
    normals = [],
    faces = [],
    turn = (x, y, z, w) =>
      [0, 1, 2].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12] * w);
  if (!normal) return null;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = turn(position.getX(i), position.getY(i), position.getZ(i), 1),
      s = x * TX + z * TZ,
      h = y - sea;
    reach[i] = h > RUNOFF.from && h < RUNOFF.to && s > least && s < most ? 1 : 0;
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
    if (f.some((v) => reach[v])) faces.push(...f.map(own));
  }
  if (!faces.length) return null;
  const made = new BufferGeometry();
  made.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  made.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  made.setIndex(new BufferAttribute(new Uint32Array(faces), 1));
  return made;
}
export const runoffVertex = ({
  level,
}) => `varying vec3 vSeaW,vN;varying vec4 vSlateClip;varying float vSeaY;
void main(){vSeaW=position;vN=normal;vSeaY=${glsl(level)}+modelMatrix[3].y;
gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);vSlateClip=gl_Position;}`;
export const runoffFragment = ({ pars }, bay) => `${pars}
uniform sampler2D wBayA,wBayC;uniform vec4 wRun[2];varying vec3 vN;
float fb(vec2 p){return (seaNoise(p)+.55*seaNoise(p*2.1+5.)+.3*seaNoise(p*4.3+9.)-.92)*1.5;}
void main(){
vec3 n=normalize(vN),E=normalize(cameraPosition-vSeaW);
vec2 sn=vec2(dot(vSeaW.xz,${vec([TX, TZ])}),dot(vSeaW.xz,${vec([NX, NZ])}));
vec2 uv=vec2((sn.y-${glsl(bay[1])})/${glsl(bay[3])},(sn.x+${glsl(-bay[0])})/${glsl(bay[2])});
float now=texture2D(wBayA,uv).x,high=max(texture2D(wBayC,uv).y,now),y=vSeaW.y-vSeaY,a=sn.x+.9*sn.y,b=slateBehindText();
// Where water stands on it, and how long since: every wave wets the foot, a strike the face over it.
float wet=1.-smoothstep(high+.1,high+1.5,y+.5*fb(vec2(a/1.7,y/2.))),white=0.;
float slip=.5*seaNoise(vec2(y/.7,a/2.)),up=max(n.y,0.);
for(int i=0;i<3;i++){float age=i<2?wRun[i].x:.9,top=i<2?wRun[i].y:max(high+.9,.6);if(age<0.||top<=0.)continue;
if(i<2)top*=smoothstep(0.,.45,age)*exp(-pow((sn.x+38.)/9.,2.))*(1.-.5*smoothstep(1.,4.5,age));
float h=max(y,0.)/max(top,.2)+.25*fb(vec2(a/1.1,3.+float(i)));if(h>1.25)continue;
float run=seaTime*1.9,w=.60*fb(vec2(a/.13+2.*slip,y/2.6+run/2.6))+.40*fb(vec2(a/1.1+slip,y/3.4+run/3.4));
float dry=i<2?.62*smoothstep(.5,${glsl(RUNOFF.life)},age)+.8*smoothstep(${glsl(RUNOFF.life * 0.75)},${glsl(RUNOFF.life)},age):.34;
white=max(white,smoothstep(.10,.62,w-.42*h+.16*up-.04-dry)*mix(.45,1.,smoothstep(.2,.8,seaNoise(vec2(a/.05,y*1.3+run*1.3))))*smoothstep(1.2,.75,h)*(i<2?1.:.75));
wet=max(wet,smoothstep(1.25,.9,h)*(i<2?1.-.4*smoothstep(3.,${glsl(RUNOFF.life)},age):1.));}
white*=smoothstep(-.12,.08,y-now)*.62;
float A=max(white,.26*wet*smoothstep(-.3,.1,y-now));A*=1.-.9*b;if(A<.004)discard;
seaSun=seaShadow(vSeaW,n);float on=seaSun;
vec3 R=reflect(-E,n);R.y=max(R.y,.03);vec3 skin=seaEnv(normalize(R),.3)*(.02+.45*pow(1.-max(dot(n,E),0.),5.))+min(seaGGX(n,E,.28,.02),vec3(.3))*.25+vec3(.010,.0085,.008);
seaSun=0.;vec3 sky=seaLight(normalize(n+vec3(0.,.6,0.)),0.);seaSun=on;
vec3 foam=vec3(.62,.585,.55)*(sky+seaKeyColor*on/SEA_PI*(.55*max(dot(n,seaKey),0.)+.12));
gl_FragColor=vec4(mix(skin,foam,white/max(max(white,.26*wet),1e-3)),A);
}`;
// The last two strikes on the great stack, for the shader: seconds ago and how high.
export function runsAt(time, loop, out) {
  const last = [];
  BURSTS.forEach(([at, , , , , height, kind], i) => {
    if (!kind) return;
    const turn = Math.floor((time - at) / loop),
      age = time - at - turn * loop;
    if (age < RUNOFF.life)
      last.push([age, height * (0.86 + 0.26 * chance(i + 1, ((turn % 977) + 977) % 977))]);
  });
  last.sort((a, b) => a[0] - b[0]);
  out.forEach((v, k) => v.set(last[k]?.[0] ?? -1, (last[k]?.[1] ?? 0) * 0.66, 0, 0));
  return out;
}
