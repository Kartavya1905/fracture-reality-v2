"""FRACTURE island generator (Blender 4.5, background mode).

blender -b --factory-startup -P scripts/blender/build_islands.py -- [--only forest,village] [--no-render] [--hero]

Conventions (shared with Three.js, see docs/ASSET_MANIFEST.md):
  * Blender Z-up, 1 unit = 1 m. Island footprint 10 x 10, foundation 2 thick, flat underside.
  * Origin = bottom centre (0,0,0). Top surface at z = 2.
  * North = +Y (glTF -Z), East = +X. Ports sit mid-side at z = 1.2, named port_<side>_<in|out>_<res>.
  * Animated nodes keep their own object: water_* surfaces, spin_<axis>_* rotors, grow_* vegetation
    (scaled along height from their origin), glow_* emissive groups, lava_* lava, float_* bobbing,
    ice_* meltable ice. Everything else is joined into one 'static' mesh per island.
"""
import bpy, bmesh, math, os, random, sys, json
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_MODELS = os.path.join(ROOT, 'public', 'models')
OUT_PREVIEW = os.path.join(ROOT, 'assets', 'previews')
REPORT = os.path.join(ROOT, 'assets', 'source', 'island_report.json')

TOP = 2.0
HALF = 5.0
PORT_Z = 1.2

RES_COLOR = {
    'water': (0.22, 0.78, 0.91), 'heat': (1.0, 0.45, 0.12), 'electricity': (1.0, 0.82, 0.25),
    'food': (0.55, 0.83, 0.31), 'timber': (0.69, 0.48, 0.27), 'minerals': (0.91, 0.75, 0.48),
    'relay': (0.71, 0.48, 1.0), 'crystal': (0.71, 0.48, 1.0),
}

# Mirrors src/shared/engine/islands.ts (validated by scripts/validation/validate-models.ts).
PORTS = {
    'waterfall': [('S', 'out', 'water'), ('D', 'out', 'water')],
    'volcano': [('E', 'out', 'heat'), ('W', 'out', 'heat')],
    'frozen': [('W', 'in', 'heat'), ('E', 'out', 'water')],
    'watermill': [('N', 'in', 'water'), ('S', 'out', 'water'), ('E', 'out', 'electricity')],
    'forest': [('W', 'in', 'water'), ('E', 'out', 'water'), ('S', 'out', 'timber')],
    'farmland': [('N', 'in', 'water'), ('S', 'out', 'water'), ('E', 'out', 'food')],
    'desert': [('W', 'in', 'water'), ('E', 'out', 'minerals')],
    'village': [('W', 'in', 'water'), ('N', 'in', 'electricity'), ('E', 'in', 'food'), ('S', 'in', 'timber')],
    'crystal': [('S', 'in', 'electricity'), ('W', 'in', 'relay'), ('N', 'out', 'crystal')],
}
SIDE_VEC = {'N': (0, 1), 'E': (1, 0), 'S': (0, -1), 'W': (-1, 0)}

# ---------------------------------------------------------------- materials
_mats = {}


def hexc(h):
    h = h.lstrip('#')
    c = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return tuple(x ** 2.2 for x in c)  # sRGB -> linear


def mat(name, color, rough=0.85, metal=0.0, emit=None, emit_strength=0.0, alpha=1.0):
    key = name
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    col = hexc(color) if isinstance(color, str) else color
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        ec = hexc(emit) if isinstance(emit, str) else emit
        b.inputs['Emission Color'].default_value = (*ec, 1)
        b.inputs['Emission Strength'].default_value = emit_strength
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND' if hasattr(m, 'blend_method') else None
    _mats[key] = m
    return m


def M():
    return {
        'grass': mat('grass', '#5f9a3a'), 'grass_dark': mat('grass_dark', '#3f7a2c'), 'moss': mat('moss', '#6d8f34'),
        'soil': mat('soil', '#6b4428'), 'soil_light': mat('soil_light', '#8a5a34'), 'clay': mat('clay', '#b5874e'),
        'stone': mat('stone', '#8c8f94', 0.9), 'stone_dark': mat('stone_dark', '#5d6168', 0.9),
        'slate': mat('slate', '#6f7884', 0.85), 'path': mat('path', '#c9a56d'),
        'water': mat('water', '#35b9dd', 0.08, 0, '#2aa8d8', 0.35),
        'water_deep': mat('water_deep', '#1f86b8', 0.1),
        'foam': mat('foam', '#e8f8ff', 0.4, 0, '#ffffff', 0.3),
        'bark': mat('bark', '#5a3a22'), 'leaf': mat('leaf', '#3d9a3a'), 'leaf_olive': mat('leaf_olive', '#7a9a32'),
        'leaf_dark': mat('leaf_dark', '#24653a'), 'pine': mat('pine', '#1f5a3a'),
        'sandstone': mat('sandstone', '#d9b27a'), 'sandstone_dark': mat('sandstone_dark', '#b88d55'),
        'terracotta': mat('terracotta', '#c2552d'), 'cobble': mat('cobble', '#b9a98c'), 'cobble_dark': mat('cobble_dark', '#9c8b70'),
        'window': mat('window', '#ffcf6b', 0.5, 0, '#ffb347', 0.0),
        'wood': mat('wood', '#8a5a32'), 'wood_dark': mat('wood_dark', '#5c3a1e'), 'plank': mat('plank', '#a87444'),
        'bronze': mat('bronze', '#b0853d', 0.35, 0.9), 'copper': mat('copper', '#d0835b', 0.3, 0.95),
        'iron': mat('iron', '#4a4d52', 0.5, 0.8),
        'sand': mat('sand', '#e4b866'), 'sand_dark': mat('sand_dark', '#c99a4c'), 'sand_deep': mat('sand_deep', '#a77a3c'),
        'snow': mat('snow', '#eef5fb', 0.6), 'ice': mat('ice', '#a9dcf2', 0.15, 0, '#bfeaff', 0.15),
        'ice_deep': mat('ice_deep', '#6fb9e0', 0.2), 'glacier': mat('glacier', '#cdeefc', 0.2, 0, '#d8f4ff', 0.2),
        'basalt': mat('basalt', '#2d2a2b', 0.95), 'basalt_light': mat('basalt_light', '#45403f', 0.9),
        'lava': mat('lava', '#ff5a14', 0.6, 0, '#ff4a00', 6.0), 'ember': mat('ember', '#ffb02e', 0.5, 0, '#ff9a1a', 4.0),
        'amethyst': mat('amethyst', '#9b59e0', 0.15, 0, '#b47cff', 1.5), 'amethyst_pale': mat('amethyst_pale', '#d7b8ff', 0.15, 0, '#c99aff', 0.8),
        'violet_soil': mat('violet_soil', '#3b2c52'), 'violet_stone': mat('violet_stone', '#5a4d6e', 0.85),
        'energy': mat('energy', '#c58bff', 0.3, 0, '#b46cff', 3.0),
        'crop': mat('crop', '#8ccf43'), 'crop_gold': mat('crop_gold', '#d9b93f'), 'hay': mat('hay', '#d8b44e'),
        'cloth': mat('cloth', '#d9cdb2'), 'mineral': mat('mineral', '#3fd0c0', 0.2, 0.2, '#2fb8a8', 0.6),
        'mineral_gold': mat('mineral_gold', '#f0c048', 0.25, 0.6),
        'socket': mat('socket', '#17181b', 0.6, 0.3),
    }


# ---------------------------------------------------------------- primitives
def link(obj, coll):
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def mesh_obj(name, bm, material, coll):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    ob.data.materials.append(material)
    coll.objects.link(ob)
    return ob


def box(coll, name, size, loc, material, bevel=0.0, rot=(0, 0, 0), segs=1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segs, profile=0.5, affect='EDGES')
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = rot
    return ob


def cyl(coll, name, r, depth, loc, material, verts=16, r2=None, rot=(0, 0, 0), cap=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=verts, radius1=r, radius2=r if r2 is None else r2, depth=depth)
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = rot
    return ob


def ico(coll, name, r, loc, material, sub=1, scale=(1, 1, 1), jitter=0.0, rng=None):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    if jitter and rng:
        for v in bm.verts:
            v.co *= 1 + (rng.random() - 0.5) * jitter
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    ob = mesh_obj(name, bm, material, coll)
    for f in ob.data.polygons:
        f.use_smooth = True
    ob.location = loc
    return ob


def torus(coll, name, R, r, loc, material, rot=(0, 0, 0), maj=24, mn=6):
    bm = bmesh.new()
    verts = []
    for i in range(maj):
        a = 2 * math.pi * i / maj
        ring = []
        for j in range(mn):
            b = 2 * math.pi * j / mn
            x = (R + r * math.cos(b)) * math.cos(a)
            y = (R + r * math.cos(b)) * math.sin(a)
            z = r * math.sin(b)
            ring.append(bm.verts.new((x, y, z)))
        verts.append(ring)
    for i in range(maj):
        for j in range(mn):
            a, b = verts[i][j], verts[(i + 1) % maj][j]
            c, d = verts[(i + 1) % maj][(j + 1) % mn], verts[i][(j + 1) % mn]
            bm.faces.new((a, b, c, d))
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = rot
    return ob


def prism_roof(coll, name, w, d, h, loc, material, overhang=0.15, rot_z=0.0):
    """Gable roof: ridge along local X."""
    bm = bmesh.new()
    w2, d2 = w / 2 + overhang, d / 2 + overhang
    t = 0.12
    pts = [(-w2, -d2, 0), (w2, -d2, 0), (w2, 0, h), (-w2, 0, h), (-w2, d2, 0), (w2, d2, 0)]
    v = [bm.verts.new(p) for p in pts]
    vb = [bm.verts.new((p[0], p[1], p[2] - t)) for p in pts]
    bm.faces.new((v[0], v[1], v[2], v[3]))
    bm.faces.new((v[3], v[2], v[5], v[4]))
    bm.faces.new((vb[3], vb[2], vb[1], vb[0]))
    bm.faces.new((vb[4], vb[5], vb[2], vb[3]))
    bm.faces.new((v[0], v[3], vb[3], vb[0]))
    bm.faces.new((v[3], v[4], vb[4], vb[3]))
    bm.faces.new((v[1], vb[1], vb[2], v[2]))
    bm.faces.new((v[2], vb[2], vb[5], v[5]))
    bm.faces.new((v[0], vb[0], vb[1], v[1]))
    bm.faces.new((v[4], v[5], vb[5], vb[4]))
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = (0, 0, rot_z)
    return ob


def gable_wall(coll, name, w, d, h, loc, material, rot_z=0.0):
    """Triangular gable ends under a prism roof."""
    bm = bmesh.new()
    for sx in (-1, 1):
        x = sx * w / 2
        a = bm.verts.new((x, -d / 2, 0))
        b = bm.verts.new((x, d / 2, 0))
        c = bm.verts.new((x, 0, h))
        bm.faces.new((a, b, c) if sx > 0 else (c, b, a))
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = (0, 0, rot_z)
    return ob


def path_strip(coll, name, pts, width, z, material, thick=0.06):
    parts = []
    for i in range(len(pts) - 1):
        a, b = Vector((*pts[i], 0)), Vector((*pts[i + 1], 0))
        mid = (a + b) / 2
        L = (b - a).length + width * 0.9
        ang = math.atan2(b.y - a.y, b.x - a.x)
        parts.append(box(coll, f'{name}{i}', (L, width, thick), (mid.x, mid.y, z), material, bevel=min(0.05, thick / 3), rot=(0, 0, ang)))
    return parts


# ---------------------------------------------------------------- reusable island parts
def foundation(coll, m, top, layers, rng, wavy=True, top_thick=0.45):
    """Layered geological block: list of (material, thickness) bottom-up, then the top surface."""
    z = 0.0
    inset = 0.0
    total = sum(t for _, t in layers)
    scale = (TOP - top_thick) / total
    for i, (mm, t) in enumerate(layers):
        t *= scale
        box(coll, f'layer{i}', (10 - inset, 10 - inset, t), (0, 0, z + t / 2), mm, bevel=0.12, segs=2)
        if wavy:
            # Irregular stratum seams: shallow bulges that break the straight layer lines.
            for side in range(4):
                for k in range(3):
                    off = -3.4 + k * 3.4 + rng.uniform(-0.6, 0.6)
                    L = rng.uniform(1.6, 2.8)
                    h = t * rng.uniform(0.35, 0.7)
                    zz = z + t * rng.uniform(0.25, 0.75)
                    sx, sy = [(0, 1), (1, 0), (0, -1), (-1, 0)][side]
                    edge = 5 - inset / 2
                    pos = (sx * edge + (off if sx == 0 else 0), sy * edge + (off if sy == 0 else 0), zz)
                    size = (0.16, L, h) if sx else (L, 0.16, h)
                    box(coll, f'seam{i}{side}{k}', size, pos, mm, bevel=0.06)
        z += t
        inset += 0.08
    box(coll, 'top', (10, 10, top_thick), (0, 0, TOP - top_thick / 2), top, bevel=0.18, segs=3)


def port_terminals(coll, m, kind):
    for side, d, res in PORTS[kind]:
        col = RES_COLOR[res]
        ring = mat(f'ring_{res}', col, 0.3, 0.2, col, 1.2)
        if side == 'D':
            cyl(coll, f'port_D_{d}_{res}', 0.55, 0.3, (0, 0, -0.05), m['bronze'], 16)
            cyl(coll, f'portring_D', 0.38, 0.32, (0, 0, -0.06), ring, 16)
            continue
        sx, sy = SIDE_VEC[side]
        rot = (math.pi / 2, 0, 0) if sx == 0 else (0, math.pi / 2, 0)
        base = Vector((sx * 5.0, sy * 5.0, PORT_Z))
        plate_size = (1.5, 0.12, 1.1) if sx == 0 else (0.12, 1.5, 1.1)
        p = box(coll, f'port_{side}_{d}_{res}', plate_size, base + Vector((sx * 0.05, sy * 0.05, 0)), m['bronze'], bevel=0.04)
        # Socket ring coloured by resource; outputs get a protruding nozzle, inputs a recessed mouth.
        cyl(coll, f'portring_{side}', 0.36, 0.08, base + Vector((sx * 0.13, sy * 0.13, 0)), ring, 16, rot=rot)
        if d == 'out':
            cyl(coll, f'portnozzle_{side}', 0.24, 0.36, base + Vector((sx * 0.28, sy * 0.28, 0)), m['bronze'], 12, rot=rot)
        cyl(coll, f'portmouth_{side}', 0.17, 0.4, base + Vector((sx * 0.3, sy * 0.3, 0)), m['socket'], 12, rot=rot)
        p['port'] = f'{side}:{d}:{res}'


def rock(coll, name, loc, r, m, rng, material=None, flat=0.7):
    return ico(coll, name, r, loc, material or m['stone'], sub=1, scale=(1, rng.uniform(0.8, 1.2), flat), jitter=0.45, rng=rng)


def deciduous(coll, name, loc, s, m, rng, leaf=None):
    x, y, z = loc
    parts = [cyl(coll, f'{name}t', 0.12 * s, 1.0 * s, (x, y, z + 0.5 * s), m['bark'], 7, r2=0.08 * s)]
    lm = leaf or rng.choice([m['leaf'], m['leaf_olive'], m['leaf_dark']])
    for k in range(3):
        ox, oy = rng.uniform(-0.25, 0.25) * s, rng.uniform(-0.25, 0.25) * s
        parts.append(ico(coll, f'{name}c{k}', rng.uniform(0.45, 0.6) * s, (x + ox, y + oy, z + (1.15 + k * 0.28) * s), lm, sub=1, jitter=0.25, rng=rng))
    return parts


def conifer(coll, name, loc, s, m, rng):
    x, y, z = loc
    parts = [cyl(coll, f'{name}t', 0.1 * s, 0.6 * s, (x, y, z + 0.3 * s), m['bark'], 6)]
    for k in range(3):
        r = (0.62 - k * 0.15) * s
        parts.append(cyl(coll, f'{name}c{k}', r, 0.8 * s, (x, y, z + (0.85 + k * 0.45) * s), m['pine'], 8, r2=0.02))
    return parts


def house(coll, name, loc, w, d, h, m, rng, rot_z=0.0, wall=None, roof=None, windows=None):
    x, y, z = loc
    wall = wall or m['sandstone']
    parts = [box(coll, f'{name}w', (w, d, h), (x, y, z + h / 2), wall, bevel=0.05, rot=(0, 0, rot_z))]
    rh = 0.55 * min(w, d) + 0.2
    parts.append(gable_wall(coll, f'{name}g', w, d, rh, (x, y, z + h), wall, rot_z))
    parts.append(prism_roof(coll, f'{name}r', w, d, rh, (x, y, z + h), roof or m['terracotta'], rot_z=rot_z))
    # Chimney on some houses.
    if rng.random() < 0.5:
        c = Matrix.Rotation(rot_z, 3, 'Z') @ Vector((w * 0.25, d * 0.2, 0))
        parts.append(box(coll, f'{name}ch', (0.25, 0.25, 0.7), (x + c.x, y + c.y, z + h + rh * 0.6), m['stone_dark'], bevel=0.03))
    # Windows on the two long faces (collected into the glow group by the caller).
    if windows is not None:
        R = Matrix.Rotation(rot_z, 3, 'Z')
        n = max(1, int(w / 0.9))
        for side in (-1, 1):
            for k in range(n):
                off = (k - (n - 1) / 2) * (w / n)
                p = R @ Vector((off, side * (d / 2 + 0.02), 0))
                windows.append(box(coll, f'{name}win{side}{k}', (0.28, 0.05, 0.36), (x + p.x, y + p.y, z + h * 0.58), m['window'], rot=(0, 0, rot_z)))
    return parts


def gear(coll, name, r, thick, teeth, loc, material, axis='X'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=teeth * 2, radius1=r, radius2=r, depth=thick)
    ob = mesh_obj(name, bm, material, coll)
    parts = [ob]
    for k in range(teeth):
        a = 2 * math.pi * k / teeth
        t = box(coll, f'{name}tooth{k}', (r * 0.28, r * 0.22, thick * 0.9), (math.cos(a) * r * 1.08, math.sin(a) * r * 1.08, 0), material, rot=(0, 0, a))
        parts.append(t)
    hub = cyl(coll, f'{name}hub', r * 0.3, thick * 1.6, (0, 0, 0), material, 12)
    parts.append(hub)
    g = join(parts, name)
    if axis == 'X':
        g.rotation_euler = (0, math.pi / 2, 0)
    elif axis == 'Y':
        g.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    apply_rot(g)
    g.location = loc
    return g


def crystal_shard(coll, name, loc, h, r, material, tilt=(0, 0), sides=6):
    bm = bmesh.new()
    ring_lo = [bm.verts.new((r * math.cos(2 * math.pi * k / sides), r * math.sin(2 * math.pi * k / sides), 0)) for k in range(sides)]
    ring_hi = [bm.verts.new((r * 1.05 * math.cos(2 * math.pi * k / sides), r * 1.05 * math.sin(2 * math.pi * k / sides), h * 0.72)) for k in range(sides)]
    tip = bm.verts.new((0, 0, h))
    bot = bm.verts.new((0, 0, -0.05))
    for k in range(sides):
        a, b = k, (k + 1) % sides
        bm.faces.new((ring_lo[a], ring_lo[b], ring_hi[b], ring_hi[a]))
        bm.faces.new((ring_hi[a], ring_hi[b], tip))
        bm.faces.new((ring_lo[b], ring_lo[a], bot))
    ob = mesh_obj(name, bm, material, coll)
    ob.location = loc
    ob.rotation_euler = (tilt[0], tilt[1], 0)
    return ob


# ---------------------------------------------------------------- object utilities
def apply_rot(ob):
    me = ob.data
    me.transform(ob.rotation_euler.to_matrix().to_4x4())
    ob.rotation_euler = (0, 0, 0)


def join(objs, name, origin=None):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    if origin is not None:
        set_origin(ob, origin)
    return ob


def set_origin(ob, origin):
    """Move the object's origin to `origin` (world space) without moving its geometry."""
    bpy.context.view_layer.update()
    mw = ob.matrix_world.copy()
    o = Vector(origin)
    ob.data.transform(Matrix.Translation(mw.inverted() @ o).inverted())
    ob.matrix_world = Matrix.Translation(o) @ Matrix.Translation(-mw.to_translation()) @ mw


def bake_transforms(ob):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)


class Group:
    """Collects objects by role so they can be joined into named animated nodes."""

    def __init__(self):
        self.g = {}

    def add(self, key, objs):
        if not isinstance(objs, (list, tuple)):
            objs = [objs]
        self.g.setdefault(key, []).extend(objs)
        return objs


# ---------------------------------------------------------------- islands
def island_forest(coll, m, rng, G):
    foundation(coll, m, m['grass'], [(m['stone_dark'], 0.5), (m['soil'], 0.8), (m['soil_light'], 0.4)], rng)
    # Irrigation channel W -> E, recessed with stone lips.
    cy = 1.1
    box(coll, 'chan_floor', (10.0, 1.3, 0.06), (0, cy, TOP + 0.01), m['stone_dark'])
    for s in (-1, 1):
        path_strip(coll, f'chan_lip{s}', [(-5, cy + s * 0.72), (5, cy + s * 0.72)], 0.3, TOP + 0.08, m['stone'], 0.2)
    G.add('water_channel', box(coll, 'water_channel', (10.0, 1.15, 0.06), (0, cy, TOP + 0.05), m['water']))
    # Winding paths.
    path_strip(coll, 'pathA', [(-4.2, -4.6), (-2.5, -2.4), (-0.6, -1.9), (1.4, -0.4), (2.4, 0.3)], 0.7, TOP + 0.01, m['path'])
    path_strip(coll, 'pathB', [(-0.6, -1.9), (0.2, -3.4), (0.0, -5.0)], 0.6, TOP + 0.012, m['path'])
    path_strip(coll, 'pathC', [(2.4, 2.4), (3.2, 3.6), (4.2, 4.4)], 0.55, TOP + 0.011, m['path'])
    trees = []
    spots = [(-3.8, 3.6), (-2.2, 3.9), (-0.4, 3.4), (1.4, 3.9), (3.6, 2.5), (-3.9, -0.6), (-2.6, -0.2), (-1.3, -0.8),
             (1.8, -2.2), (3.4, -1.3), (3.8, -3.4), (-3.2, -3.4), (-1.8, -4.1), (2.2, -4.1), (0.5, 2.4), (-4.2, 2.1), (4.1, 4.2)]
    for i, (x, y) in enumerate(spots):
        x += rng.uniform(-0.25, 0.25)
        y += rng.uniform(-0.25, 0.25)
        s = rng.uniform(0.85, 1.25)
        if i % 3 == 1:
            trees += conifer(coll, f'pine{i}', (x, y, TOP), s * 1.1, m, rng)
        else:
            trees += deciduous(coll, f'oak{i}', (x, y, TOP), s, m, rng)
    G.add('grow_trees', trees)
    for i in range(9):
        x, y = rng.uniform(-4.4, 4.4), rng.uniform(-4.4, 4.4)
        if abs(y - cy) < 1.2:
            continue
        rock(coll, f'rock{i}', (x, y, TOP + 0.1), rng.uniform(0.25, 0.55), m, rng, m['slate'])
    # Timber stack by the south terminal.
    for k in range(3):
        cyl(coll, f'log{k}', 0.16, 1.3, (0.9 + (k - 1) * 0.34, -4.2, TOP + 0.17), m['wood'], 8, rot=(0, math.pi / 2, math.pi / 2))
    cyl(coll, 'log3', 0.16, 1.3, (0.9, -4.2, TOP + 0.45), m['wood'], 8, rot=(0, math.pi / 2, math.pi / 2))


def island_waterfall(coll, m, rng, G):
    foundation(coll, m, m['grass'], [(m['slate'], 0.7), (m['clay'], 0.7), (m['sand_dark'], 0.4)], rng)
    # Cliff mass across the north half: stacked layered slabs.
    cliffs = []
    for i, (x, y, w, d, h0, n) in enumerate([(-3.0, 2.6, 3.6, 4.2, TOP, 5), (3.1, 2.7, 3.4, 4.0, TOP, 5), (-0.1, 4.0, 3.0, 1.8, TOP, 4),
                                             (-3.6, -0.3, 2.4, 2.2, TOP, 3), (3.7, -0.1, 2.2, 2.4, TOP, 3)]):
        z = h0
        for k in range(n):
            hh = rng.uniform(0.75, 1.05)
            sh = 1 - k * 0.07
            cliffs.append(box(coll, f'cliff{i}_{k}', (w * sh + rng.uniform(-0.2, 0.2), d * sh + rng.uniform(-0.2, 0.2), hh),
                              (x + rng.uniform(-0.15, 0.15), y + rng.uniform(-0.15, 0.15), z + hh / 2), m['slate'] if k % 2 else m['stone'], bevel=0.2, segs=2,
                              rot=(0, 0, rng.uniform(-0.08, 0.08))))
            z += hh * 0.92
    # Upper reservoir basin between the cliffs.
    res_z = 5.6
    box(coll, 'basin', (3.2, 2.6, 0.5), (0, 2.6, res_z - 0.35), m['stone_dark'], bevel=0.15)
    G.add('water_reservoir', cyl(coll, 'water_reservoir', 1.45, 0.08, (0, 2.6, res_z - 0.05), m['water'], 20))
    # Falls sheet down the front face, then the lower pool.
    G.add('water_fall', box(coll, 'water_fall', (1.4, 0.18, res_z - TOP), (0, 1.15, (res_z + TOP) / 2), m['water']))
    G.add('float_splash', [ico(coll, f'splash{k}', rng.uniform(0.12, 0.22), (rng.uniform(-0.7, 0.7), rng.uniform(0.3, 1.0), TOP + 0.08), m['foam'], 1) for k in range(7)])
    cyl(coll, 'pool_bed', 2.55, 0.12, (0, -0.6, TOP + 0.02), m['sand_dark'], 24)
    G.add('water_pool', cyl(coll, 'water_pool', 2.3, 0.06, (0, -0.6, TOP + 0.08), m['water'], 24))
    # Outlet channel south.
    box(coll, 'outlet_bed', (1.4, 3.2, 0.1), (0, -3.6, TOP + 0.04), m['stone_dark'])
    G.add('water_outlet', box(coll, 'water_outlet', (1.1, 3.2, 0.06), (0, -3.6, TOP + 0.1), m['water']))
    # Downward outlet: a pipe through the foundation with a falling stream below the island.
    cyl(coll, 'downpipe', 0.4, 0.5, (0, 0, 0.05), m['bronze'], 14)
    G.add('water_down', cyl(coll, 'water_down', 0.28, 3.0, (0, 0, -1.5), m['water'], 12))
    for i in range(14):
        c = rng.choice(cliffs)
        loc = Vector(c.location) + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(0.3, 0.6)))
        ico(coll, f'moss{i}', rng.uniform(0.2, 0.35), loc, m['moss'], 1, scale=(1, 1, 0.45), jitter=0.3, rng=rng)
    for i in range(6):
        rock(coll, f'rock{i}', (rng.uniform(-4.2, 4.2), rng.uniform(-4.4, -2.8), TOP + 0.08), rng.uniform(0.2, 0.4), m, rng, m['slate'])


def island_village(coll, m, rng, G):
    foundation(coll, m, m['cobble'], [(m['stone_dark'], 0.6), (m['sandstone_dark'], 0.9), (m['sandstone'], 0.4)], rng, top_thick=0.5)
    # Lanes from the square to each terminal.
    for (a, b) in [((-5, 0), (0, 0)), ((0, 5), (0, 0)), ((5, 0), (0, 0)), ((0, -5), (0, 0))]:
        path_strip(coll, f'lane{a}', [a, b], 1.2, TOP + 0.01, m['cobble_dark'], 0.04)
    # Fountain.
    cyl(coll, 'fount_base', 1.25, 0.4, (0, 0, TOP + 0.2), m['stone'], 20)
    cyl(coll, 'fount_rim', 1.1, 0.45, (0, 0, TOP + 0.25), m['sandstone_dark'], 20)
    cyl(coll, 'fount_col', 0.18, 1.2, (0, 0, TOP + 0.8), m['stone'], 10)
    cyl(coll, 'fount_bowl', 0.45, 0.18, (0, 0, TOP + 1.35), m['stone'], 14, r2=0.3)
    G.add('water_fountain', [cyl(coll, 'water_fountain', 0.95, 0.06, (0, 0, TOP + 0.42), m['water'], 20),
                             cyl(coll, 'water_jet', 0.08, 0.5, (0, 0, TOP + 1.6), m['water'], 8)])
    windows = []
    plots = [(-3.2, 3.2, 2.0, 1.6, 1.4, 0.0), (3.0, 3.4, 1.8, 1.5, 1.3, 0.0), (-3.4, -3.0, 2.2, 1.6, 1.3, 0.0),
             (3.2, -3.2, 1.9, 1.6, 1.5, math.pi / 2), (-3.6, 0.0, 1.7, 1.3, 1.1, math.pi / 2), (2.2, -1.6, 1.3, 1.1, 1.0, 0.0),
             (-1.7, 3.9, 1.3, 1.1, 1.0, 0.0), (-1.9, -3.9, 1.4, 1.1, 1.0, 0.0), (1.9, 1.8, 1.2, 1.0, 0.9, math.pi / 2)]
    for i, (x, y, w, d, h, r) in enumerate(plots):
        if abs(x) < 0.9 or abs(y) < 0.9:
            continue
        house(coll, f'house{i}', (x, y, TOP), w, d, h, m, rng, r, wall=m['sandstone'] if i % 3 else m['cloth'], windows=windows)
    # Clock tower, north-east.
    tx, ty = 1.9, 3.6
    box(coll, 'tower', (1.1, 1.1, 3.4), (tx, ty, TOP + 1.7), m['sandstone_dark'], bevel=0.05)
    box(coll, 'tower_band', (1.25, 1.25, 0.18), (tx, ty, TOP + 3.0), m['stone'], bevel=0.03)
    cyl(coll, 'tower_roof', 0.95, 1.4, (tx, ty, TOP + 4.1), m['terracotta'], 4, r2=0.02, rot=(0, 0, math.pi / 4))
    cyl(coll, 'clock_face', 0.35, 0.06, (tx, ty - 0.56, TOP + 2.55), m['cloth'], 16, rot=(math.pi / 2, 0, 0))
    G.add('spin_y_clockhand', box(coll, 'spin_y_clockhand', (0.05, 0.04, 0.28), (tx, ty - 0.6, TOP + 2.55), m['iron']))
    windows.append(box(coll, 'tower_win', (0.3, 0.05, 0.45), (tx, ty - 0.56, TOP + 1.6), m['window']))
    G.add('glow_windows', windows)
    # Market stalls and barrels around the square (activity indicators).
    acts = []
    for k, a in enumerate((0.6, 2.2, 3.9, 5.4)):
        x, y = math.cos(a) * 2.0, math.sin(a) * 2.0
        acts.append(box(coll, f'stall{k}', (0.6, 0.45, 0.06), (x, y, TOP + 0.75), mat(f'awn{k}', ['#c2552d', '#d9b93f', '#3f8fb0', '#7aa83a'][k]), rot=(0.25, 0, a)))
        for px in (-0.25, 0.25):
            acts.append(cyl(coll, f'stallp{k}{px}', 0.03, 0.75, (x + px * math.cos(a + 1.57), y + px * math.sin(a + 1.57), TOP + 0.37), m['wood'], 5))
    G.add('grow_market', acts)
    for k in range(5):
        cyl(coll, f'barrel{k}', 0.16, 0.36, (rng.uniform(-1.6, 1.6), rng.choice((-1.5, 1.5)), TOP + 0.18), m['wood'], 10)


def island_desert(coll, m, rng, G):
    foundation(coll, m, m['sand'], [(m['sand_deep'], 0.6), (m['sandstone_dark'], 0.8), (m['sand_dark'], 0.5)], rng)
    for i in range(7):
        x, y = rng.uniform(-3.8, 3.8), rng.uniform(-3.8, 3.8)
        if math.hypot(x, y + 0.4) < 2.4:
            continue
        ico(coll, f'dune{i}', rng.uniform(1.2, 2.0), (x, y, TOP - 0.1), m['sand'], 2, scale=(rng.uniform(1.2, 1.8), 1, 0.28), jitter=0.12, rng=rng)
    # Dry oasis basin, refilled when active.
    cyl(coll, 'basin', 2.0, 0.2, (0, -0.4, TOP - 0.05), m['sand_deep'], 24)
    cyl(coll, 'basin_rim', 2.25, 0.12, (0, -0.4, TOP - 0.02), m['sand_dark'], 24)
    G.add('water_oasis', cyl(coll, 'water_oasis', 1.85, 0.06, (0, -0.4, TOP + 0.03), m['water'], 24))
    box(coll, 'irr_bed', (3.2, 0.8, 0.12), (-3.4, -0.4, TOP - 0.03), m['sandstone_dark'])
    G.add('water_irrigation', box(coll, 'water_irrigation', (3.2, 0.6, 0.05), (-3.4, -0.4, TOP + 0.02), m['water']))
    palms = []
    for k, (x, y) in enumerate([(-1.6, 1.4), (1.7, 1.1), (1.9, -2.2), (-1.2, -2.6)]):
        trunk = []
        for s in range(5):
            trunk.append(cyl(coll, f'palm{k}s{s}', 0.13 - s * 0.012, 0.42, (x + s * 0.07, y, TOP + 0.21 + s * 0.38), m['bark'], 6))
        top = Vector((x + 0.35, y, TOP + 2.0))
        for f in range(6):
            a = f * math.pi / 3 + rng.uniform(-0.2, 0.2)
            leaf = box(coll, f'palm{k}f{f}', (1.2, 0.35, 0.05), (top.x + math.cos(a) * 0.55, top.y + math.sin(a) * 0.55, top.z - 0.15), m['leaf'], rot=(0, 0.35, a))
            trunk.append(leaf)
        palms += trunk
    for k in range(6):
        palms.append(ico(coll, f'reed{k}', 0.22, (math.cos(k) * 2.1, -0.4 + math.sin(k) * 2.1, TOP + 0.12), m['leaf_olive'], 1, scale=(1, 1, 1.6)))
    G.add('grow_palms', palms)
    # Ruins: pillars and an archway.
    for k, (x, y, h) in enumerate([(-3.6, 3.4, 1.6), (-2.6, 3.8, 0.9), (3.8, 3.5, 2.0), (3.6, -3.6, 1.2), (-3.9, -3.5, 0.7)]):
        cyl(coll, f'pillar{k}', 0.32, h, (x, y, TOP + h / 2), m['sandstone'], 10)
        box(coll, f'pillcap{k}', (0.8, 0.8, 0.18), (x, y, TOP + h + 0.09), m['sandstone_dark'], bevel=0.04, rot=(0, 0, rng.uniform(0, 1)))
    for s in (-1, 1):
        box(coll, f'arch_leg{s}', (0.55, 0.55, 2.2), (0.9 + s * 1.0, 3.6, TOP + 1.1), m['sandstone'], bevel=0.05)
    box(coll, 'arch_top', (2.8, 0.7, 0.45), (0.9, 3.6, TOP + 2.4), m['sandstone_dark'], bevel=0.08, rot=(0, 0.06, 0))
    for k in range(5):
        box(coll, f'rubble{k}', (rng.uniform(0.3, 0.6),) * 3, (rng.uniform(-1, 3), rng.uniform(2.4, 4.4), TOP + 0.12), m['sandstone_dark'], bevel=0.05, rot=(rng.random(), rng.random(), rng.random()))
    # Minerals by the east terminal.
    mins = []
    for k in range(7):
        mins.append(crystal_shard(coll, f'min{k}', (3.7 + rng.uniform(-0.6, 0.6), rng.uniform(-1.4, 1.4), TOP), rng.uniform(0.4, 0.8), 0.13,
                                  m['mineral'] if k % 2 else m['mineral_gold'], (rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4))))
    G.add('glow_minerals', mins)


def island_farmland(coll, m, rng, G):
    foundation(coll, m, m['grass'], [(m['stone_dark'], 0.5), (m['soil'], 0.9), (m['soil_light'], 0.4)], rng)
    # Irrigation canal N -> S down the middle, with a crossing E-W feeder.
    box(coll, 'canal_bed', (1.0, 10, 0.1), (0, 0, TOP + 0.03), m['stone_dark'])
    G.add('water_irrigation', [box(coll, 'water_irrigation', (0.8, 10, 0.05), (0, 0, TOP + 0.09), m['water']),
                               box(coll, 'water_feeder', (8.6, 0.5, 0.05), (0, -0.2, TOP + 0.085), m['water'])])
    box(coll, 'feeder_bed', (8.6, 0.7, 0.1), (0, -0.2, TOP + 0.025), m['stone_dark'])
    crops = []
    for qi, (cx, cy) in enumerate([(-2.6, 2.4), (2.6, 2.4), (-2.6, -2.7), (2.6, -2.7)]):
        w, d = 3.6, 3.6 if qi >= 2 else 3.0
        box(coll, f'plot{qi}', (w, d, 0.2), (cx, cy, TOP + 0.02), m['soil'], bevel=0.05)
        rows = 6
        cm = m['crop'] if qi % 2 == 0 else m['crop_gold']
        for r in range(rows):
            y = cy - d / 2 + 0.35 + r * (d - 0.7) / (rows - 1)
            box(coll, f'furrow{qi}{r}', (w - 0.4, 0.18, 0.08), (cx, y, TOP + 0.14), m['soil_light'])
            for k in range(7):
                x = cx - w / 2 + 0.45 + k * (w - 0.9) / 6
                crops.append(cyl(coll, f'crop{qi}{r}{k}', 0.13, 0.42, (x, y, TOP + 0.33), cm, 5, r2=0.03))
    G.add('grow_crops', crops)
    # Farmhouse (NW) and barn (NE) sit on the north plots' outer corners.
    house(coll, 'farmhouse', (-3.9, 4.25, TOP), 1.6, 1.1, 1.0, m, rng, 0.0, wall=m['cloth'], roof=m['wood_dark'])
    house(coll, 'barn', (3.9, 4.2, TOP), 1.8, 1.2, 1.2, m, rng, 0.0, wall=m['plank'], roof=m['wood_dark'])
    # Food crates / hay bales at the east terminal.
    for k in range(3):
        cyl(coll, f'hay{k}', 0.32, 0.5, (4.3, -0.9 + k * 0.6, TOP + 0.3), m['hay'], 12, rot=(math.pi / 2, 0, 0))
    box(coll, 'crate', (0.5, 0.5, 0.5), (4.3, 0.95, TOP + 0.25), m['plank'], bevel=0.04)
    for k in range(4):
        box(coll, f'fence{k}', (0.08, 0.08, 0.5), (-4.8, -4.6 + k * 1.2, TOP + 0.25), m['wood'])
    path_strip(coll, 'farm_path', [(0.6, -0.2), (4.8, -0.2)], 0.3, TOP + 0.03, m['path'], 0.03)


def island_watermill(coll, m, rng, G):
    foundation(coll, m, m['grass'], [(m['stone'], 0.9), (m['clay'], 0.6), (m['soil'], 0.4)], rng)
    # Recessed stone channel N -> S at x = -1.
    cx = -1.0
    box(coll, 'chan_floor', (1.6, 10, 0.08), (cx, 0, TOP + 0.02), m['stone_dark'])
    for s in (-1, 1):
        box(coll, f'chan_wall{s}', (0.3, 10, 0.4), (cx + s * 0.95, 0, TOP + 0.2), m['stone'], bevel=0.05)
    G.add('water_channel', box(coll, 'water_channel', (1.6, 10, 0.06), (cx, 0, TOP + 0.15), m['water']))
    # Cobbled yard pieces.
    for k in range(10):
        box(coll, f'cob{k}', (rng.uniform(0.4, 0.7), rng.uniform(0.3, 0.5), 0.06), (rng.uniform(-4.2, -2.4), rng.uniform(-4, 4), TOP + 0.03), m['cobble'], bevel=0.03)
    # Waterwheel standing in the channel, axle along X.
    wz = TOP + 1.3
    R = 1.9
    wheel = [torus(coll, f'rim{s}', R, 0.1, (s * 0.45, 0, 0), m['wood_dark'], rot=(0, math.pi / 2, 0)) for s in (-1, 1)]
    wheel += [torus(coll, f'band{s}', R - 0.12, 0.05, (s * 0.5, 0, 0), m['bronze'], rot=(0, math.pi / 2, 0), mn=4) for s in (-1, 1)]
    for k in range(12):
        a = 2 * math.pi * k / 12
        wheel.append(box(coll, f'paddle{k}', (1.0, 0.08, 0.5), (0, math.cos(a) * (R - 0.05), math.sin(a) * (R - 0.05)), m['plank'], rot=(a, 0, 0)))
    for k in range(8):
        a = 2 * math.pi * k / 8
        for s in (-1, 1):
            wheel.append(box(coll, f'spoke{k}{s}', (0.07, 0.07, R * 2 - 0.2), (s * 0.45, 0, 0), m['wood'], rot=(a, 0, 0)))
    wheel.append(cyl(coll, 'hub', 0.3, 1.2, (0, 0, 0), m['bronze'], 12, rot=(0, math.pi / 2, 0)))
    w = join(wheel, 'spin_x_wheel')
    w.location = (cx, 0, wz)
    G.add('spin_x_wheel', w)
    # Axle east to gears and the generator.
    cyl(coll, 'axle', 0.13, 3.0, (cx + 1.8, 0, wz), m['iron'], 10, rot=(0, math.pi / 2, 0))
    box(coll, 'bearing', (0.5, 0.7, wz - TOP), (cx + 1.1, 0, (wz + TOP) / 2), m['wood_dark'], bevel=0.05)
    G.add('spin_x_gear1', gear(coll, 'spin_x_gear1', 0.75, 0.22, 12, (cx + 2.2, 0, wz), m['bronze'], 'X'))
    G.add('spin_x_gear2', gear(coll, 'spin_x_gear2', 0.5, 0.22, 9, (cx + 2.2, 0.0, wz - 1.18), m['bronze'], 'X'))
    box(coll, 'gen_base', (1.5, 1.1, 0.3), (2.9, -1.0, TOP + 0.15), m['wood_dark'], bevel=0.04)
    G.add('glow_generator', cyl(coll, 'glow_generator', 0.45, 1.1, (2.9, -1.0, TOP + 0.75), m['copper'], 18, rot=(0, math.pi / 2, 0)))
    for s in (-1, 1):
        cyl(coll, f'gen_cap{s}', 0.5, 0.15, (2.9 + s * 0.6, -1.0, TOP + 0.75), m['bronze'], 18, rot=(0, math.pi / 2, 0))
    cyl(coll, 'cable', 0.06, 1.8, (4.0, -0.5, TOP + 0.08), m['iron'], 6, rot=(0, math.pi / 2, 0.4))
    # Maintenance hut, north-east.
    house(coll, 'hut', (2.7, 3.2, TOP), 1.8, 1.6, 1.4, m, rng, math.pi / 2, wall=m['cloth'], roof=m['wood_dark'], windows=[])
    for i in range(8):
        x, y = rng.choice((rng.uniform(-4.6, -3.2), rng.uniform(1.5, 4.6))), rng.uniform(-4.5, 4.5)
        ico(coll, f'bush{i}', rng.uniform(0.25, 0.42), (x, y, TOP + 0.15), m['leaf_olive'], 1, scale=(1, 1, 0.7), jitter=0.3, rng=rng)


def island_frozen(coll, m, rng, G):
    foundation(coll, m, m['snow'], [(m['ice_deep'], 0.7), (m['ice'], 0.7), (m['snow'], 0.3)], rng)
    # Reservoir: ice sheet over water; the ice melts away when heated.
    cyl(coll, 'res_bed', 2.6, 0.1, (0.3, -0.6, TOP + 0.02), m['ice_deep'], 24)
    G.add('water_melt', cyl(coll, 'water_melt', 2.45, 0.06, (0.3, -0.6, TOP + 0.08), m['water'], 24))
    G.add('ice_reservoir', ico(coll, 'ice_reservoir', 2.45, (0.3, -0.6, TOP + 0.1), m['ice'], 2, scale=(1, 1, 0.08)))
    # Glacier ridge to the north: big pale shards.
    for k in range(9):
        x = -3.6 + k * 0.9 + rng.uniform(-0.2, 0.2)
        h = rng.uniform(1.6, 3.6) * (1 - abs(x) / 9)
        crystal_shard(coll, f'glacier{k}', (x, 3.3 + rng.uniform(-0.5, 0.6), TOP - 0.1), h, rng.uniform(0.45, 0.75), m['glacier'],
                      (rng.uniform(-0.15, 0.15), rng.uniform(-0.15, 0.15)), 5)
    for k in range(6):
        ico(coll, f'snowmound{k}', rng.uniform(0.6, 1.1), (rng.uniform(-4, 4), rng.uniform(1.5, 4.3), TOP), m['snow'], 2, scale=(1.4, 1, 0.4), jitter=0.15, rng=rng)
    for k in range(8):
        a = rng.uniform(0, 2 * math.pi)
        crystal_shard(coll, f'icicle{k}', (math.cos(a) * 3.8, -0.4 + math.sin(a) * 3.4, TOP), rng.uniform(0.4, 0.9), 0.15, m['ice'],
                      (rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5)))
    # Thermal input terminal (west): copper coil that glows when heat arrives.
    box(coll, 'therm_base', (0.9, 1.4, 0.3), (-4.1, -0.6, TOP + 0.15), m['stone_dark'], bevel=0.05)
    G.add('glow_thermal', [torus(coll, f'coil{k}', 0.35, 0.07, (-4.1, -0.6, TOP + 0.4 + k * 0.17), m['copper'], mn=5) for k in range(4)])
    # Frozen outlet channel east, thawing when active.
    box(coll, 'outlet_bed', (2.4, 0.9, 0.08), (3.8, -0.6, TOP + 0.02), m['ice_deep'])
    G.add('water_outlet', box(coll, 'water_outlet', (2.4, 0.7, 0.05), (3.8, -0.6, TOP + 0.08), m['water']))
    G.add('ice_outlet', box(coll, 'ice_outlet', (2.4, 0.75, 0.1), (3.8, -0.6, TOP + 0.12), m['ice']))


def island_volcano(coll, m, rng, G):
    foundation(coll, m, m['basalt'], [(m['basalt_light'], 0.7), (m['basalt'], 0.8), (m['basalt_light'], 0.4)], rng)
    lava = []
    for k, (x, y, r, h) in enumerate([(-1.2, 1.2, 2.6, 3.0), (2.3, -1.2, 1.8, 1.9)]):
        cyl(coll, f'cone{k}', r, h, (x, y, TOP + h / 2), m['basalt'], 14, r2=r * 0.36)
        for s in range(5):
            a = rng.uniform(0, 2 * math.pi)
            box(coll, f'ridge{k}{s}', (0.35, r * 0.9, h * 0.45), (x + math.cos(a) * r * 0.55, y + math.sin(a) * r * 0.55, TOP + h * 0.3), m['basalt_light'],
                bevel=0.08, rot=(0.3, 0, a + math.pi / 2))
        cyl(coll, f'crater{k}', r * 0.38, 0.3, (x, y, TOP + h - 0.05), m['basalt_light'], 14, r2=r * 0.44)
        lava.append(cyl(coll, f'lava_crater{k}', r * 0.3, 0.08, (x, y, TOP + h + 0.04), m['lava'], 14))
        # Lava streams down the flanks.
        # The cone is a frustum from radius r (base) to 0.36r (rim); each stream lies on its
        # surface: local +Y points inward/up along the slope, centred at mid-height.
        run = r * 0.64
        slope = math.atan2(h, run)
        L = math.hypot(run, h) * 0.86
        for s in range(3):
            a = rng.uniform(0, 2 * math.pi)
            rho = r * 0.68 + 0.05
            lava.append(box(coll, f'flow{k}{s}', (0.26, L, 0.08), (x + math.cos(a) * rho, y + math.sin(a) * rho, TOP + h * 0.5),
                            m['lava'], rot=(slope, 0, a + math.pi / 2)))
    # Branching channels to both thermal terminals (E and W).
    lava += path_strip(coll, 'lavaW', [(-1.2, 1.2), (-2.8, -0.4), (-5.0, 0.0)], 0.35, TOP + 0.02, m['lava'], 0.05)
    lava += path_strip(coll, 'lavaE', [(2.3, -1.2), (3.6, -0.2), (5.0, 0.0)], 0.35, TOP + 0.02, m['lava'], 0.05)
    lava += path_strip(coll, 'lavaS', [(-2.8, -0.4), (-2.2, -3.0), (0.6, -4.2)], 0.25, TOP + 0.02, m['lava'], 0.05)
    G.add('lava_flows', lava)
    # Glowing fissures on the foundation faces.
    fis = []
    for side in range(4):
        sx, sy = [(0, 1), (1, 0), (0, -1), (-1, 0)][side]
        for k in range(3):
            off = rng.uniform(-3.8, 3.8)
            size = (0.08, rng.uniform(0.5, 1.4), 0.07) if sx else (rng.uniform(0.5, 1.4), 0.08, 0.07)
            fis.append(box(coll, f'fis{side}{k}', size, (sx * 5.02 + sy * off, sy * 5.02 + sx * off, rng.uniform(0.6, 1.5)), m['ember'], rot=(0, 0, 0)))
    G.add('lava_fissures', fis)
    for i in range(10):
        rock(coll, f'rock{i}', (rng.uniform(-4.4, 4.4), rng.uniform(-4.4, 4.4), TOP + 0.1), rng.uniform(0.2, 0.5), m, rng, m['basalt_light'])
    # Copper thermal terminals.
    for s in (-1, 1):
        cyl(coll, f'therm{s}', 0.4, 0.8, (s * 4.3, 0, TOP + 0.4), m['copper'], 12)
        cyl(coll, f'thermcap{s}', 0.5, 0.15, (s * 4.3, 0, TOP + 0.85), m['bronze'], 12)


def island_crystal(coll, m, rng, G):
    foundation(coll, m, m['violet_soil'], [(m['basalt'], 0.6), (m['violet_stone'], 0.9), (m['violet_soil'], 0.4)], rng)
    # Stepped octagonal platform.
    for k in range(3):
        cyl(coll, f'plat{k}', 2.4 - k * 0.5, 0.25, (0, 0, TOP + 0.125 + k * 0.25), m['stone'] if k % 2 else m['violet_stone'], 8, rot=(0, 0, math.pi / 8))
    G.add('glow_ring', torus(coll, 'glow_ring', 1.25, 0.06, (0, 0, TOP + 0.78), m['energy'], maj=32, mn=6))
    # Floating central crystal (bipyramid).
    core = [crystal_shard(coll, 'coreA', (0, 0, 0), 1.4, 0.45, m['amethyst_pale'], (0, 0), 6),
            crystal_shard(coll, 'coreB', (0, 0, 0), 0.9, 0.45, m['amethyst_pale'], (math.pi, 0), 6)]
    c = join(core, 'float_spin_crystal')
    c.location = (0, 0, TOP + 2.0)
    G.add('float_spin_crystal', c)
    # Recessed energy channels: south (power in), west (relay in), north (beam out).
    chans = []
    for (a, b) in [((0, -5), (0, -2)), ((-5, 0), (-2, 0)), ((0, 2), (0, 5))]:
        for s in (-1, 1):
            path_strip(coll, f'clip{a}{s}', [(a[0] + (s * 0.35 if a[0] == 0 else 0), a[1] + (s * 0.35 if a[1] == 0 else 0)),
                                            (b[0] + (s * 0.35 if a[0] == 0 else 0), b[1] + (s * 0.35 if a[1] == 0 else 0))], 0.18, TOP + 0.03, m['stone'], 0.1)
        chans += path_strip(coll, f'chan{a}', [a, b], 0.35, TOP + 0.01, m['energy'], 0.04)
    G.add('glow_channels', chans)
    # Obelisks with glowing runes.
    runes = []
    for k, (x, y) in enumerate([(-3.4, 3.2), (3.4, 3.2), (3.5, -3.3)]):
        cyl(coll, f'obelisk{k}', 0.42, 2.6, (x, y, TOP + 1.3), m['violet_stone'], 4, r2=0.22, rot=(0, 0, math.pi / 4))
        cyl(coll, f'obtip{k}', 0.24, 0.4, (x, y, TOP + 2.8), m['amethyst'], 4, r2=0.0, rot=(0, 0, math.pi / 4))
        for r in range(3):
            runes.append(box(coll, f'rune{k}{r}', (0.18, 0.05, 0.18), (x, y - 0.34 + r * 0.0, TOP + 0.8 + r * 0.5), m['energy'], rot=(0, 0, 0)))
    G.add('glow_runes', runes)
    # Crystal clusters.
    cl = []
    for k in range(9):
        a = k * 2 * math.pi / 9 + rng.uniform(-0.2, 0.2)
        rr = rng.uniform(3.2, 4.2)
        x, y = math.cos(a) * rr, math.sin(a) * rr
        if abs(x) < 0.8 or abs(y) < 0.8:
            continue
        for s in range(3):
            cl.append(crystal_shard(coll, f'cl{k}{s}', (x + rng.uniform(-0.3, 0.3), y + rng.uniform(-0.3, 0.3), TOP - 0.05), rng.uniform(0.7, 1.8), rng.uniform(0.15, 0.3),
                                    m['amethyst'], (rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4))))
    G.add('glow_crystals', cl)
    # Beam emitter at the north edge.
    cyl(coll, 'emitter', 0.45, 0.9, (0, 4.2, TOP + 0.45), m['bronze'], 10)
    G.add('glow_emitter', crystal_shard(coll, 'glow_emitter', (0, 4.2, TOP + 0.9), 0.9, 0.22, m['amethyst_pale']))


BUILDERS = {
    'forest': island_forest, 'waterfall': island_waterfall, 'village': island_village, 'desert': island_desert,
    'farmland': island_farmland, 'watermill': island_watermill, 'frozen': island_frozen, 'volcano': island_volcano,
    'crystal': island_crystal,
}


# ---------------------------------------------------------------- build, export, render
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def build(kind, seed):
    reset_scene()
    rng = random.Random(seed)
    m = M()
    coll = bpy.data.collections.new(kind)
    bpy.context.scene.collection.children.link(coll)
    G = Group()
    BUILDERS[kind](coll, m, rng, G)
    port_terminals(coll, m, kind)

    animated = set()
    root = bpy.data.objects.new(kind, None)
    coll.objects.link(root)
    for name, objs in G.g.items():
        objs = [o for o in objs if o and o.name in bpy.data.objects]
        if not objs:
            continue
        if len(objs) == 1 and objs[0].name.startswith(name.split('.')[0]):
            ob = objs[0]
            ob.name = name
        else:
            ob = join(objs, name)
        if name.startswith('grow_'):
            bake_transforms(ob)
            set_origin(ob, (0, 0, TOP))
        elif name.startswith(('water_', 'lava_', 'glow_', 'ice_')) and not name.startswith('glow_generator'):
            bake_transforms(ob)
        animated.add(ob.name)
    ports = [o for o in coll.objects if o.name.startswith('port_')]
    for p in ports:
        animated.add(p.name)
    static = [o for o in coll.objects if o.type == 'MESH' and o.name not in animated]
    st = join(static, 'static')
    bake_transforms(st)
    for o in coll.objects:
        if o is not root and o.parent is None:
            o.parent = root
    return root, coll


def triangles(coll):
    n = 0
    for o in coll.objects:
        if o.type == 'MESH':
            n += sum(len(p.vertices) - 2 for p in o.data.polygons)
    return n


def export(kind, coll):
    os.makedirs(OUT_MODELS, exist_ok=True)
    path = os.path.join(OUT_MODELS, f'{kind}.glb')
    bpy.ops.object.select_all(action='DESELECT')
    for o in coll.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                              export_cameras=False, export_lights=False, export_extras=True, export_animations=False)
    return path


def render_preview(kind):
    os.makedirs(OUT_PREVIEW, exist_ok=True)
    sc = bpy.context.scene
    for eng in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE'):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    sc.render.resolution_x = 640
    sc.render.resolution_y = 640
    sc.render.film_transparent = False
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (*hexc('#0B1426'), 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
    sc.world = world
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 15.5
    sc.collection.objects.link(cam)
    cam.location = (18, -18, 16.5)
    cam.rotation_euler = (math.radians(58), 0, math.radians(45))
    sc.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.5
    sun.data.color = (1.0, 0.9, 0.78)
    sun.rotation_euler = (math.radians(45), math.radians(15), math.radians(30))
    sc.collection.objects.link(sun)
    fill = bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN'))
    fill.data.energy = 0.8
    fill.data.color = (0.55, 0.65, 1.0)
    fill.rotation_euler = (math.radians(60), 0, math.radians(220))
    sc.collection.objects.link(fill)
    sc.render.filepath = os.path.join(OUT_PREVIEW, f'{kind}.png')
    bpy.ops.render.render(write_still=True)


def render_hero():
    """Splash art: three exported islands floating at staggered heights, transparent WEBP."""
    reset_scene()
    sc = bpy.context.scene
    for eng in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE'):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    # Spread along the camera's screen-right axis (world (cos40°, sin40°)), staggered in height.
    ax, ay = math.cos(math.radians(40)), math.sin(math.radians(40))
    layout = [('waterfall', (-14 * ax, -14 * ay, 1.0), 0.0), ('forest', (0.0, 0.0, -1.8), 0.0), ('village', (14 * ax, 14 * ay, 0.4), 0.0)]
    for kind, loc, yaw in layout:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT_MODELS, f'{kind}.glb'))
        roots = [o for o in bpy.data.objects if o not in before and o.parent is None]
        for r in roots:
            r.location = loc
            r.rotation_euler = (0, 0, yaw)
    sc.render.resolution_x = 1600
    sc.render.resolution_y = 640
    sc.render.film_transparent = True
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (*hexc('#1A2B4C'), 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sc.world = world
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 44
    sc.collection.objects.link(cam)
    cam.location = (22, -26, 22.5)
    cam.rotation_euler = (math.radians(60), 0, math.radians(40))
    sc.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.5
    sun.data.color = (1.0, 0.88, 0.74)
    sun.rotation_euler = (math.radians(45), math.radians(15), math.radians(30))
    sc.collection.objects.link(sun)
    fill = bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN'))
    fill.data.energy = 1.0
    fill.data.color = (0.55, 0.65, 1.0)
    fill.rotation_euler = (math.radians(60), 0, math.radians(220))
    sc.collection.objects.link(fill)
    sc.render.image_settings.file_format = 'WEBP'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.quality = 86
    sc.render.filepath = os.path.join(ROOT, 'public', 'hero.webp')
    bpy.ops.render.render(write_still=True)
    print('[fracture] hero ->', sc.render.filepath)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = None
    if '--only' in argv:
        only = argv[argv.index('--only') + 1].split(',')
    do_render = '--no-render' not in argv
    if '--hero' in argv:
        render_hero()
        return
    report = {}
    if os.path.exists(REPORT):
        with open(REPORT) as f:
            report = json.load(f)
    for i, kind in enumerate(BUILDERS):
        if only and kind not in only:
            continue
        root, coll = build(kind, 1000 + i * 17)
        tris = triangles(coll)
        path = export(kind, coll)
        nodes = sorted(o.name for o in coll.objects if o.type == 'MESH')
        report[kind] = {'triangles': tris, 'bytes': os.path.getsize(path), 'nodes': nodes,
                        'materials': sorted({s.material.name for o in coll.objects if o.type == 'MESH' for s in o.material_slots if s.material})}
        print(f'[fracture] {kind}: {tris} tris, {os.path.getsize(path) // 1024} KB, {len(nodes)} nodes')
        if do_render:
            render_preview(kind)
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    with open(REPORT, 'w') as f:
        json.dump(report, f, indent=1, sort_keys=True)


main()
