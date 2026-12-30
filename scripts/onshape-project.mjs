// A made-up document as Onshape's API would give it, for the tests of importing a whole one. It has two discs, one of them
// with its thickness from a Variable Studio, an assembly that turns, and one that uses it with whatever else there can be.
const cos = (d) => Math.cos((d * Math.PI) / 180), sin = (d) => Math.sin((d * Math.PI) / 180);
/** Onshape's matrix: turned about X by 180 if it's upside down, then about Z, then moved, in mm here and metres there. */
export const matrix = ([x, y, z], turn = 0, over = false) => { const s = over ? -1 : 1; return [cos(turn), -sin(turn) * s, 0, x / 1000, sin(turn), cos(turn) * s, 0, y / 1000, 0, 0, s, z / 1000, 0, 0, 0, 1]; };
const cs = (o, x = [1, 0, 0], z = [0, 0, 1]) => ({ origin: o.map((v) => v / 1000), xAxis: x, yAxis: [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]], zAxis: z });
const mate = (id, name, mateType, a, b, more = {}) => ({ id, featureType: 'mate', suppressed: false, featureData: { name, mateType, matedEntities: [a, b].map(([path, at]) => ({ matedOccurrence: path, matedCS: at })) }, ...more });
/** As the definition has a mate's limits: metres and radians, and only those that are set. */
const limited = (m, mateLimits) => ({ ...m, featureData: { ...m.featureData, mateLimits } });

/** The same Part Studio with a second disc beside the first. */
export function twoParts(text) {
  const a = JSON.parse(text), more = JSON.parse(text.replaceAll('"Fs"', '"Fs2"').replaceAll('\\"Fs\\"', '\\"Fs2\\"').replace('"Fe"', '"Fe2"').replace('"Round"', '"Round 2"').replace('"Disc"', '"Peg"')).features;
  more[0].entities[0].geometry.xCenter = 0.04;
  return JSON.stringify({ ...a, features: [...a.features, ...more] });
}

/** `T` are the ids of the tabs: Base, Arm, Sizes, Joint, Machine. `D` is the document's. */
export function project(D, T, other) {
  const [base, arm, , joint, machine] = T, top = { documentId: D, fullConfiguration: 'default', configuration: 'default', documentMicroversion: 'x' };
  const part = (id, name, elementId, more = {}) => ({ ...top, id, name, type: 'Part', elementId, partId: 'JHD', suppressed: false, ...more });
  const at = (path, transform, more = {}) => ({ path, transform, fixed: false, hidden: false, ...more });
  // Ids in Onshape have such characters in them.
  const jointParts = [part('Mb/+1', 'Plate <1>', base), part('Ma/+1', 'Lever <1>', arm)];
  const turning = limited(mate('Fturn', 'Hinge', 'REVOLUTE', [['Ma/+1'], cs([0, 0, 0], [cos(20), sin(20), 0])], [['Mb/+1'], cs([0, 0, 5])]), { limitAxialZMin: -Math.PI / 4, limitAxialZMax: Math.PI / 2 });
  return {
    variables: [{ variables: [
      { name: 'thick', type: 'LENGTH', value: null, expression: '#half * 2', description: '' },
      { name: 'half', type: 'LENGTH', value: '1.5 mm', expression: '1.5 mm', description: 'Half of it' },
    ] }],
    folders: { elements: [], folders: { btType: 'BTElementGroup-1458', groupName: '', groups: [{ btType: 'BTElementReference-2484', elementId: base }, { btType: 'BTElementGroup-1458', groupName: 'Moving', groups: [{ elementId: arm }, { elementId: joint }] }] } },
    [joint]: {
      assembly: { rootAssembly: { ...top, elementId: joint, instances: jointParts, features: [turning], occurrences: [at(['Mb/+1'], matrix([0, 0, 0]), { fixed: true }), at(['Ma/+1'], matrix([0, 0, 5], 30))] }, subAssemblies: [], parts: [] },
    },
    [machine]: {
      assembly: {
        rootAssembly: {
          ...top, elementId: machine,
          instances: [
            { ...top, id: 'S', name: 'Joint <1>', type: 'Assembly', elementId: joint, suppressed: false },
            { ...top, id: 'S2', name: 'Joint <2>', type: 'Assembly', elementId: joint, suppressed: false },
            { ...top, id: 'Gone', name: 'Old frame <1>', type: 'Assembly', elementId: 'z'.repeat(24), suppressed: false, status: 'DeletedElement' },
            part('B2', 'Plate <2>', base), part('B3', 'Plate <3>', base), part('A3', 'Lever <3>', arm), part('A4', 'Lever <4>', arm),
            part('L', 'Motor <1>', 'x'.repeat(24), { documentId: other, documentVersion: 'v' }), part('Q', 'Peg <1>', base, { partId: 'JHH' }), part('G', 'Ghost <1>', base, { partId: 'JHL' }), part('Off', 'Spare <1>', arm, { suppressed: true }), part('Std', 'M3 screw <1>', 'y'.repeat(24), { isStandardContent: true }),
          ],
          occurrences: [
            at(['S'], matrix([100, 0, 0], 90)), at(['S', 'Mb/+1'], matrix([100, 0, 0], 90), { fixed: true }), at(['S', 'Ma/+1'], matrix([100, 0, 5], 140)),
            at(['S2'], matrix([0, 200, 0])), at(['S2', 'Mb/+1'], matrix([0, 200, 0])), at(['S2', 'Ma/+1'], matrix([0, 200, 5], 30)), at(['Gone'], matrix([0, 0, 0])),
            at(['B2'], matrix([150, 0, 0])), at(['B3'], matrix([200, 0, 0])), at(['A3'], matrix([0, 50, 0]), { fixed: true }), at(['A4'], matrix([0, 50, 14], 20, true)), at(['L'], matrix([9, 9, 9])), at(['Q'], matrix([0, -80, 0])), at(['G'], matrix([0, 0, 90])), at(['Std'], matrix([1, 1, 1])),
          ],
          features: [
            mate('Ffast', 'Side by side', 'FASTENED', [['B2'], cs([0, 0, 5])], [['S', 'Mb/+1'], cs([0, -50, 5], [0, -1, 0])]),
            limited(mate('Fcyl', 'Slide and turn', 'CYLINDRICAL', [['A4'], cs([0, 0, 0], [1, 0, 0], [0, 0, -1])], [['A3'], cs([0, 0, 3])]), { limitZMin: -0.02, limitZMax: 0.03 }),
            { id: 'Fgroup', featureType: 'mateGroup', suppressed: false, featureData: { name: 'As one', occurrences: [{ occurrence: ['S2'] }] } },
            { id: 'Fgear', featureType: 'mateRelation', suppressed: false, featureData: { name: 'Geared', relationType: 'GEAR', relationRatio: 2, reverseDirection: false, mates: [{ featureId: 'Fturn', occurrence: ['S'] }, { featureId: 'Fcyl', occurrence: [] }] } },
            mate('Fground', 'To the origin', 'FASTENED', [[], cs([0, 0, 0])], [['A3'], cs([0, 0, 0])]),
            mate('Flink', 'Motor mount', 'FASTENED', [['L'], cs([0, 0, 0])], [['A3'], cs([0, 0, 0])]),
          ],
          patterns: [{ id: 'P', name: 'Row', type: 'LINEAR', suppressed: false, seedToPatternInstances: { B2: ['B3'] } }],
        },
        subAssemblies: [{ ...top, elementId: joint, instances: jointParts, features: [turning], patterns: [] }],
        // Only where its mate connector is says which of the two parts there it is.
        parts: [{ ...top, elementId: base, partId: 'JHH', bodyType: 'solid', mateConnectors: [{ featureId: 'c', mateConnectorCS: cs([40, 0, 5]) }] }],
      },
    },
  };
}
