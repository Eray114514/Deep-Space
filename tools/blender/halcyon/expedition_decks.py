"""Expedition pressure hull and fitted deck. Metres, nose toward -Y in design space."""

import bpy
from mathutils import Vector

scene = bpy.context.scene
V = Vector
group = 'Hull'


def material(name, rgb, metal=0, rough=0.42, emission=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if emission:
        p.inputs['Emission Color'].default_value = (*rgb, 1)
        p.inputs['Emission Strength'].default_value = emission
    return m


ivory = material('Ceramic | limestone', (0.62, 0.65, 0.61), 0.14, 0.37)
pale = material('Ceramic | pearl', (0.78, 0.79, 0.72), 0.32, 0.32)
grey = material('Titanium | bead blasted', (0.19, 0.235, 0.245), 0.72, 0.34)
navy = material('Enamel | deep petrol', (0.034, 0.096, 0.105), 0.61, 0.27)
dark = material('Graphite | heat shield', (0.047, 0.058, 0.067), 0.72, 0.37)
black = material('Gaskets', (0.013, 0.019, 0.024), 0.24)
bronze = material('Titanium | hot section', (0.26, 0.20, 0.15), 0.78, 0.32)
ochre = material('Enamel | signal orange', (0.77, 0.205, 0.041), 0.43)
glass = material('glass', (0.052, 0.12, 0.145), 0.13, 0.115)
glass.node_tree.nodes.get('Principled BSDF').inputs['Transmission Weight'].default_value = 0.69
warm = material('Cabin lamps', (1, 0.65, 0.32), 0.1, 0.3, 4)
cold = material('Position lights', (0.28, 0.8, 1), 0.12, 0.3, 4)
cloth = material('Upholstery', (0.145, 0.22, 0.23), 0.04, 0.73)
sand = material('Linen', (0.62, 0.53, 0.4), 0.02, 0.76)
wood = material('Bamboo composite', (0.31, 0.17, 0.09), 0.08, 0.47)


def finish(o, name, mat, bevel=0):
    o.name = name
    o['section'] = group
    o.data.materials.append(mat)
    if bevel:
        b = o.modifiers.new('Machined edges', 'BEVEL')
        b.width = bevel
        b.segments = 3
        o.modifiers.new('Face normals', 'WEIGHTED_NORMAL')
    return o


def mesh(name, vs, fs, mat, bevel=0):
    me = bpy.data.meshes.new(name)
    me.from_pydata(vs, [], fs)
    me.update()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return finish(o, name, mat, bevel)


def box(name, pos, dims, mat, bevel=0.04):
    x, y, z = [v / 2 for v in dims]
    vs = [(a * x, b * y, c * z) for c in (-1, 1) for b in (-1, 1) for a in (-1, 1)]
    o = mesh(
        name, vs, [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6)], mat, bevel
    )
    o.location = pos
    return o


def bar(name, a, b, w, h, mat):
    axis = V(b) - V(a)
    o = box(name, (V(a) + V(b)) / 2, (w, h, axis.length), mat, min(w, h) * 0.17)
    o.rotation_euler = axis.to_track_quat('Z', 'Y').to_euler()
    return o


# Split-level interior. Access path runs forward from cargo landing to flight deck.
group = 'Cabin'


def deck(name, y0, y1, width, z, mat):
    box(name, (0, (y0 + y1) / 2, z - 0.12), (width, y1 - y0, 0.24), mat)


deck('Field bay', 5.4, 15.4, 5.65, 1.68, dark)
deck('Habitation deck', -3.35, 5.4, 6.72, 1.68, grey)
deck('Flight deck', -10.4, -4.85, 4.08, 2.72, dark)
for i in range(6):
    z = 1.68 + (i + 1) * 1.04 / 6
    box('Stair tread', (0, -3.36 - (i + 0.5) * 0.27, z - 0.075), (1.54, 0.29, 0.15), grey)
    box('Stair nosing', (0, -3.34 - i * 0.27, z), (1.46, 0.045, 0.036), dark, 0.01)
    for s in (-1, 1):
        box('Step lamp', (s * 0.60, -3.32 - i * 0.27, z - 0.016), (0.22, 0.025, 0.027), warm, 0.007)
    for d in (0.064, 0.105, 0.146):
        box('Tread groove', (0, -3.34 - i * 0.27 - d, z + 0.004), (1.40, 0.008, 0.008), black, 0.002)
for x in [-0.84, 0.84]:
    bar('Stair handrail', (x, -3.33, 2.58), (x, -4.98, 3.63), 0.062, 0.062, grey)
    bar('Stair midrail', (x, -3.36, 2.18), (x, -4.96, 3.18), 0.032, 0.032, dark)
    bar('Stair stringer', (x, -3.31, 1.61), (x, -5.05, 2.66), 0.14, 0.20, dark)
    for y, z in [(-3.38, 1.76), (-4.16, 2.25), (-4.93, 2.72)]:
        bar('Stanchion', (x, y, z), (x, y, z + 0.87), 0.052, 0.052, grey)
        box('Stanchion foot', (x, y, z + 0.02), (0.12, 0.12, 0.04), dark, 0.008)
    box('Handrail wall flange', (x, -4.98, 3.63), (0.12, 0.06, 0.12), dark, 0.010)
for y in [-2.98, 5.75, 9.4, 13.23]:
    for s in [-1, 1]:
        group = 'Port liner' if s < 0 else 'Cabin'
        x = 2.80 if y > 6 else 3.32
        bar('Pressure frame', (s * x, y, 1.68), (s * x, y, 3.83), 0.17, 0.22, grey)
        bar('Frame shoulder', (s * x, y, 3.83), (s * (x - 0.57), y, 4.82), 0.17, 0.22, grey)
    group = 'Cabin'
    bar('Frame crown', (-x + 0.57, y, 4.82), (x - 0.57, y, 4.82), 0.17, 0.22, grey)
group = 'Cabin'
# Separate port-side sleeping room; partial partitions also reveal its human scale.
box('Cabin end wall', (-2.04, -1.92, 2.77), (2.48, 0.15, 2.18), ivory)
box('Cabin return wall', (-2.5, 1.64, 2.77), (1.62, 0.15, 2.18), ivory)
box('Bed plinth', (-2.45, -0.30, 1.87), (1.20, 2.20, 0.38), wood)
box('Full-size mattress', (-2.45, -0.30, 2.15), (1.16, 2.12, 0.27), sand, 0.09)

for x in [-2.03, 2.08]:
    box('Workbench', (x, 7.3, 2.62), (1.02, 2.46, 0.14), wood)
    for y in [6.5, 9.8, 13.25]:
        box('Service light', (x, y, 4.42), (0.53, 0.18, 0.07), warm)
        bpy.ops.object.light_add(type='POINT', location=(x, y, 4.25))
        bpy.context.object.data.energy = 31
        bpy.context.object.data.color = (1, 0.68, 0.41)

# A full-width partition at the working end seals the field bay cleanly to both outer hull walls.
group = 'Cabin'
for x in [-2.35, 2.35]:
    box('Bay bulkhead', (x, 5.40, 3.18), (2.86, 0.21, 3.06), grey)
    box('Recessed service door', (x, 5.54, 3.03), (1.93, 0.12, 2.13), navy, 0.06)
    box('Bay light', (x, 5.63, 4.17), (0.69, 0.08, 0.065), warm)
box('Pressure lintel', (0, 5.40, 4.22), (2.1, 0.24, 0.37), dark)
for s in (-1, 1):
    for y in [10.8, 12.1, 13.4, 14.7]:
        box('Inset deck tie', (s * 1.56, y, 1.686), (0.17, 0.23, 0.017), bronze, 0.015)
