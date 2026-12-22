"""Reproduce the approved local tree-fork volume and seat the loose twigs.

Requires the existing NumPy Python runtime, with no Blender or network access.
Read the two ORIGINAL, SHA-pinned GLBs from --source-dir; both results are
validated in memory before --output-dir is written. UVs, indices, embedded maps,
JSON, byte lengths, AABBs and contact geometry stay exact. This is a small local
repair, not a topology rebuild. The two tiers retain their existing triangles.

The supplied crown also holds pieces that touch nothing. One list, made on the high
tier, serves both: a twig is seated on the nearest attached wood by its nearer end,
the bend easing out along it so its tip stays where it was; a crumb, or a piece
farther off than it is long, is folded to one point of its own in place.
"""

import argparse
import hashlib
import json
from pathlib import Path
import struct

import numpy as np


ORIGINAL = {
    "tree-high": "a176298b3bb939045da0fb669ec2bed7446d059e64301af6366684f857d5c0e5",
    "tree-balanced": "688519100d5a45833aea72ed3edb3e0300ce8894b3109ad3eed392659744e7a5",
}
APPROVED = {
    "tree-high": "2b6c75a9b931d3d7d8ed29999029ed38745a458c3931f102d4f203bc9cf4bf79",
    "tree-balanced": "4a3871d951a119193a07b88ceebf4ff5931351919b488dd31fe3a367b652798a",
}
COMPONENTS = {5120: "i1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
TREE_CENTRE = np.array([-.13884071, .55025373, .21587493])
TREE_AXES = np.array([[-.33909859, -.92057248, -.19380002],
                      [.71307868, -.38589061, .58532661],
                      [-.61362118, .06028876, .78729557]])
TREE_RADII = np.array([.012, .025, .038])
TREE_GAIN = .6
# The loose pieces, in model heights: a piece shorter than CRUMB, or farther from the
# attached wood than REACH of its own length, folds away; the rest seat EMBED deep.
CRUMB, REACH, EMBED = .018, .75, .0016
TREE_VIEWS = (np.array([-.28284271, .2, 1.55563492]), np.array([-.906, -.45, -.423]))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def read_glb(data):
    length = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + length])
    start = 28 + length
    primitive = doc["meshes"][0]["primitives"][0]

    def accessor(i):
        a = doc["accessors"][i]
        view = doc["bufferViews"][a["bufferView"]]
        dtype, width = np.dtype(COMPONENTS[a["componentType"]]), WIDTHS[a["type"]]
        array = np.ndarray((a["count"], width), dtype=dtype, buffer=data,
                           offset=start + view.get("byteOffset", 0) + a.get("byteOffset", 0),
                           strides=(view.get("byteStride", dtype.itemsize * width), dtype.itemsize)).copy()
        if a.get("normalized"):
            array = array.astype(float) / np.iinfo(dtype).max
            if dtype.kind == "i":
                array = np.maximum(array, -1)
        return array

    attributes = primitive["attributes"]
    return {"data": data, "json": doc, "start": start, "primitive": primitive,
            "p": accessor(attributes["POSITION"]), "n": accessor(attributes["NORMAL"]),
            "t": accessor(attributes["TANGENT"]) if "TANGENT" in attributes else None,
            "uv": accessor(attributes["TEXCOORD_0"]),
            "faces": accessor(primitive["indices"]).reshape(-1, 3)}


def boundary_pins(mesh, views):
    p, faces = mesh["p"], mesh["faces"]
    keys, reverse = np.unique(np.rint(p * 32767).astype(np.int16), axis=0, return_inverse=True)
    normals = unit(np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]]))
    edges = {}
    for i, triangle in enumerate(reverse[faces]):
        for a, b in ((triangle[0], triangle[1]), (triangle[1], triangle[2]), (triangle[2], triangle[0])):
            edges.setdefault(tuple(sorted((a, b))), []).append(i)
    pins = np.zeros(len(keys), bool)
    for edge, fs in edges.items():
        if len(fs) != 2 or any(np.prod(normals[fs] @ view) <= 0 for view in views):
            pins[list(edge)] = True
    return pins[reverse]


def positions(mesh):
    p = mesh["p"]
    pins = boundary_pins(mesh, TREE_VIEWS)
    q = (p - TREE_CENTRE) @ TREE_AXES.T
    r2 = (q[:, 1] / TREE_RADII[1]) ** 2 + (q[:, 2] / TREE_RADII[2]) ** 2
    inside = (r2 < 1) & (np.abs(q[:, 0]) < TREE_RADII[0])
    weight = np.maximum(1 - r2, 0) ** 2 * np.maximum(1 - (q[:, 0] / TREE_RADII[0]) ** 2, 0) ** 2
    weight[~inside | pins] = 0
    offset = np.clip(TREE_GAIN * q[:, 0] * weight, -.0025, .0025)
    result = p + offset[:, None] * TREE_AXES[0]
    protected = p[:, 1] < .5
    result = np.rint(result * 32767) / 32767
    moved = np.any(result != p, axis=1)
    assert not moved[protected | pins | ~inside].any(), "protected vertex moved"
    assert np.array_equal(p.min(0), result.min(0)) and np.array_equal(p.max(0), result.max(0)), "AABB changed"
    return result


def surface_frames(mesh, result):
    old, faces = mesh["p"], mesh["faces"]
    moved = np.any(result != old, axis=1)
    touched = np.any(moved[faces], axis=1)
    affected = np.zeros(len(old), bool)
    affected[faces[touched].ravel()] = True
    e0 = np.stack((old[faces[:, 1]] - old[faces[:, 0]], old[faces[:, 2]] - old[faces[:, 0]]), -1)
    e1 = np.stack((result[faces[:, 1]] - result[faces[:, 0]], result[faces[:, 2]] - result[faces[:, 0]]), -1)
    cross0, cross1 = np.cross(e0[:, :, 0], e0[:, :, 1]), np.cross(e1[:, :, 0], e1[:, :, 1])
    area0, area1 = np.linalg.norm(cross0, axis=1), np.linalg.norm(cross1, axis=1)
    valid = area0 > 1e-12
    assert not touched[~valid].any(), "pre-existing degenerate face touched"
    cosine = np.sum(unit(cross0[valid]) * unit(cross1[valid]), axis=1)
    ratio = area1[valid] / area0[valid]
    assert cosine.min() > np.cos(np.deg2rad(45)), "face turned more than 45 degrees"
    assert ratio.min() > .5, "face inverted or lost more than half its area"
    jacobian = np.tile(np.eye(3), (len(faces), 1, 1))
    b0 = np.concatenate((e0[valid], unit(cross0[valid])[:, :, None]), axis=2)
    b1 = np.concatenate((e1[valid], unit(cross1[valid])[:, :, None]), axis=2)
    jacobian[valid] = b1 @ np.linalg.inv(b0)
    residual = np.max(np.abs(jacobian[valid] @ e0[valid] - e1[valid]))
    sums, weights = np.zeros((len(old), 3, 3)), np.zeros(len(old))
    for k in range(3):
        np.add.at(sums, faces[:, k], jacobian * area0[:, None, None])
        np.add.at(weights, faces[:, k], area0)
    jv = sums[affected] / np.maximum(weights[affected, None, None], 1e-15)
    determinants = np.linalg.det(jv)
    assert determinants.min() > .25, "singular or mirrored normal frame"
    normal = mesh["n"].copy()
    n = unit(np.einsum("nij,nj->ni", np.linalg.inv(jv).transpose(0, 2, 1), normal[affected]))
    normal[affected] = np.rint(n * 127) / 127
    tangent, orthogonality = None, 0
    if mesh["t"] is not None:
        tangent = mesh["t"].copy()
        t = np.einsum("nij,nj->ni", jv, tangent[affected, :3])
        t = unit(t - n * np.sum(t * n, axis=1)[:, None])
        tangent[affected, :3] = np.rint(t * 127) / 127
        assert np.array_equal(tangent[:, 3], mesh["t"][:, 3]), "tangent handedness changed"
        orthogonality = float(np.abs(np.sum(unit(normal[affected]) * unit(tangent[affected, :3]), axis=1)).max())
        assert orthogonality < .012
    assert np.isfinite(normal).all() and (tangent is None or np.isfinite(tangent).all())
    proof = {"movedVertices": int(moved.sum()), "frameVertices": int(affected.sum()),
             "maxDisplacement": float(np.linalg.norm(result - old, axis=1).max()),
             "maxFaceRotationDegrees": float(np.degrees(np.arccos(np.clip(cosine, -1, 1))).max()),
             "minPositiveAreaRatio": float(ratio.min()), "minFrameDeterminant": float(determinants.min()),
             "maxSurfaceDerivativeResidual": float(residual), "maxQuantizedNormalTangentDot": orthogonality,
             "AABB": [old.min(0).tolist(), old.max(0).tolist()], "triangles": len(faces)}
    return normal, tangent, moved, affected, proof


def closest(points, a, b, c):
    """The nearest point of the triangles a, b, c to each point, and its distance."""
    ab, ac, bc = b - a, c - a, c - b
    found, distance = np.empty_like(points), np.empty(len(points))
    dot = lambda u, v: np.sum(u * v, axis=1)
    for i, p in enumerate(points):
        d1, d2 = dot(ab, p - a), dot(ac, p - a)
        d3, d4 = dot(ab, p - b), dot(ac, p - b)
        d5, d6 = dot(ab, p - c), dot(ac, p - c)
        va, vb, vc = d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2
        with np.errstate(all="ignore"):
            q = a + ab * (vb / (va + vb + vc))[:, None] + ac * (vc / (va + vb + vc))[:, None]
            along = lambda start, edge, t: start + edge * np.nan_to_num(t)[:, None]
            for where, value in (
                    ((va <= 0) & (d4 >= d3) & (d5 >= d6), along(b, bc, (d4 - d3) / (d4 - d3 + d5 - d6))),
                    ((vb <= 0) & (d2 >= 0) & (d6 <= 0), along(a, ac, d2 / (d2 - d6))),
                    ((vc <= 0) & (d1 >= 0) & (d3 <= 0), along(a, ab, d1 / (d1 - d3))),
                    ((d6 >= 0) & (d5 <= d6), c), ((d3 >= 0) & (d4 <= d3), b), ((d1 <= 0) & (d2 <= 0), a)):
                q[where] = value[where]
        squared = np.nan_to_num(np.sum((q - p) ** 2, axis=1), nan=np.inf)
        k = squared.argmin()
        found[i], distance[i] = q[k], np.sqrt(squared[k])
    return found, distance


def pieces(mesh):
    """The connected pieces as (vertices, faces), the tree itself first."""
    keys, reverse = np.unique(np.rint(mesh["p"] * 32767).astype(int), axis=0, return_inverse=True)
    faces, parent = reverse.ravel()[mesh["faces"]], np.arange(len(keys))

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, c in faces:
        parent[root(a)] = root(b)
        parent[root(b)] = root(c)
    label = np.array([root(a) for a in faces[:, 0]])
    ids, counts = np.unique(label, return_counts=True)
    split = [np.where(label == i)[0] for i in ids[np.argsort(-counts, kind="stable")]]
    return [(np.unique(mesh["faces"][f]), f) for f in split]


def twig_plan(mesh):
    """The one list: each loose piece's middle and whether it seats, nearest first."""
    p, faces = mesh["p"], mesh["faces"]
    tree, *loose = pieces(mesh)
    size = lambda v: np.linalg.norm(np.ptp(p[v], axis=0))
    corners = lambda f: (p[faces[f, 0]], p[faces[f, 1]], p[faces[f, 2]])
    gap = [closest(p[v], *corners(tree[1]))[1].min() for v, _ in loose]
    plan = []
    while loose:
        k = int(np.argmin(gap))
        (v, f), g = loose.pop(k), gap.pop(k)
        seat = size(v) >= CRUMB and g <= REACH * size(v)
        plan.append((p[v].mean(0), bool(seat)))
        if seat:
            gap = [min(old, closest(p[w], *corners(f))[1].min()) for old, (w, _) in zip(gap, loose)]
    return plan


def seat_twigs(mesh, plan):
    p, faces = mesh["p"].copy(), mesh["faces"]
    tree, *loose = pieces(mesh)
    middles = np.array([p[v].mean(0) for v, _ in loose])
    assert len(plan) == len(loose), "the tiers' loose pieces differ"
    attached, folded, seated = list(tree[1]), [], []
    for middle, seat in plan:
        v, f = loose[int(np.argmin(np.linalg.norm(middles - middle, axis=1)))]
        q = p[v]
        if not seat:
            folded.append(v)
            p[v] = q[np.argmin(np.linalg.norm(q - q.mean(0), axis=1))]
            continue
        # The nearer of the twig's two ends, along its own length.
        centred = q - q.mean(0)
        along = centred @ np.linalg.svd(centred, full_matrices=False)[2][0]
        length = np.ptp(along)
        target, distance = closest(q, *(p[faces[attached, k]] for k in range(3)))
        ends = [np.where(along <= along.min() + .15 * length)[0], np.where(along >= along.max() - .15 * length)[0]]
        end = min(ends, key=lambda e: distance[e].min())
        base = end[distance[end].argmin()]
        offset = target[base] - q[base]
        offset *= 1 + EMBED / max(np.linalg.norm(offset), 1e-9)
        t = np.clip(np.abs(along - along[base]) / (.8 * length), 0, 1)
        p[v] = q + offset * (1 - t * t * (3 - 2 * t))[:, None]
        attached += list(f)
        seated.append((v, float(distance[base])))
    assert len(folded) + len(seated) == len(loose)
    p = np.rint(np.clip(p, mesh["p"].min(0), mesh["p"].max(0)) * 32767) / 32767
    assert np.array_equal(p.min(0), mesh["p"].min(0)) and np.array_equal(p.max(0), mesh["p"].max(0)), "AABB changed"
    moved = np.any(p != mesh["p"], axis=1)
    kept = np.setdiff1d(np.arange(len(p)), np.concatenate([v for v, _ in loose]))
    assert not moved[kept].any(), "the tree itself moved"
    # Each seated piece's frames follow its faces' turn; a folded one draws nothing.
    normals, tangents, affected = mesh["n"].copy(), None if mesh["t"] is None else mesh["t"].copy(), moved.copy()
    turned = np.zeros((len(p), 3, 3))
    seatedFaces = np.isin(faces[:, 0], np.concatenate([v for v, _ in seated]))
    for tri in faces[seatedFaces]:
        a0, a1 = mesh["p"][tri], p[tri]
        n0, n1 = np.cross(a0[1] - a0[0], a0[2] - a0[0]), np.cross(a1[1] - a1[0], a1[2] - a1[0])
        area = np.linalg.norm(n0)
        if area < 1e-12 or np.linalg.norm(n1) < 1e-12:
            continue
        frame = lambda x, n: np.column_stack((x[1] - x[0], x[2] - x[0], unit(n)))
        turned[tri] += area * frame(a1, n1) @ np.linalg.inv(frame(a0, n0))
    for i in np.where(moved & np.any(turned, axis=(1, 2)))[0]:
        j = turned[i] / np.cbrt(np.linalg.det(turned[i])) if np.linalg.det(turned[i]) > 0 else np.eye(3)
        n = unit(np.linalg.inv(j).T @ normals[i])
        normals[i] = np.rint(n * 127) / 127
        if tangents is not None:
            t = j @ tangents[i, :3]
            tangents[i, :3] = np.rint(unit(t - n * (t @ n)) * 127) / 127
    proof = {"seated": len(seated), "folded": len(folded), "twigVertices": int(moved.sum()),
             "longestSeat": max(g for _, g in seated)}
    return p, normals, tangents, moved, affected, proof


def write_bytes(mesh, points, normals, tangents, moved, affected):
    data, allowed = bytearray(mesh["data"]), set()
    arrays = [("POSITION", np.rint(points * 32767).astype("<i2"), moved),
              ("NORMAL", np.rint(normals * 127).astype("i1"), affected)]
    if tangents is not None:
        arrays.append(("TANGENT", np.rint(tangents * 127).astype("i1"), affected))
    for key, array, selected in arrays:
        accessor = mesh["json"]["accessors"][mesh["primitive"]["attributes"][key]]
        view = mesh["json"]["bufferViews"][accessor["bufferView"]]
        offset = mesh["start"] + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        width = array.shape[1] * array.dtype.itemsize
        stride = view.get("byteStride", width)
        for i in np.where(selected)[0]:
            start = offset + i * stride
            data[start:start + width] = array[i].tobytes()
            allowed.update(range(start, start + width))
    difference = {i for i, (a, b) in enumerate(zip(data, mesh["data"])) if a != b}
    assert difference <= allowed and len(data) == len(mesh["data"]), "non-frame model bytes changed"
    reread = read_glb(data)
    assert np.array_equal(reread["p"], points)
    assert np.array_equal(reread["uv"], mesh["uv"]) and np.array_equal(reread["faces"], mesh["faces"])
    return bytes(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    results, report = {}, {"numpy": np.__version__, "models": {}}
    # Read and validate every original before touching output, including when
    # input/output directories happen to be the same.
    originals = {name: (args.source_dir / f"{name}.glb").read_bytes() for name in ORIGINAL}
    for name, data in originals.items():
        if sha(data) != ORIGINAL[name]:
            raise ValueError(f"{name}: expected original SHA256 {ORIGINAL[name]}")
    plan = None
    for name, data in originals.items():
        mesh = read_glb(data)
        points = positions(mesh)
        normals, tangents, moved, affected, proof = surface_frames(mesh, points)
        mesh = read_glb(write_bytes(mesh, points, normals, tangents, moved, affected))
        plan = plan or twig_plan(mesh)
        points, normals, tangents, moved, affected, twigs = seat_twigs(mesh, plan)
        proof.update(twigs)
        result = write_bytes(mesh, points, normals, tangents, moved, affected)
        if sha(result) != APPROVED[name]:
            raise ValueError(f"{name}: differs from visually approved result")
        results[name] = result
        report["models"][name] = {**proof, "sourceSHA256": ORIGINAL[name], "sha256": APPROVED[name], "bytes": len(result)}
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for name, result in results.items():
        (args.output_dir / f"{name}.glb").write_bytes(result)
        print(name, json.dumps(report["models"][name]), flush=True)
    if args.report:
        args.report.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
