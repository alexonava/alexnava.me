import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Vector4,
  ZeroFactor,
} from "three";

// Waves thrown up by the stacks (The broken coast's picture has one, backlit, at the sun's road). Three
// strikes were simulated offline drop by drop in moving air, lit by the shot's own low sun behind them,
// and are only played here (coast-water.js `burst`). Each is a dozen pictures of how much light its water stops,
// with the water's motion, its sunlight and its skylight beside them; between two pictures the water is
// carried along its own motion, so it moves at every frame.
// The sheet: opacity above, and under it at a quarter of the size, side by side, motion right and up
// ((v*2-1)*go feet a second), sunlight (v*v*sun) and skylight. tex: texels a foot. A run: its card's box
// in feet from the strike [left, right, bottom, top], each picture's second, and its cell as [x, y,
// width, height, left, top on the card]. The balanced tier's file is the same sheet, smaller.
export const SPLASH_SHEET = Object.freeze({
  width: 1024,
  height: 960,
  tex: 20,
  sun: 2,
  go: 34,
  runs: {
    A: {
      box: [-7.6, 4, -1.1, 13],
      times: [
        0.05, 0.114, 0.181, 0.322, 0.472, 0.632, 0.802, 0.981, 1.17, 1.368, 1.576, 1.794, 2.021,
        2.258,
      ],
      cells: [
        [440, 904, 32, 32, 138.5, 245.4],
        [824, 808, 128, 56, 56.2, 229.2],
        [0, 808, 152, 96, 47.7, 187.7],
        [0, 544, 192, 136, 25.4, 148.5],
        [240, 376, 224, 160, 0.0, 123.8],
        [736, 0, 232, 184, 0.0, 110.0],
        [0, 0, 240, 192, -6.2, 104.6],
        [0, 192, 240, 184, -6.2, 112.3],
        [488, 192, 240, 176, -6.2, 120.0],
        [464, 376, 232, 160, -6.2, 137.7],
        [192, 544, 216, 136, 9.2, 158.5],
        [328, 680, 136, 112, 78.5, 171.5],
        [152, 808, 112, 80, 83.1, 192.3],
        [952, 808, 32, 56, 83.8, 218.5],
      ],
    },
    B: {
      box: [-7.6, 4, -1.1, 13],
      times: [
        0.05, 0.114, 0.181, 0.322, 0.472, 0.632, 0.802, 0.981, 1.17, 1.368, 1.576, 1.794, 2.021,
        2.258,
      ],
      cells: [
        [472, 904, 40, 32, 135.4, 246.9],
        [232, 904, 128, 48, 53.1, 240.0],
        [264, 808, 136, 80, 47.7, 208.5],
        [632, 544, 168, 128, 26.9, 162.3],
        [696, 376, 200, 160, 7.7, 133.8],
        [728, 192, 240, 176, -6.2, 115.4],
        [240, 0, 248, 192, -6.2, 103.1],
        [488, 0, 248, 192, -6.2, 101.5],
        [240, 192, 248, 184, -6.2, 109.2],
        [0, 376, 240, 168, -6.2, 125.4],
        [408, 544, 224, 136, -4.6, 150.8],
        [464, 680, 192, 112, 12.3, 170.8],
        [400, 808, 160, 80, 25.4, 199.2],
        [0, 904, 120, 56, 42.3, 232.3],
      ],
    },
    C: {
      box: [-6, 3.6, -1.1, 7.6],
      times: [0.05, 0.114, 0.181, 0.322, 0.472, 0.632, 0.802, 0.981, 1.17, 1.368],
      cells: [
        [512, 904, 32, 32, 127.7, 146.2],
        [360, 904, 80, 48, 106.2, 130.0],
        [720, 808, 104, 64, 82.3, 111.5],
        [656, 680, 128, 112, 69.2, 71.5],
        [800, 544, 144, 128, 51.5, 57.7],
        [0, 680, 160, 128, 40.8, 55.4],
        [160, 680, 168, 128, 27.7, 57.7],
        [784, 680, 168, 112, 28.5, 76.2],
        [560, 808, 160, 80, 44.6, 95.4],
        [120, 904, 112, 56, 77.7, 124.6],
      ],
    },
  },
});
// Where the swell strikes stone: the place (x, z), the height it throws at its greatest (feet), its runs in turn,
// 1 or -1 for the way it leans, and the seconds after the crest at which it goes up (one is up while the other falls).
export const SPLASH = Object.freeze({
  strikes: Object.freeze(
    [
      { at: [113.1, 118.8], height: 9.6, runs: "BA", way: 1, late: 0.1 },
      { at: [122.9, 102.8], height: 7, runs: "C", way: -1, late: 1.85 },
    ].map(Object.freeze),
  ),
  // How high each run was thrown when it was made, and the seconds in which its last thin water goes.
  tall: Object.freeze({ A: 9.4, B: 9.4, C: 5.8 }),
  gone: 0.45,
  // The least of a small swell's throw. The light it returns of the sun and the sky, and where its brightest eases off.
  least: 0.8,
  sun: 0.15,
  sky: 1.12,
  top: 1.05,
});
const { runs: RUNS, width: WIDE, height: HIGH, tex: TEX, go: GO } = SPLASH_SHEET,
  smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

// One strike at an instant. swell: the sea's two long waves ({ k, a, d, w }, ocean.js waveTerms()), whose last crest
// here threw it: the white water at the rock's foot answers the same crest (surgeGlsl()). Fills now ([x, z, size,
// lean]), a and b (the pictures' cells), from (their corners on the card), mix ([how far between them, the seconds
// between them in texels a foot a second, the box's left and top]) and last (its end). False: nothing is in the air.
export function splashAt(
  strike,
  time,
  [first, second],
  sets,
  { now, a, b, from, mix, last, late },
) {
  const [x, z] = strike.at,
    turn =
      (time * first.w + Math.PI / 2 - (first.d[0] * x + first.d[1] * z) * first.k) / (2 * Math.PI),
    crest = Math.floor(turn),
    since = ((turn - crest) * 2 * Math.PI) / first.w,
    high =
      first.a +
      second.a *
        Math.sin(
          (second.d[0] * x + second.d[1] * z) * second.k - second.w * time + 1.7 + second.w * since,
        ),
    run = strike.runs[((crest % strike.runs.length) + strike.runs.length) % strike.runs.length],
    { times, cells, box } = RUNS[run],
    size =
      (strike.height * (SPLASH.least + (1 - SPLASH.least) * smooth(...sets, high))) /
      SPLASH.tall[run],
    // A smaller throw is a quicker one: gravity is the same.
    age = (since - strike.late) / Math.sqrt(size),
    end = times.length - 1;
  if (age < 0 || age >= times[end]) return false;
  let k = 0;
  while (k < end - 1 && age >= times[k + 1]) k++;
  const span = times[k + 1] - times[k],
    f = Math.max(0, (age - times[k]) / span),
    [p, q] = [cells[k], cells[k + 1]];
  now.set(x, z, size, strike.way);
  a.set(p[0], p[1], p[2], p[3]);
  b.set(q[0], q[1], q[2], q[3]);
  from.set(p[4], p[5], q[4], q[5]);
  mix.set(f, span * TEX, box[0], box[3]);
  // Falling, its drops were drawn as hairs a point wide: they are read broader the later it is, as thin rain.
  if (late) late.value = smooth(0.45, 0.85, age / times[end]);
  last.value = Math.min(1, (times[end] - age) / SPLASH.gone) * Math.min(1, age / times[0]);
  return true;
}

// The splashes for the sea's mesh. uniforms: the sea's own; lent: the coast's shared GLSL (`pars`: the scene's light,
// its noise, air and highlight limit), the sea's level, its layers and its share behind the text.
export function createSplashes({
  uniforms,
  relight,
  clock,
  swell,
  sets,
  picture,
  pars,
  level,
  text,
  shade,
}) {
  const glsl = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(5))),
    geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const meshes = SPLASH.strikes.map((strike) => {
    const at = {
        now: new Vector4(),
        a: new Vector4(),
        b: new Vector4(),
        from: new Vector4(),
        mix: new Vector4(),
        last: { value: 0 },
        late: { value: 0 },
      },
      material = new ShaderMaterial({
        name: "EstateSplash",
        uniforms: {
          ...uniforms,
          waterBurst: picture,
          pNow: { value: at.now },
          pA: { value: at.a },
          pB: { value: at.b },
          pFrom: { value: at.from },
          pMix: { value: at.mix },
          pLast: at.last,
          pLate: at.late,
        },
        vertexShader: `uniform vec4 pNow,pA,pB,pFrom,pMix;
uniform float pLast;
varying vec3 vW;
varying vec4 vSlateClip;
varying vec2 vCard;
varying float vSeaY,vAbove;
void main(){
// The card is as large as the two pictures together, and stands upright at the strike, square to the lens.
// Seen from above it leans back from the lens, as the lens looks down, and is never a sheet on edge.
vec2 lo=min(pFrom.xy,pFrom.zw),hi=max(pFrom.xy+pA.zw,pFrom.zw+pB.zw),p=mix(lo,hi,position.xy);vCard=p;
vec2 right=normalize(vec2(viewMatrix[0].x,viewMatrix[2].x)),f=vec2(pMix.z+p.x/${glsl(TEX)},pMix.w-p.y/${glsl(TEX)})*pNow.z;
vSeaY=modelMatrix[3].y+${glsl(level)};vW=vec3(pNow.x+right.x*f.x*pNow.w,vSeaY+f.y,pNow.y+right.y*f.x*pNow.w);
vec3 E=normalize(cameraPosition-vec3(pNow.x,vSeaY,pNow.y));vAbove=smoothstep(.3,.5,E.y);
vW.xz-=normalize(E.xz)*max(f.y,0.)*.55*vAbove;
gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.)*step(1e-4,pLast);vSlateClip=gl_Position;
// It stands in the water, not behind it: its depth is that of a point a little nearer the lens, so the sea's
// level never cuts it along a line. Its foot goes out by itself, in the fragment shader.
vec4 near=projectionMatrix*viewMatrix*vec4(vW+normalize(cameraPosition-vW)*3.2,1.);gl_Position.z=near.z/near.w*gl_Position.w;
}`,
        fragmentShader: `${pars}
uniform sampler2D waterBurst;
uniform vec4 pA,pB,pFrom,pMix;
uniform float pLast,pLate;
varying vec3 vW;
varying vec2 vCard;
varying float vSeaY,vAbove;
const vec2 SIZE=vec2(${glsl(WIDE)},${glsl(HIGH * 1.25)});
// A place on the card, in a picture's own cell; outside it there is no water.
vec2 spot(vec2 p,vec4 cell,vec2 from){return cell.xy+clamp(p-from,vec2(2.),cell.zw-2.);}
float inside(vec2 p,vec4 cell,vec2 from){vec2 q=p-from;return step(2.,min(min(q.x,q.y),min(cell.z-q.x,cell.w-q.y)));}
float small(vec2 p,float i,float soft){return textureLod(waterBurst,(p*.25+vec2(i*${glsl(WIDE / 4)},${glsl(HIGH)}))/SIZE,soft).r;}
// (The motion is a broad one, and read so: its own coarse texels must never show in what it moves.)
vec2 pace(vec2 p){vec2 s=vec2(0.);for(int i=0;i<4;i++){vec2 o=vec2(i<2?-5.:5.,(i&1)==0?-5.:5.);s+=vec2(small(p+o,0.,1.6),small(p+o,1.,1.6));}return (s*.5-1.)*vec2(${glsl(GO)},-${glsl(GO)});}
float tear(vec2 p){p+=11.*vec2(seaNoise(p*.071+3.),seaNoise(p*.063+9.));return .5*seaNoise(mat2(.8,.6,-.6,.8)*p*.052+7.)+.32*seaNoise(mat2(.5,-.87,.87,.5)*p*.13+2.)+.18*seaNoise(mat2(.94,-.34,.34,.94)*p*.31);}
void main(){
// Back to where this water was in the picture before, on to where it will be in the next.
float f=pMix.x;vec2 go=mix(pace(spot(vCard,pA,pFrom.xy)),pace(spot(vCard,pB,pFrom.zw)),f)*pMix.y,p0=vCard-go*f,p1=vCard+go*(1.-f);
p0=vCard-pace(spot(p0,pA,pFrom.xy))*pMix.y*f;p1=vCard+pace(spot(p1,pB,pFrom.zw))*pMix.y*(1.-f);
vec2 q0=spot(p0,pA,pFrom.xy),q1=spot(p1,pB,pFrom.zw),dx=dFdx(vCard)/SIZE*(1.+1.8*pLate),dy=dFdy(vCard)/SIZE*(1.+1.8*pLate);
float w0=inside(p0,pA,pFrom.xy),w1=inside(p1,pB,pFrom.zw),k=smoothstep(.2,.8,f);
float raw=mix(textureGrad(waterBurst,q0/SIZE,dx,dy).r*w0,textureGrad(waterBurst,q1/SIZE,dx,dy).r*w1,k),A=1.-pow(1.-raw,1.35),lod=log2(float(textureSize(waterBurst,0).x)/${glsl(WIDE)});
// What stands out of the water about it is a drop or a torn edge, and catches the sun.
// It is a throw's first second that glitters; the late veils, and one seen from above with the sun behind the lens's back, do not.
float glint=mix(1.,.25,max(vAbove,smoothstep(.5,1.,pMix.x+1.-pLast)*step(pLast,.999)))*smoothstep(.02,.26,raw-mix(textureLod(waterBurst,q0/SIZE,1.8+lod).r*w0,textureLod(waterBurst,q1/SIZE,1.8+lod).r*w1,k));
// A thrown sheet tears as it flies: holes and rags open in it, carried by the water (each picture's rags are its own
// places, so they pass over to the next without a step), more the higher it is. Whole, its fronts were round puffs.
float rag=mix(tear(p0),tear(p1),k),torn=mix(1.,.24+.76*smoothstep(.33,.64,rag),smoothstep(-.4,2.2,pMix.w-vCard.y/${glsl(TEX)}));A*=torn;
// It meets the sea in torn froth, never along a line.
float low=pMix.w-vCard.y/${glsl(TEX)};float ragged=.55*seaNoise(vCard*vec2(.09,.05)+3.)+.3*seaNoise(p0*vec2(.23,.15))+.15*seaNoise(p0*.6),foot=smoothstep(-.35,.95,low+2.1*(ragged-.5))*smoothstep(-.8,-.2,low)*pLast,b=slateBehindText();
A=min(A,.97)*foot;
// Among its drops hangs their own dim mist: the light of the sea behind is lost in it.
float about=(1.-exp(-5.*mix(textureLod(waterBurst,q0/SIZE,3.2+lod).r*w0,textureLod(waterBurst,q1/SIZE,3.2+lod).r*w1,k)))*foot,cover=max(A,.94*about*mix(.45,1.,torn))*mix(1.,.82,vAbove);A=min(A,cover);
if(cover<.004)discard;
vec2 light=mix(vec2(small(q0,2.,0.),small(q0,3.,0.)),vec2(small(q1,2.,0.),small(q1,3.,0.)),k);
light.x=pow(light.x*light.x*${glsl(SPLASH_SHEET.sun)},1.6);
// It was lit with the sun low behind it: from elsewhere, or by a higher sun, less comes through. Its thin torn edge glows.
vec3 E=normalize(cameraPosition-vW);float through=clamp((.16+seaHG(dot(-seaKey,E),.6))/${glsl(0.16 + 0.64 / (4 * Math.PI * (1.36 - 1.2 * 0.967) ** 1.5))},.34,1.2),thin=(1.-A)*(1.-A);
vec3 sun=seaKeyColor*(light.x*through*${glsl(SPLASH.sun)});float Y=dot(sun,vec3(.2126,.7152,.0722));
sun*=${glsl(SPLASH.top)}*(1.-exp(-Y/${glsl(SPLASH.top)}))/max(Y,1e-4)*(vec3(1.06,.93,.82)+thin*vec3(1.5,1.05,.62))*(.85+1.7*glint);
seaSun=0.;vec3 sky=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.08,.95,1.06),.86)*max(light.y,.3)*${glsl(SPLASH.sky)};
vec3 c=((sun+sky*mix(.7,1.,A))*A+sky*.42*(cover-A))/cover;
c=coastAir(filmLimit(c,babelLimit.y),vW,vSeaY,1.-${glsl(shade)}*b,0.);cover*=1.-${glsl(text)}*b;
gl_FragColor=vec4(c*cover,cover);
}`,
        extensions: { derivatives: true },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        blendSrcAlpha: ZeroFactor,
        blendDstAlpha: OneFactor,
      }),
      mesh = new Mesh(geometry, material),
      light = relight(material);
    mesh.name = "estate-sea-splash";
    mesh.frustumCulled = mesh.castShadow = mesh.receiveShadow = false;
    mesh.renderOrder = 0.7;
    mesh.onBeforeRender = () => {
      light();
      if (!picture.value || !splashAt(strike, clock.uniform.value, swell, sets, at))
        at.last.value = 0;
      material.uniformsNeedUpdate = true;
    };
    return mesh;
  });
  return {
    meshes,
    dispose() {
      geometry.dispose();
      for (const mesh of meshes) {
        mesh.removeFromParent();
        mesh.material.dispose();
      }
    },
  };
}
