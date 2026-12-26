"""Finishes the bodywork is drawn in. The names are the game's (src/rover)."""
from form import mat, M

def install():
    mat('shell', '8b877e', .0, .46, .10, wear=.34, bump=.12)
    mat('graphite', '33363a', .35, .50, .05, wear=.40, bump=.14)
    mat('seal', '0b0c0d', 0, .82)
    mat('frit', '08090a', 0, .22)
    mat('steel', '8a8c8e', .95, .34, wear=.4, bump=.1)
    mat('dark steel', '45484c', .9, .42, wear=.4, bump=.12)
    mat('rod', 'd8dadd', 1, .13)
    mat('deck', '3c3f43', .6, .56, wear=.6, bump=.2)
    mat('tread', '1b1b1b', 0, .80, wear=.7, bump=.3)
    mat('rim', '54575a', .7, .42, wear=.6, bump=.12)
    mat('rubber', '151616', 0, .7, wear=.4, bump=.2)
    mat('ochre', 'b9762a', .0, .48, .1, wear=.5, bump=.1)
    mat('print', 'd6d3ca', 0, .6)
    mat('stencil', '26282b', 0, .6)
    mat('lens', '10161a', .2, .08, .4)
    mat('lamp', 'eaf4ff', 0, .3, glow=14)
    mat('lamp back', 'eaf4ff', 0, .3, glow=2)
    mat('lamp warm', 'ffd9a0', 0, .3, glow=6)
    mat('lamp red', 'ff2412', 0, .3, glow=5)
    mat('lamp amber', 'ff8a1c', 0, .3, glow=5)
    mat('glass', '46525a', .0, .03)
    clear(M['glass'], (.80, .84, .86))


def clear(m, tint):
    """Thin sheet: lets light and shadow rays straight through, reflects by angle."""
    nt = m.node_tree
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    t, g, mix, f = (nt.nodes.new('ShaderNode'+k) for k in ('BsdfTransparent', 'BsdfGlossy', 'MixShader', 'Fresnel'))
    t.inputs[0].default_value = (*tint, 1)
    g.inputs['Roughness'].default_value = .02
    # a sheet, not a block of glass: seen from its back it must not mirror as if from inside one
    geo, ior = nt.nodes.new('ShaderNodeNewGeometry'), nt.nodes.new('ShaderNodeMath')
    ior.operation = 'MULTIPLY_ADD'
    ior.inputs[1].default_value, ior.inputs[2].default_value = 1/1.5-1.5, 1.5
    nt.links.new(geo.outputs['Backfacing'], ior.inputs[0])
    nt.links.new(ior.outputs[0], f.inputs[0])
    for a, b in ((f.outputs[0], mix.inputs[0]), (t.outputs[0], mix.inputs[1]), (g.outputs[0], mix.inputs[2]), (mix.outputs[0], out.inputs[0])):
        nt.links.new(a, b)
