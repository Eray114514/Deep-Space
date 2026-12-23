"""Batched occlusion queries. Blender's raycast node runs on every core, so a
whole hull is baked in one pass instead of one Python call per ray."""
import bpy
import numpy as np

CHUNK = 1500000


def mesh(name, points, tris=None):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(points))
    me.vertices.foreach_set('co', np.ascontiguousarray(points, 'f').ravel())
    if tris is not None:
        me.loops.add(tris.size)
        me.loops.foreach_set('vertex_index', np.ascontiguousarray(tris, 'i').ravel())
        me.polygons.add(len(tris))
        me.polygons.foreach_set('loop_start', np.arange(0, tris.size, 3, dtype='i'))
        me.update(calc_edges=True)
    return me


def down(v):
    """Station axes, Y up, to Blender's."""
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], axis=1)


class Rays:
    def __init__(self, points, tris, station=False):
        """`station` takes Y-up metres for both the surface and the rays."""
        self.turn = station
        if station: points = down(points)
        self.scene = bpy.data.scenes.new('Rays')
        self.target = bpy.data.objects.new('Occluder', mesh('Occluder', points, tris))
        self.probe = bpy.data.objects.new('Probe', bpy.data.meshes.new('Probe'))
        for ob in (self.target, self.probe): self.scene.collection.objects.link(ob)
        self.group = tree = bpy.data.node_groups.new('Occlusion', 'GeometryNodeTree')
        tree.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        tree.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        begin, end, info, cast, ray, reach, pick, keep = [tree.nodes.new(k) for k in (
            'NodeGroupInput', 'NodeGroupOutput', 'GeometryNodeObjectInfo', 'GeometryNodeRaycast', 'GeometryNodeInputNamedAttribute',
            'GeometryNodeInputNamedAttribute', 'GeometryNodeSwitch', 'GeometryNodeStoreNamedAttribute')]
        info.inputs['Object'].default_value = self.target
        ray.data_type, ray.inputs['Name'].default_value = 'FLOAT_VECTOR', 'ray'
        reach.data_type, reach.inputs['Name'].default_value = 'FLOAT', 'reach'
        pick.input_type = 'FLOAT'
        pick.inputs['False'].default_value = 1e9
        keep.data_type, keep.domain, keep.inputs['Name'].default_value = 'FLOAT', 'POINT', 'hit'
        link = tree.links.new
        link(info.outputs['Geometry'], cast.inputs['Target Geometry'])
        link(ray.outputs['Attribute'], cast.inputs['Ray Direction'])
        link(reach.outputs['Attribute'], cast.inputs['Ray Length'])
        link(cast.outputs['Is Hit'], pick.inputs['Switch'])
        link(cast.outputs['Hit Distance'], pick.inputs['True'])
        link(begin.outputs[0], keep.inputs['Geometry'])
        link(pick.outputs[0], keep.inputs['Value'])
        link(keep.outputs[0], end.inputs[0])
        self.probe.modifiers.new('Occlusion', 'NODES').node_group = tree
        # Which way the surface faces the ray, for sides and undersides.
        dot = tree.nodes.new('ShaderNodeVectorMath')
        dot.operation = 'DOT_PRODUCT'
        side = tree.nodes.new('GeometryNodeStoreNamedAttribute')
        side.data_type, side.domain, side.inputs['Name'].default_value = 'FLOAT', 'POINT', 'side'
        link(cast.outputs['Hit Normal'], dot.inputs[0])
        link(ray.outputs['Attribute'], dot.inputs[1])
        link(keep.outputs[0], side.inputs['Geometry'])
        link(dot.outputs['Value'], side.inputs['Value'])
        link(side.outputs[0], end.inputs[0])

    def cast(self, origin, ray, reach, side=False):
        """Distance to the first surface along each unit ray, or 1e9. With
        `side` also the cosine to its normal, positive from behind."""
        if self.turn: origin, ray = down(origin), down(ray)
        reach = np.broadcast_to(np.asarray(reach, 'f'), len(origin))
        out, facing = np.empty(len(origin), 'f'), np.empty(len(origin), 'f')
        for i in range(0, len(origin), CHUNK):
            part = slice(i, i+CHUNK)
            me = mesh('Probe', origin[part])
            for name, kind, key, data in (('ray', 'FLOAT_VECTOR', 'vector', ray[part]), ('reach', 'FLOAT', 'value', reach[part])):
                me.attributes.new(name, kind, 'POINT').data.foreach_set(key, np.ascontiguousarray(data, 'f').ravel())
            old, self.probe.data = self.probe.data, me
            bpy.data.meshes.remove(old)
            layer = self.scene.view_layers[0]
            layer.update()
            done = self.probe.evaluated_get(layer.depsgraph).data.attributes
            for key, to in (('hit', out), ('side', facing)):
                hit = np.empty(len(me.vertices), 'f')
                done[key].data.foreach_get('value', hit)
                to[part] = hit
        return (out, facing) if side else out

    def visibility(self, origin, normal, reach, count):
        """Cosine-weighted openness, 1 in free space. One fixed spiral keeps
        neighbouring corners free of noise."""
        turn, self.turn = self.turn, False
        if turn: origin, normal = down(origin), down(normal)
        side = np.where((np.abs(normal[:, 2]) < .9)[:, None], np.array([[0, 0, 1]], 'f'), np.array([[1, 0, 0]], 'f'))
        u = np.cross(normal, side)
        u /= np.maximum(1e-9, np.linalg.norm(u, axis=1, keepdims=True))
        v = np.cross(normal, u)
        shade = np.zeros(len(origin), 'f')
        for i in range(count):
            r, a, z = np.sqrt((i+.42)/count), i*2.39996323, np.sqrt(1-(i+.42)/count)
            shade += np.maximum(0, 1-self.cast(origin, u*(np.cos(a)*r)+v*(np.sin(a)*r)+normal*z, reach)/reach)
        self.turn = turn
        return 1-shade/count

    def close(self):
        for ob in (self.target, self.probe):
            data = ob.data
            bpy.data.objects.remove(ob)
            bpy.data.meshes.remove(data)
        bpy.data.node_groups.remove(self.group)
        bpy.data.scenes.remove(self.scene)
