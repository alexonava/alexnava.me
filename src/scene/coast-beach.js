import { BufferAttribute, BufferGeometry } from "three";

// The beach: a pocket of sand in the head of the bay, between the rocks under the falls, with
// the pool they land in behind it. This file holds its shape and its GLSL; ocean.js lays it in
// the coast's light and lets the sea run up on it.
//
// Frame: s runs along the shore, n out to sea, in feet; heights are over the still sea.
export const BEACH = Object.freeze({
  // The square its maps cover: its least s and n, its width.
  s: -62,
  n: 98,
  span: 48,
  // The relief map: feet = [0] + value * [1]; the dry colour is held times `gain`; the pebbles'
  // feet = value^2 * grit, the froth's = value * froth.
  relief: Object.freeze([-0.045, 0.09]),
  gain: 2,
  grit: 0.12,
  froth: 0.036,
  // Wet sand's colour against dry, and how much more the film of water on it takes.
  soaked: Object.freeze([0.5, 0.465, 0.43]),
  film: 0.2,
  // The pool the falls land in, feet over the sea: its height, its middle, its long way, half its
  // length and breadth; and its way out along the cliff's foot: from, toward.
  pool: 0.9,
  plunge: Object.freeze([-30.3, 111.6, 0.581, 0.814, 9.6, 6.1]),
  spill: Object.freeze([-25.2, 118.3, 0.467, 0.8843]),
  // The froth's own colour: bubbles with sand in them, a cream white.
  foam: Object.freeze([0.71, 0.655, 0.575]),
  // How much smoother soaked sand is than dry once its film has drained, and what the film adds;
  // the film's mirror where it is torn, and what a shred adds; the film's roughness.
  polish: Object.freeze([0.24, 0.3]),
  torn: Object.freeze([0.26, 0.64]),
  sheet: 0.27,
  // How much of the mirror of film and soaked sand shows, by shot: toward The broken coast's low
  // sun a wet strip would burn as one bright patch. phone: how much of that goes too in an upright
  // phone's frame (`foamLoose`), whose foot is this sand in shade.
  gleam: Object.freeze({ "The broken coast": 0.1, phone: 0.85 }),
  // How thick a stone's pebble tiles lie: [feet a tile covers, its turn, its share of grit].
  pebbles: Object.freeze([Object.freeze([4, 0.5, 1]), Object.freeze([2.3, 2.2, 0.62])]),
  // The sea's edge on the sand: the depths over which its own shading gives way to the sea's.
  sea: Object.freeze([0.55, 1.5]),
  // The waves that run up it. every: seconds between them; up: the share of that a run takes to climb,
  // the rest to slide back; reach: how high over the still sea the least and the greatest climb (feet);
  // side: from where to where, going out over the crest, the sea has them and not the pool; apart: the feet
  // between two waves as they come in; from: how far out they begin to break and are white; dries: seconds
  // until the sand they wet has paled, and until its film has drained; mark: how long the line of froth
  // at a run's highest place stays.
  run: Object.freeze({
    every: 5.4,
    up: 0.36,
    reach: Object.freeze([0.45, 1.6]),
    side: Object.freeze([116.5, 121]),
    apart: 24,
    from: Object.freeze([158, 140]),
    dries: Object.freeze([4.2, 1.15]),
    mark: 3.4,
  }),
});
const TX = -Math.sqrt(3) / 2,
  TZ = 0.5;
export const toBeach = (x, z) => [x * TX + z * TZ, x * 0.5 - z * TX];
export const fromBeach = (s, n) => [s * TX + n * 0.5, s * TZ - n * TX];

// The height file: { size, s, n, span, heights } (size x size, s first; NaN where there is no beach).
export async function readBeach(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x31484342) throw new Error("Beach header");
  const size = view.getUint16(4, true),
    [s, n, span, low, scale] = [8, 12, 16, 20, 24].map((at) => view.getFloat32(at, true)),
    steps = view.getFloat32(28, true),
    stream = new Blob([new Uint8Array(buffer, 32)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer()),
    count = size * size,
    held = new Uint16Array(count),
    heights = new Float32Array(count);
  if (raw.length !== count * 2) throw new Error("Beach size");
  for (let i = 0; i < size; i++)
    for (let j = 0; j < size; j++) {
      const k = i * size + j,
        z = raw[k] | (raw[k + count] << 8),
        up = i ? held[k - size] : 0,
        left = j ? held[k - 1] : 0,
        guess = i && j ? up + left - held[k - size - 1] : up + left;
      held[k] = guess + (z & 1 ? -(z + 1) / 2 : z / 2); // wraps at 65,536, as it was written
      heights[k] = held[k] ? low + ((held[k] - 1) / steps) * scale : NaN;
    }
  return { size, s, n, span, heights };
}

// The sand's points, their heights over the still sea at `sea`, and its smooth normals.
export function beachGeometry({ size, s, n, span, heights }, sea = 0) {
  const step = span / (size - 1),
    at = new Int32Array(size * size).fill(-1),
    position = [],
    index = [];
  for (let i = 0; i < size; i++)
    for (let j = 0; j < size; j++) {
      const h = heights[i * size + j];
      if (Number.isNaN(h)) continue;
      at[i * size + j] = position.length / 3;
      const [x, z] = fromBeach(s + i * step, n + j * step);
      position.push(x, sea + h, z);
    }
  for (let i = 0; i + 1 < size; i++)
    for (let j = 0; j + 1 < size; j++) {
      const a = at[i * size + j],
        b = at[(i + 1) * size + j],
        c = at[(i + 1) * size + j + 1],
        d = at[i * size + j + 1];
      if (Math.min(a, b, c, d) >= 0) index.push(a, b, c, a, c, d); // faces up
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  geometry.computeVertexNormals();
  return geometry;
}

const f = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(7))),
  vec = (list) => `vec${list.length}(${list.map(f).join(",")})`;
// The slopes' full scale in each map that keeps its own (coast-water.js SLOPES).
export const TILT = Object.freeze({ ground: 128, grit: 90, foam: 80 });

// The shore's frame as GLSL, and a slope along (s, n) laid on a surface whose normal is n.
export const beachFrameGlsl = `#define BEACH_SPAN ${f(BEACH.span)}
const vec2 BEACH_AT=${vec([BEACH.s, BEACH.n])};
vec2 toBeach(vec2 xz){return vec2(dot(xz,${vec([TX, TZ])}),dot(xz,${vec([0.5, -TX])}));}
vec2 beachTurn(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(p.x*c-p.y*s,p.x*s+p.y*c);}
// A stored slope, per side of the picture, along (rows, columns); of a tile laid down turned by a: along (s, n).
vec2 beachTilt(vec4 x,float full){return (x.ab*255.-128.)*full/127.;}
vec3 beachNormal(vec3 n,vec2 slope){return normalize(n-n.y*vec3(dot(slope,${vec([TX, 0.5])}),0.,dot(slope,${vec([0.5, -TX])})));}
// The pool under the falls and its way out: feet over the sea, -9 elsewhere.
float beachPool(vec2 p){vec2 d=p-${vec(BEACH.plunge.slice(0, 2))},L=${vec(BEACH.plunge.slice(2, 4))},e=p-${vec(BEACH.spill.slice(0, 2))},V=${vec(BEACH.spill.slice(2, 4))};
float a=dot(d,L)/${f(BEACH.plunge[4])},b=(-d.x*L.y+d.y*L.x)/${f(BEACH.plunge[5])},u=dot(e,V),v=-e.x*V.y+e.y*V.x;b=b>0.?b:b*.6;
bool here=a*a+b*b<2.7||(u>-1.&&u<13.5&&abs(v-.35*sin(u*.5))<2.7);return here?${f(BEACH.pool)}-.32*smoothstep(1.,4.5,u)-.50*smoothstep(8.5,13.,u):-9.;}`;

// The waves on the beach, in closed form, for the sand and the sea alike. beachBeat(p, t): which wave,
// and how far on it is, where its water meets the sand; they come in a little aslant and uneven.
// beachReach(k, s): how high the k-th climbs at s along the shore: small and great by turns, in tongues.
// beachRun(p, h, t): the water's level there over the still sea; how wet the ground at height h is and
// how much of a film it still has; and the froth the runs before left at their highest lines.
// beachBore(p, t): the waves on their way in: how white the water is there, and how far up its face.
const RUN = BEACH.run;
export const beachRunGlsl = `float beachBeat(vec2 p,float t){return t/${f(RUN.every)}+.012*p.x+.34*seaNoise(vec2(p.x*.07+3.,1.5));}
float beachReach(float k,float s){return mix(${f(RUN.reach[0])},${f(RUN.reach[1])},.55*seaHash(vec2(k,7.))+.45*(.5+.5*sin(k*1.9)))*(.70+.60*seaNoise(vec2(s*.21+k*5.3,k*1.7)));}
vec4 beachRun(vec2 p,float h,float t){
float x=beachBeat(p,t),k=floor(x),at=x-k,side=smoothstep(${f(RUN.side[0])},${f(RUN.side[1])},p.y);vec4 o=vec4(0.);if(side<=0.||h>${f(RUN.reach[1] * 1.3 + 0.3)})return o;
for(int j=0;j<3;j++){float top=max(beachReach(k,p.x)*side,.01),back=(at-${f(RUN.up)})/${f(1 - RUN.up)},climb=1.-at/${f(RUN.up)},now=at<${f(RUN.up)}?top*(1.-climb*climb):top;
if(j==0)o.x=at<${f(RUN.up)}?now:top*(1.-back*back);
// How long since the water, sliding back, left the ground at h.
float gone=max(at-${f(RUN.up)}-${f(1 - RUN.up)}*sqrt(clamp(1.-h/top,0.,1.)),0.)*${f(RUN.every)},under=1.-smoothstep(now-.03,now+.05,h);
o.y=max(o.y,under*exp(-gone/${f(RUN.dries[0])}));o.z=max(o.z,under*exp(-gone/${f(RUN.dries[1])}));
float line=(h-top)/.045;if(at>${f(RUN.up)})o.w=max(o.w,exp(-line*line-(at-${f(RUN.up)})*${f(RUN.every / RUN.mark)}));
k-=1.;at+=1.;}return o;}
vec2 beachBore(vec2 p,float t){float white=smoothstep(${f(RUN.from[0])},${f(RUN.from[1])},p.y)*(1.-smoothstep(24.,31.,abs(p.x+40.)));if(white<=0.)return vec2(0.);
float x=beachBeat(p,t)+(p.y-127.-2.2*(seaNoise(p*.23+vec2(0.,t*.12))-.5))/${f(RUN.apart)},k=floor(x),at=x-k,big=beachReach(k,p.x)/${f(RUN.reach[1])};
// Its broken front, and the froth it draws out behind it.
float front=smoothstep(0.,.02,at)*(1.-smoothstep(.05,.13+.10*big,at)),tail=exp(-at*4.5)*(1.-at);
return white*vec2(big*max(front,.62*tail),(smoothstep(0.,.05,at)-smoothstep(.05,.30,at))*big);}`;

// The ground at p (s, n), h over the still sea, `level` the water's there and pool the pool's.
export const beachGroundGlsl = `uniform sampler2D waterSand,waterGround,waterLay,waterGrit;
struct BeachGround{vec3 colour;float relief,wet,film,rough,stone;vec2 slope;};
BeachGround beachGroundAt(vec2 p,float h,float pool,float struck,vec2 run){
vec2 q=(p-BEACH_AT)/BEACH_SPAN;BeachGround g;g.colour=texture2D(waterSand,q).rgb/${f(BEACH.gain)};
vec2 px=fwidth(p);float pix=max(px.x,px.y);
// (Between the picture's points, or its fine ripples would show them as a weave.)
const vec2 half_=vec2(.5,-.5)/512.;vec4 gr=(texture2D(waterGround,q+half_.xx)+texture2D(waterGround,q+half_.xy)+texture2D(waterGround,q+half_.yx)+texture2D(waterGround,q+half_.yy))*.25;
float relief=${f(BEACH.relief[0])}+${f(BEACH.relief[1])}*gr.r,lay=clamp(texture2D(waterLay,q).r,0.,1.)*1.12,st=0.,num=0.;vec2 tl=${f(BEACH.relief[1])}/BEACH_SPAN*beachTilt(gr,${f(TILT.ground)}).yx,ts=vec2(0.);
// Wet at the sea and where the waves ran up it (run: how wet, how much of a film), paling as it dries; a little
// damp, to a ragged edge, above the highest of them.
float e=h+1.6*relief+.20*(seaNoise(p*.7+3.)-.5)+.10*(seaNoise(p*2.3)-.5),k=h-pool+4.*relief;g.wet=max(max(max(1.-smoothstep(.0,.30,e),run.x),.36*(1.-smoothstep(.95,1.6,e))),max(.85*(1.-smoothstep(.02,.40,k)),struck));g.film=max(max(1.-smoothstep(-.05,.15,e),run.y),.7*(1.-smoothstep(-.02,.06,k)));
float bare=smoothstep(-.12,.12,e)*smoothstep(-.10,.06,k);
g.wet=max(g.wet,.30*(1.-smoothstep(1.55,2.05,h)));float dry=1.-.55*g.wet;
${BEACH.pebbles
  .map(
    ([size, turn, k]) =>
      `{vec2 u=beachTurn(p,${f(turn)}).yx/${f(size)};vec4 x=texture2D(waterGrit,u);float a=x.r,i=texture2D(waterGrit,u,-1.).g,o=i>.77?(i-.77)*2.2:i*1.3;a=${f(BEACH.grit * k)}*a*a;float on=smoothstep(o-.02,o+.06,lay)*step(.001,a);a*=on;if(a>st){st=a;num=i;ts=on*${f((BEACH.grit * k) / size)}*beachTurn(beachTilt(x,${f(TILT.grit)}),${f(-turn)});}}`,
  )
  .join("\n")}
g.stone=smoothstep(.0015,.007,st);
vec3 tone=num>.77?vec3(.50,.45,.37):vec3(.185,.152,.120)+fract(num*7.3)*vec3(.155,.130,.100);g.colour=mix(g.colour,mix(tone,g.colour*.9,.85*smoothstep(.012,.045,pix)),g.stone);
// Stones a pixel cannot hold lie flat, so they never sparkle or turn to black specks.
float up=st>.003&&st*.62>relief*.5?1.-smoothstep(.015,.07,pix):0.;g.relief=relief+up*(st*.62-relief*.5);g.slope=tl+up*(ts*.62-tl*.5);
g.colour*=(1.-g.wet*${vec(BEACH.soaked.map((v) => 1 - v))})*(1.-${f(BEACH.film)}*g.film*(1.-g.stone));
float sunk=1.-.60*g.film*(1.-g.stone);g.relief*=sunk;g.slope*=sunk;
float whole=smoothstep(-.7,1.1,sin(p.x*2.3+1.7*sin(p.y*.9+1.))+.6*sin(p.x*5.1-p.y*.8+2.*sin(p.x*1.1)));
// bare: no mirror of film or sand on ground under water.
g.film*=(1.-.8*g.stone)*(${f(BEACH.torn[0])}+${f(BEACH.torn[1])}*whole)*bare;
g.rough=.94-g.wet*(${f(BEACH.polish[0])}+${f(BEACH.polish[1])}*whole)*bare-.10*g.stone*(1.-g.wet);
// What the pixel cannot hold of the slopes comes back as roughness, so a far wet beach is no polish.
g.rough=pow(pow(g.rough,4.)+.014*smoothstep(.02,.20,pix)*dry*dry,.25);return g;}`;

// White water for the whole coast, from one tile (the order in which foam opens, the height of
// its bubbles, that height's slope). x how white, y how high in its own relief; slope: how its
// surface tilts, along (s, n). Low cover is lace, threads that hang together; more closes the
// cells; full cover is froth.
export const foamGlsl = `uniform sampler2D waterFoam;uniform float foamLoose;
vec4 foamTile(vec2 p,vec2 px,vec2 py,float turn,float size,vec2 off){return textureGrad(waterFoam,(beachTurn(p,turn)/size+off).yx,(beachTurn(px,turn)/size).yx,(beachTurn(py,turn)/size).yx);}
vec2 foamOver(vec2 p,vec2 px,vec2 py,float cover,out vec2 slope){
slope=vec2(0.);if(cover<.012)return vec2(0.);
float A=clamp(cover+1.5*(foamTile(p,px,py,.9,17.3,vec2(0.)).r-.5)*cover*(1.-cover),0.,1.)*smoothstep(.012,.10,cover),thin=smoothstep(.03,.36,A);
A=max(A,.33*smoothstep(0.,.03,A)); // under a third of cover the lace keeps its threads and fades whole
// In a phone's frame that lace would read as a net: two broader readings of the same picture tear it into drifts.
float loose=0.,tear=0.;if(foamLoose>0.){tear=smoothstep(.22,.80,.55*foamTile(p,px,py,2.1,11.9,vec2(.37,.64)).r+.45*foamTile(p,px,py,-.7,5.3,vec2(.71,.18)).g);loose=foamLoose*(1.-smoothstep(.55,.95,A));A=mix(A,clamp(A*(.12+1.55*tear),0.,1.),loose);}
// Far off a pixel holds the whole pattern: its share of white is then the cover itself.
float w=mix(.135+.06*A,.5,smoothstep(3.,40.,max(length(px),length(py))*160.)),near=smoothstep(.35,.7,A);const vec2 L=vec2(1.,.60),C=vec2(1.,.82);
vec4 r=foamTile(p*C,px*C,py*C,.35,3.2,vec2(.12,.31));vec2 tilt=C*beachTurn(beachTilt(r,${f(TILT.foam)}),-.35)/3.2;float high=r.y;
r.x=mix(foamTile(p*L,px*L,py*L,.35,3.2,vec2(.12,.31)).r,r.x,near);
float edge=clamp((r.x-1.+A+w)/(2.*w),0.,1.);vec2 rim=3.*edge*(1.-edge)/w*(.5+.4*A)*1.16*tilt;
float op=smoothstep(1.-A-w,1.-A+w,r.x)*mix(.34+.42*A,1.+.04*A,smoothstep(0.,.26+.35*A,r.x-1.+A+w)),milk=clamp(.75+1.1*(high-.5),0.,1.)*.55*smoothstep(.22,.95,A);
float whole=(.12+.88*thin)*smoothstep(0.,.04,thin)*.97,white=(1.-(1.-min(op,1.))*(1.-milk))*whole,thick=${f(BEACH.froth)}*(.30+.70*smoothstep(.25,.85,A));
if(loose>0.)white=max(white*(1.-.25*loose),loose*tear*tear*.30*(.35+.65*high)*smoothstep(.03,.30,A));
slope=white*thick*tilt+high*thick*whole*(1.-milk)*rim;slope*=1.6/max(1.6,length(slope));return vec2(white,high);}
// Foam that runs: the still pattern twice, riding out on flow (feet a second) in turn.
vec2 foamRun(vec2 p,vec2 px,vec2 py,float cover,vec2 flow,float t,out vec2 slope){vec2 a=fract(t/3.+vec2(0.,.5)),m=1.-abs(2.*a-1.),j=floor(t/3.+vec2(0.,.5)),u,v;
vec2 o=m.x*foamOver(p-flow*(a.x-.5)*.55+j.x*vec2(1.7,.9),px,py,cover,u)+m.y*foamOver(p-flow*(a.y-.5)*.55+j.y*vec2(1.7,.9)+2.3,px,py,cover,v);slope=m.x*u+m.y*v;return o;}
// Its light: thousands of bubbles deep, so half of it has lost the shape of its lumps and much
// comes through from behind; its lumps stand up into a low sun. The sky's share is warmed by the sunlit cliff. Dark in its creases.
vec3 foamLit(vec3 n,vec3 sun,vec3 sky,float high){float d=dot(n,seaKey);sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.22,1.06,.92),.6);
return ${vec(BEACH.foam)}*mix(.62,1.06,smoothstep(.20,.70,high))*(sun*(.58*(.55*max(d,0.)+.45*max(seaKey.y,.26))+.42*max(-d,0.))+sky);}`;
