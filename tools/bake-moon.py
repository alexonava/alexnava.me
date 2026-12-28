# bake-moon.py OUT.png [--size 400] [--lit .85] [--phase waning|waxing] [--full]
# The moon The watch shows, drawn from the places of its own seas, rays and craters (selenographic
# longitude and latitude, degrees, east and north positive) and lit by the scene's evening sun.
# Nothing is downloaded: every place and size below is typed in from general knowledge of the moon.
import sys, numpy as np
from PIL import Image
arg = lambda k, d: type(d)(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d
OUT, SIZE, PHASE = sys.argv[1], arg("--size", 400), arg("--phase", "waning")
SS = arg("--ss", 3)
N = SIZE * SS
R = 0.47          # the disc's radius as a share of the picture's width (solar-body.js MOON_LOOK.map)
# The share of the disc that is lit. The sun (0.52, 0.06, 0.85) stands 116.7 degrees from the disc, seen
# from The watch, which would light 0.725 of it: the owner asked for a moon nearly full.
LIT = arg("--lit", .85)
ELONG = np.degrees(np.arccos(1 - 2 * LIT))
LIMB = 169.6      # the bright limb's direction on screen, degrees from the right, anticlockwise
D = np.pi / 180
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
x = ((xx + .5) / N - .5) / R
y = -((yy + .5) / N - .5) / R
r2 = x * x + y * y
z = np.sqrt(np.maximum(1 - r2, 0))
inside = r2 < 1
# North on screen: square to the light. Waning lights the moon's west (left with north up), waxing its east.
north = (LIMB - 90 if PHASE == "waning" else LIMB + 90) * D
nx, ny = np.cos(north), np.sin(north)
X = x * ny - y * nx      # the moon's east
Y = x * nx + y * ny      # the moon's north
P = np.stack([X, Y, z], -1)
def at(lon, lat): return np.array([np.cos(lat*D)*np.sin(lon*D), np.sin(lat*D), np.cos(lat*D)*np.cos(lon*D)], np.float32)
def frame(lon, lat):
    c = at(lon, lat); e = np.array([np.cos(lon*D), 0, -np.sin(lon*D)], np.float32); n = np.cross(c, e); return c, e, n
def sm(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
# ---- noise on the sphere
rng = np.random.default_rng(11)
LAT = rng.random((64, 64, 64), np.float32)
def val(q):
    i = np.floor(q).astype(int); f = q - i; f = f*f*f*(f*(f*6-15)+10); i &= 63; j = (i + 1) & 63
    g = lambda a, b, c: LAT[a[..., 0], b[..., 1], c[..., 2]]
    l = lambda a, b, t: a + (b - a) * t
    return l(l(l(g(i,i,i), g(j,i,i), f[...,0]), l(g(i,j,i), g(j,j,i), f[...,0]), f[...,1]),
             l(l(g(i,i,j), g(j,i,j), f[...,0]), l(g(i,j,j), g(j,j,j), f[...,0]), f[...,1]), f[...,2])
def fbm(q, o=5, g=.55):
    s = 0; a = 1; t = 0
    for k in range(o): s = s + a * (val(q * 2**k + 17.3 * k) - .5); t += a; a *= g
    return s / t
warp = np.stack([fbm(P * 4 + 5, 5), fbm(P * 4 + 25, 5), fbm(P * 4 + 45, 5)], -1)
fine = np.stack([fbm(P * 14 + 5, 4), fbm(P * 14 + 25, 4), fbm(P * 14 + 45, 4)], -1)
edge = np.stack([fbm(P * 34 + 5, 3), fbm(P * 34 + 25, 3), fbm(P * 34 + 45, 3)], -1)
Q = P + warp * .27 + fine * .10 + edge * .035; Q /= np.linalg.norm(Q, axis=-1, keepdims=True)
def ell(lon, lat, a, b=None, rot=0, q=Q):
    b = b or a; c, e, n = frame(lon, lat); u = q @ e; v = q @ n; w = q @ c
    s = np.degrees(np.arctan2(np.hypot(u, v), w)) / np.maximum(np.hypot(u, v), 1e-6); u, v = u * s, v * s
    t = rot * D; return np.hypot((u*np.cos(t) + v*np.sin(t)) / a, (v*np.cos(t) - u*np.sin(t)) / b)
# ---- the seas: longitude, latitude, half width, half height, turn, depth, softness
SEAS = [
 (-17, 33.5, 18.5, 17.5, 0, .92, .10),   # Imbrium
 (17.8, 27.5, 11, 10.5, 0, .95, .10),    # Serenitatis
 (30, 9, 15, 10.5, -20, 1.0, .16), (36, 2, 8, 7, 0, .95, .2), (24, 3, 7, 5, 0, .9, .2),   # Tranquillitatis
 (59, 17, 8.6, 6.6, 0, 1.05, .08),       # Crisium
 (51, -5, 9, 11, 0, .9, .18), (54, -16, 6, 8, 0, .75, .25),   # Fecunditatis
 (35, -15.5, 5.6, 5.8, 0, .85, .15),     # Nectaris
 (-16, -21, 11, 9.5, 10, .85, .22), (-9, -17, 5, 6, 0, .7, .3),   # Nubium
 (-23, -10, 7, 6, 0, .85, .25),          # Cognitum
 (-39, -24, 6.8, 6.8, 0, .98, .10),      # Humorum
 (-28, -32, 7, 3, 0, .5, .4),            # Epidemiarum
 (-32, 3, 11, 8, 0, .8, .3),             # Insularum
 (3.5, 13.5, 4.4, 3.8, 0, .85, .2), (1, 1.5, 4.5, 2.6, 0, .7, .3), (-8.5, 11.5, 4.2, 4, 0, .85, .25),   # Vaporum, Medii, Aestuum
 (-55, 20, 16, 19, 10, .95, .16), (-50, 38, 14, 11, 20, .85, .2), (-58, 4, 11, 13, 0, .95, .2), (-46, -3, 12, 10, 0, .9, .25), (-44, 12, 10, 12, 0, .9, .3),   # Procellarum
 (-58, 53, 11, 5, 15, .7, .3), (-36, 57, 13, 3.6, 4, .75, .3), (-12, 59, 14, 3.4, 0, .72, .3), (12, 57, 12, 3.6, -3, .78, .3), (32, 53, 10, 3.4, -10, .7, .35),   # Roris, Frigoris
 (30, 38, 7, 4, 0, .55, .4),             # Somniorum
 (-32, 45, 4.2, 3.4, 0, .85, .2),        # Iridum
 (82, 57, 4, 4, 0, .8, .2), (86, 13, 4, 7, 0, .6, .3), (87, -2, 5, 6, 0, .6, .3),
]
sea = np.zeros((N, N), np.float32); near = np.zeros_like(sea)
for lon, lat, a, b, t, k, s in SEAS:
    m = k * (1 - sm(1 - 1.5 * s - .05, 1 + 1.5 * s + .05, ell(lon, lat, a, b, t))); sea = 1 - (1 - sea) * (1 - np.minimum(m, 1)) if k <= 1 else np.maximum(sea, np.minimum(m, 1))
for lon, lat, a, k in [(-68.5, -5.3, 2.6, .95), (-9.3, 51.6, 1.5, .85), (-54, -44.5, 2.6, .35), (-75, 1, 2.2, .4), (26, -21, 3, .15)]:   # Grimaldi, Plato, Schickard, Riccioli
    sea = np.maximum(sea, k * (1 - sm(.75, 1.15, ell(lon, lat, a, q=P + fine * .02))))
# Bright shores that stand in the seas: the Apennines, the Carpathians, the Alps, the Caucasus, the Haemus.
for lon, lat, a, b, t, k in [(-3, 19, 8.5, 2.4, 35, .9), (-24, 15.2, 6, 1.4, -5, .6), (1, 48, 5, 2.2, -45, .8), (9.5, 37, 3, 5, 0, .75), (12, 18.5, 5.5, 1.8, -28, .7), (-14, 0, 5, 7, 20, .55), (-30, -14, 2.4, 3.4, 0, .5), (-36, 15, 5, 3, 0, .25)]:
    sea *= 1 - k * (1 - sm(.5, 1.2, ell(lon, lat, a, b, t)))
mott = fbm(P * 7 + 80, 5); broad = fbm(P * 2.6 + 130, 4)
# ---- albedo (linear, highlands about 1)
spots = fbm(P * 24 + 610, 4)
high = 1.0 + .55 * mott + .28 * broad + .30 * spots
mare = .455 + .50 * fbm(P * 5 + 200, 5) + .22 * broad + .16 * spots
mare = mare - .07 * (1 - sm(.6, 1.1, ell(30, 8, 15, 11))) - .05 * (1 - sm(.7, 1.1, ell(-55, 18, 14, 18))) + .05 * (1 - sm(.3, 1, ell(17.8, 27.5, 9)))
alb = high * (1 - sea) + mare * sea
# The southern highlands and the limb lands stand a little brighter.
alb *= 1 + .10 * sm(-.15, -.75, Y) * (1 - sea)
# ---- bright young craters: halo and rays (longitude, latitude, crater radius, halo radius, brightness, rays, ray length)
RAYS = [(-11.4, -43.3, 1.4, 5.5, .62, 13, 58), (-20, 9.6, 1.55, 7.5, .42, 17, 17), (-38, 8.1, .6, 4.8, .40, 11, 11), (-47.5, 23.7, .8, 3.4, .75, 9, 9),
 (47, 16, .5, 3, .5, 5, 11), (61, -9, 2.2, 5, .25, 9, 10), (-63.5, -24.7, .4, 4, .5, 9, 13), (-10, 73.5, .8, 4.5, .4, 9, 16), (16, 16.2, .5, 1.6, .55, 5, 5),
 (9, 14.5, .6, 1.5, .4, 0, 0), (52, -32, .6, 4, .5, 9, 14), (-78, 8, .5, 4, .4, 7, 12), (-5, -2, .3, 2, .25, 5, 4), (-1.3, -3.2, .4, 1.6, .3, 5, 3), (-4, 1.9, .4, 1.4, .3, 0, 0), (-32.8, -8.3, .3, 1.4, .3, 0, 0), (-30, 25.6, .3, 1.2, .25, 5, 3), (29, -11.4, 1.6, 3, .14, 0, 0)]
for lon, lat, rc, halo, k, n, length in RAYS:
    c, e, nn = frame(lon, lat); q = P + fine * .012; u, v, w = q @ e, q @ nn, q @ c
    d = np.degrees(np.arctan2(np.hypot(u, v), w)); th = np.arctan2(v, u) + .10 * (fbm(P * 6 + lon, 3))
    g = k * np.exp(-(d / halo) ** 1.5)
    if n:
        rr = np.random.default_rng(int(abs(lon * 7 + lat * 3)) + 5); ray = 0
        for j in range(n):
            a0 = 2 * np.pi * (j + .75 * rr.random()) / n; L = length * (.35 + .9 * rr.random() ** 1.5); wd = (.018 + .035 * rr.random())
            dt = (th - a0 + np.pi) % (2 * np.pi) - np.pi
            ray = np.maximum(ray, np.exp(-(dt * np.sin(np.minimum(d, 90) * D) / (wd * (.35 + d / length) * np.sin(min(length, 60) * D) * .55 + .004)) ** 2) * np.exp(-(d / L) ** 2) * sm(rc, 2.2 * rc, d) * (.45 + .55 * rr.random()))
        if lat == -43.3:   # Tycho's own long rays: toward Nubium's west, the north-east over the highlands, the west and the south
            for brg, L, wd, s in [(24, 80, .02, .75), (52, 62, .022, .6), (-28, 45, .02, .75), (-36, 50, .012, .5), (78, 45, .02, .5), (-75, 36, .025, .5), (150, 26, .03, .45), (205, 26, .03, .4), (110, 34, .02, .45)]:
                a0 = (90 - brg) * D; dt = (th - a0 + np.pi) % (2 * np.pi) - np.pi
                ray = np.maximum(ray, s * np.exp(-(dt * np.sin(np.minimum(d, 90) * D) / wd) ** 2) * np.exp(-(d / L) ** 2) * sm(2, 5, d))
        g = g + k * .82 * ray * np.clip(.62 + 2.2 * fbm(P * 13 + 300, 4), .1, 1.4)
        if lat == -43.3: g = g * (1 - .5 * np.exp(-(((d - 2.4) / .9) ** 2)))   # its dark collar
    alb = alb + g * (1.05 - .35 * (alb < .75))
# ---- relief: craters by the hundred, the great ones in their own places
hgt = np.zeros((N, N), np.float32)
NAMED = [(-14.4,-58.4,3.7),(-2,-9.2,2.6),(-2.8,-13.4,1.8),(-2,-18,1.6),(4,-11.2,2.1),(5.5,-5.5,2.4),(26.4,-11.4,1.7),(24,-13.2,1.6),(23.4,-18,1.6),(14,-42,1.9),(6,-41.1,2.1),(-6,-50,2.6),(11,-34,1.5),(17.4,50.2,1.45),(16.3,44.3,1.1),(29.9,31.8,1.6),(-20.1,9.6,1.55),(-11.4,-43.3,1.4),(-9.3,51.6,1.7),(-4,29.7,1.3),(-11.3,14.5,1),(-40,-17.5,1.8),(-22,-30,1),(1,-21,1.9),(1.9,-28,2),(-7,-33,2),(19,-25,1.6),(18,-21,1.5),(22,-37,2),(10,-20,1.8),(9,-49,1.5),(20,-49,1.5),(-55,-44.4,3.4),(-27,-51,2),(-22,-50,2),(-5,-66,1.8),(12,-26,2),(14,5,1),(22,-29,1.7),(6,-59,2),(18,-57,1.8),(25,-45,2),(28,-52,1.8),(8,60,1.6),(24,66,2),(5,70,2),(-40,-65,2.5)]
cr = list(NAMED); g2 = np.random.default_rng(4)
for i in range(1500):
    p = g2.normal(size=3); p /= np.linalg.norm(p)
    if p[2] < -.05: continue
    cr.append((np.degrees(np.arctan2(p[0], p[2])), np.degrees(np.arcsin(p[1])), .40 * (1 - g2.random()) ** -.55))
sx = (np.arange(N) + .5) / N
for i, (lon, lat, rad) in enumerate(cr):
    rad = min(rad, 3.7 if i < len(NAMED) else 1.9); c = at(lon, lat); px, py = c[0] * ny + c[1] * nx, -c[0] * nx + c[1] * ny
    e = 2.3 * np.sin(rad * D); x0, x1 = [int(np.clip((px + s * e) * R * N + N / 2, 0, N)) for s in (-1, 1)]; y0, y1 = [int(np.clip(N / 2 - (py + s * e) * R * N, 0, N)) for s in (1, -1)]
    if x1 <= x0 or y1 <= y0: continue
    q = P[y0:y1, x0:x1]; d = np.degrees(np.arccos(np.clip(q @ c, -1, 1))) / rad; s = sea[y0:y1, x0:x1]
    own = i < len(NAMED); keep = 1 if own else 1 - .9 * float(sea[min(N - 1, (y0 + y1) // 2), min(N - 1, (x0 + x1) // 2)])
    bowl = np.where(d < 1, -.75 * (1 - sm(.45, 1, d)) + .45 * sm(.55, 1, d), .45 * np.exp(-((d - 1) / .38) ** 2 * 1.2))
    hgt[y0:y1, x0:x1] += keep * bowl * rad ** .75 * D * (.115 if own else .10) * (.6 + .8 * float(LAT[i % 64, 3, 7]))
hgt += (fbm(P * 11 + 400, 5) * .017 + fbm(P * 4 + 460, 4) * .018) * (1 - .82 * np.clip(sea, 0, 1)) * np.where(inside, 1, 0)
dy, dx = np.gradient(hgt * R * N)
nrm = np.stack([x - dx * 1.0, y + dy * 1.0, z], -1); nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
sun = np.array([np.sin(ELONG*D) * np.cos(LIMB*D), np.sin(ELONG*D) * np.sin(LIMB*D), -np.cos(ELONG*D)], np.float32)
mu0s = x * sun[0] + y * sun[1] + z * sun[2]
mu0 = np.clip(nrm @ sun, 0, 1) * sm(-.02, .10, mu0s); mu = np.maximum(z, .02)
if "--full" in sys.argv: mu0 = mu0s = mu
# The lunar-Lambert law: the moon's dust sends its light back, so its lit limb never darkens.
Lp = .52
light = alb * (Lp * 2 * mu0 / np.maximum(mu0 + mu, 1e-3) + (1 - Lp) * mu0)
light = np.where(inside, light, 0)
# The air and the lens: a small blur, wider than a pixel of the disc as shown.
def blur(a, s):
    k = int(3 * s) + 1; w = np.exp(-(np.arange(-k, k + 1) / s) ** 2 / 2); w /= w.sum()
    for ax in (0, 1): a = np.apply_along_axis(lambda v: np.convolve(v, w, "same"), ax, a)
    return a
light = blur(light, arg("--blur", .0042) * N)
light = light.reshape(SIZE, SS, SIZE, SS).mean((1, 3))
np.save(OUT.replace(".png", ".npy"), light.astype(np.float32))
k = arg("--expo", .72)
v = np.clip(light * k, 0, 2); v = v / (1 + (v / 1.25) ** 3) ** (1 / 3)      # a soft shoulder, never white
disp = np.clip(v, 0, 1) ** (1 / 2.2)
im = Image.fromarray((disp * 255 + .5).astype(np.uint8)); im.save(OUT); print(OUT, im.size, "max", disp.max(), "p90", np.percentile(disp[disp > .3], [10, 50, 90]))
