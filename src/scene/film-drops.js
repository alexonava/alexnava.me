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

// Loose drops (?film=water): those a strike on stone sheds from its torn edges, and those that leap
// where the falls land. Nothing is stored: the card works out each drop's flight from its number.
export const DROPS = Object.freeze({
  // Seconds of a film frame a drop streaks over.
  shutter: 1 / 52,
  gravity: 32.2,
});
// What every drop shares: its random numbers, the shadow it flies through, and how it is drawn.
export const DROP = `uniform float seaTime,wPixel;uniform vec2 wView;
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
const dropFragment = ({ pars }) => `${pars}
varying vec4 vStreak;varying vec3 vDrop;
void main(){
vec2 c=gl_PointCoord*2.-1.;float r=length(vec2(max(abs(dot(c,vStreak.xy))-vStreak.z,0.),dot(c,vec2(-vStreak.y,vStreak.x))));
float shape=vDrop.z>.5?pow(max(1.-dot(c,c),0.),1.5):1.-smoothstep(.45*vStreak.w,vStreak.w,r);
if(shape<=.01)discard;
float b=slateBehindText(),shade=step(1.5,vDrop.y),deep=vDrop.y-2.*shade;
vec3 E=normalize(cameraPosition-vSeaW);
// Drops pass the sun on, forward most of all: the torn edge burns, the heart takes the sky's light.
vec3 sun=seaKeyColor*(1.-shade)*(seaHG(dot(-seaKey,E),.72)*.34+.13)*mix(1.,.05,deep)*mix(1.,.30,vDrop.z);
float sY=dot(sun,vec3(.2126,.7152,.0722)),top=1.5;sun*=top*(1.-exp(-sY/top))/max(sY,1e-4);
seaSun=0.;vec3 sky=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.10,1.,.98),.72);vec3 c0=mix(.36,.32,deep)*sky+sun*vec3(1.06,1.,.90);
gl_FragColor=vec4(c0,shape*vDrop.x*(1.-.9*b));
}`;

// Where the falls strike their pool: drops that leap from the churn all along the landing, most
// where most water lands, each its own small flight over and over.
export const LEAP = Object.freeze({ drops: 6500, line: 9 });
// line: [x, z, how much water lands] from end to end; out: the way (x, z) the water was heading; pool: poolAt().
const leapVertex = ({ level, out, pool }) => `${DROP}
${pool}
uniform vec4 wLand[${LEAP.line}];
void main(){
wSeed=uint(gl_VertexID)*1973u+9277u;next();float q=next()*${glsl(LEAP.line - 1)},r1=next(),r2=next(),r3=next(),r4=next(),r5=next(),r6=next(),at=min(floor(q),${glsl(LEAP.line - 2)});
vec4 land=mix(wLand[int(at)],wLand[int(at)+1],q-at);
bool puff=r5<.10;float g=${glsl(DROPS.gravity)},v=(puff?mix(1.6,4.2,r1):mix(2.2,9.5,r1*r1*r1)+1.4*r6)*mix(.6,1.,land.z),life=puff?.95:2.*v/g+.05,beat=seaTime/life+r2,turn=floor(beat),t=(beat-turn)*life;
// It comes in gusts, as the clumps that fall come.
float gust=.5+.5*fingers(vec2(q*1.7+3.,(seaTime-t)*2.3));vec2 way=${vec(out)},side=vec2(way.y,-way.x);
float a0=lattice(vec2(float(gl_VertexID%4096),mod(turn,511.)))*6.2831853,far=(.4+2.1*r3)*(puff?.5:1.);
vec2 go=(way*(.55+.8*cos(a0))+side*sin(a0))*far;vec3 from=vec3(land.x,0.,land.y)+vec3(way.x,0.,way.y)*(r4*1.5-.55)+vec3(side.x,0.,side.y)*(r6-.5)*.5;
from.y=modelMatrix[3].y+${glsl(level)}+poolAt(from.xz);
vec3 p[2];for(int i=0;i<2;i++){float s=t+float(i)*${glsl(DROPS.shutter)};p[i]=from+vec3(go.x*s,puff?v*s*(1.-.42*s):v*s-.5*g*s*s,go.y*s);}
float size=puff?(.30+.45*r3)*(.7+1.1*t):.030*exp(1.2*(r3+r4-1.)),cover=clamp(gust*1.5-.15,0.,1.)*land.z;
show(p[0],p[1],size,puff?.15*cover*sin(3.14159*t/life):min(1.,.3+cover)*step(r6,cover+.1),puff?.45:.15*(1.-r3),puff,false);
}`;
export function createDrops(
  name,
  count,
  order,
  { own, extra, vertexShader, glsl: lent, light, ready },
) {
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
      fragmentShader: dropFragment(lent),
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
export function createLeap({ own, glsl: lent, light, line, out, pool }) {
  return createDrops("FilmLeap", LEAP.drops, 0.7, {
    own,
    extra: { wLand: { value: line.map((v) => new Vector4(...v)) } },
    vertexShader: leapVertex({ level: lent.level, out, pool }),
    glsl: lent,
    light,
  });
}
