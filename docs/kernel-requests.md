# What the app would like from the kernel

Notes for whoever works on `core_shape`. The app never changes the kernel, so anything it needs there is written here.

## Done

- **Drawings:** where each view went, and a section that misses the part left off with a note (0f5817e, 2026-12-23).
- **Offsets, shells and Extend:** a cut filled in, a boss left solid or a wrong length is now refused or right (9b8b6f7, 2026-12-24).
- **Lofts:** a guide's sharp corner splits the faces there, where it used to be meshed without end (ccb63ae, 2026-12-04).
- **Saved imports:** a built STEP import as bytes, taken up in place of reading the file (1457160, 2026-12-24).
- **Necks:** offsets and shells part a flared, lofted or extruded neck. One with a smooth wall that isn't round, such as
  an oval loft's, is still refused (fb1a547, 2026-12-24).

- **Lofts, hidden lines and sizes:** a loft from corners to a round section goes straight out and takes `start` for each
  section, hidden lines take about as long as a view without them (a gear's front view 21.5 s to 0.1 s in the app), a
  chamfer's round edge has its center, a hole's size follows a parameter and German sheets have a decimal comma
  (e96e614, 2026-12-26).
- **Exact places:** `faces_list` and `edges_list` give full precision, so a ring mated into its seat only touches it.
- **Overlaps, drawings, STEP and tools:** `overlap` tells touching from overlapping, drawings take faces and edges as
  points, draw threads, speak German and cut an assembly where its parts touch, STEP files have part names and colors, tools refuse unknown fields, and
  `parameter_set` takes several values (2026-12-25).
- **Gears, holes' numbers and drawings:** involute gears with `gears_list`, holes that keep their numbers when others go,
  umlauts in STEP files, true circles and arcs in drawings and their files, and sections that leave parts whole
  (f0d8ca9, 2026-12-26).
- **Distances and speed:** the exact least distance between parts, shells of filleted lofts, and quicker fillets and
  patterns: in the app a gearbox's rib fillet 3.6 s to 2.2 s and 60 gaps 1.7 s to 0.6 s (4ea8990, 2026-12-26).
- **Flat views, notes and room on a sheet:** sheet metal laid flat as a drawing's view, steps that say they changed
  nothing and which copies of a cut met nothing, views kept off boxes such as the parts list, holes' numbers in the order
  of their points, and very small gaps exactly (b6f9bc4, 2026-12-26).

## Rounding edges, asked for on 2026-12-26

Rounding is where the kernel is clearly behind OpenCASCADE: a 60 × 40 × 20 box with all 12 edges rounded by 3 takes 97 ms
as wasm in Node against 12.5 ms, on the same busy computer. Wanted: 15 ms or less for the box and a clear gain on real
housings, with the same checks, names and results.

## From a drill handle built in both programs, asked for on 2026-12-26

1. A shell or an offset after a fillet on a freeform fails ("an edge can't be followed onto the new surfaces"), where
   OpenCASCADE takes 0.17 s. The most important of these.
2. A feature that can't finish gives up with a reason after a bounded amount of work. One was seen working for over 10 minutes.
3. Fillets that fail by a hair ("only came within 2.1e-7 of them with 1024 stations").
4. Extruding up to a freeform, as a rib already can.
5. A failure is kept like a result while its inputs are the same, rather than worked out again.
6. Messages that say which edge or face they mean, and where.
7. Quicker edits on parts like it: 105 to 392 s now.

## Large imports

Items 1–7 here, written after the 110 MB Odysseus rover (273 solids, 2,218 parts) made the app unusable, are done in
CoreShape a71bb80 (2026-12-10). `document_open` keeps what the open document built for every feature that comes back
the same, `Document::delete` keeps the last 8 deleted features' results, `feature_add` takes an `id`, a rebuild where
nothing changed hashes nothing again (0.5 s to 0.03 s with the rover), `document_show` keeps each text's SHA-256,
measuring takes bounds without a fine mesh, and the old project is released before a new one builds. Reopening the rover
went from out of memory to 1.6 s. The app uses all of it: undo, redo and cancelling put features back under their ids,
and otherwise open the document in the instance that has it built.

What still builds everything, and what a later change could take on:

1. **A new instance has only its large imports built.** Since 1457160 (2026-12-24) a STEP import that makes new parts can
   be written out as bytes and offered to the next instance, which takes the rover from over 2 minutes to about 10 s
   (in Node). Every other feature is still built again after a reload, a crash or Stop, and so is an import that adds to
   or cuts other parts.
2. **`document_open` after `document_new` keeps nothing,** and a feature deleted more than 8 deletes ago is built again.

## Open, 2026-12-26

1. **Up to next ends on one face, extended.** A profile that meets two faces, as over a ridge, ends on the plane of the
   nearer one and hangs in the air beside it, without an error. It should follow every face it meets. Where part of the
   profile lies on the part it goes into, a new body also runs through that part.
2. **A fillet's smooth chain stops at a kink of a third of a degree,** as where a hand-drawn line all but touches a circle.

- **A projection of an edge that's in pieces.** Where an outline leaves a circle a little beside a quadrant, the end and the round
  side meet in a long arc and a 0.19 mm one, both named `{"between": ["f4:end", "f4:side.1"]}`. A `projected` entity from that is refused
  ("picks 2 edges, where a projection takes one"), and `ends` and `nth` don't help, as both are one chain. Wished for: pieces of
  one curve that meet end to end project as one arc (a whole circle when they close). Until then the app adds
  `{"near": midpoint, "tolerance": 0.45 of the way to the other piece}`.
- **Parts of a sketch everywhere:** done in efbce21, for sweep, helix, fill and sheet metal, and `curves` for a sweep's path. Not built, and not urgent: curves for thin walls and ribs.
- **Fillets one after the other as if at once:** done in 467626e, for the same radius. The wish was: Two edges that meet, rounded by 3 in one fillet, build. Rounded in two fillets, the second is refused
  ("a fillet of radius 3 doesn't fit on this edge"), as it runs on over the first one's round end, where a ball of the same radius just fits. The
  second should join the first and give the same solid as both at once, in either order.
- **Areas of flat faces come from their facets.** Asked for on 27 December 2026. A flat face with round corners reads 5343.8 mm² instead of 5345.06, and the end of a sweep 334.65
  where its profile has 335.92 (0.4 % low). A flat face's area can be had exactly from its outline.
- **A fillet's straight edge that ends in an already rounded corner** is refused ("a blended edge ending where 4 edges meet needs a corner blend"), though all the
  corner's edges in one fillet build. Same wish as the fillets one after the other.
- **Areas closed by the edges of the face a sketch is on** (Onshape's imprinting): done in c94a7fd. `sketch_arrangement` takes
  `"imprint": true` and marks such regions the same way, with `"face_only"` for the bare face, and every region pick takes
  `{"sketch": 40, "region": "r…", "imprint": true}`.
- **Those areas with the face as it is where they're picked:** built in d82ae08, as `"imprint": "here"` in a pick and `"edges_at"` in the context
  of `sketch_arrangement`. A shape added after a sketch, across its triangle, left the triangle in one piece.
- **Fillets on swept parts, faster** (2026-12-27): the headphone holder takes 4 to 5 s to build in WebAssembly, 72 % of it in fillets and most of that
  finding closest points on free-form faces. To the same last bit.
- **Volume and area apart from a rebuild** (2026-12-27), so that the shape can be shown first. They're 12 % of the time on that part.
- **A chamfer with two distances,** with a rule for which face has the first, a flip, and edges that go the other way round. Asked for on
  27 December 2026.
- **The other options of Onshape's fillet.** Asked for on 27 December 2026, in this order: two radii, full round, part of an edge, by width, conic and
  curvature, running over neighbouring edges, smooth corners.

## Areas cut by other sketches in the same plane

Agreed on 2026-12-27. The areas of a sketch are cut by its own curves and the face's edges. With another sketch on the same
face, whose lines are seen crossing them, the pieces between can't be picked. Wanted: `sketch_arrangement` with other sketches
that cut too, and features that can name such an area together with those sketches. Without them everything stays as it is.
The app gets a setting for whether such pieces can be clicked.

## A point on a spline

Asked for on 2026-12-27, for a part's edge beside a fillet whose radius changes. In 4e5f146, waiting for its full check.
After it: tangent where a line ends in the middle of a spline, normal, and the distance from a whole curve.

## Thicken beside a rounded edge

Found on 2026-12-27 on the trigger of the grip. Thickening a cylindrical face fails with "it folds over itself near u, v" as soon
as one face beside it is a fillet, whatever the thickness. With sharp edges it works.

## Where free-form surfaces meet, kept between visits

Asked for on 2026-12-27. Since 379fc69 the kernel remembers this while it runs, which halves an early edit of the grip or better.
Wanted: taking it out as bytes and handing it back in, as with saved steps, so that the first edit after a restart is quick too.
Done in ee34091 (`saved_answers`, `offer_saved_answers`, `answers_added`). In WebAssembly, with the steps handed in, the first edit of
the grip's feature 43 after a restart takes 13.9 s in place of 31.2 s, with 5.6 MB kept and the same mesh. Feature 81: 5.8 and 6.1 s.

## Breaking off a rebuild that's out of date

Asked for on 2026-12-27. When something is changed again while the last change is still being built, that building should end
within about 0.1 s. The change stays in the document, all steps finished by then are kept, and the next change builds from the
earliest step that's out of date, with the same result to the last bit as without a break. The native program would set the flag
from a second thread as the next request comes in. In the browser a worker hears nothing while it computes, so it isn't used there.

Done in the kernel's 7d5c332, and used by the desktop app since. On the grip a break takes 21 to 38 ms.

## Building only up to one feature after a change

Asked for on 2026-12-27, for previews in dialogs: `upto` on `feature_add`, `feature_edit` and `feature_delete`, so that a change
builds only as far as the feature the dialog is of, and the rest follows with the next call without it. On master since 2026-12-28 (9a3757d), described in
its docs/MCP.md under "Showing a change while a value is dragged". Used by the app since: a change made while
a feature is edited is built up to that feature, and the rest when the dialog closes. On the grip a new value for an early fillet takes
9 to 55 ms, where building everything took 12 to 15 s.

## Joining to a large free-form part

Asked for on 2026-12-28. A plain 10 mm extrude on the grip takes 0.05 s as a part of its own, 0.5 s added to the one shell it's
on, and 6.8 s added to both shells, though it's far from most of their faces. Found there on 2026-12-28: most of it isn't the seam between
the shells but exact volumes, worked out only to count the separate solids left. Fixed in c21f48e,
used by the app since: 15.4 to 11.0 s the first time and 8.5 to 4.3 s again, on one thread.

## Rebuilding only what a change affects

Asked for on 2026-12-28: a step after a change is kept when nothing it reads has changed, so that a variable that drives one body
doesn't rebuild the others. Results have to stay the same to the last bit.

Measured by the kernel session on 2026-12-28: the kernel already keeps nearly all such steps, so there's little left to gain here.
Building later steps while a dialog rests is done by the app. Faster single joins and cuts come next instead: e7a50a8 no longer
counts solids where nothing of two bodies met, and the grip's joining extrude takes 2.1 instead of 2.6 s of computing when repeated.

## Smooth rounding, offset, shell and loft

Asked for on 2026-12-28: the cases with free-form faces that are refused today. The kernel session makes a short list first.

## Splines that keep the points they were drawn through

Asked for on 2026-12-28: a list of parameters saved with a spline, counted from 0 with both ends, so that its points can be
dimensioned and dragged by the solver. Splines without the list stay as they are. Done in 6cde2e4 (`through_at`, `7.t1`), and used by
the app since: a drawn spline has the list, and one from before gets it when its sketch is opened.

Found while taking it on:
- Done in f24d97d: a new tangent threw the other points far off. A spline through (-30, 5), (-14, 18), (10, -22) and (28, 17), its end on a fixed line from
  there to (50, 17), then tangent to it: it comes back through (-91, 14), (119, -2), (-168, 4) and (28, 17). Nothing held those points, though
  a curve close to them fits. The app solved without the list first and then fitted the curve itself.
- Done in eac42d7 (`closed`), and used by the app since: a closed spline is held closed without a corner, on each point once.
- Still wanted: the two ends of an open spline held together by a constraint. `has_collapsed` in crates/sketch/src/solve.rs takes the way
  from its first to its last control point for its size, so `coincident` of `1.end` and `1.start` is refused as a conflict.
- Still wanted: a closed spline tangent at more than one of its points. The app moves the place where it closes to the point that's
  tangent, which does for one.

## An inside edge that ends at a smaller rounding

From the desk lamp's third build, 2026-12-29. An L of (0,0) (40,0) (40,10) (10,10) (10,40) (0,40), 20 high. The top edge of one inside wall is rounded
with 1.5 mm first, then the inside edge at (10,10) with 3 mm:

    extrude f2, fillet {"between": ["f2:end", "f2:side.3"]} radius 1.5, fillet {"between": ["f2:side.3", "f2:side.4"]} radius 3

The second is refused: "the wall where this edge ends, at (…), crosses the blend's way before the edge gets there". It builds with 1.5 and 3 the other
way round, and with 3 and 3 in either order. Wanted is that it builds in the order given. Until then the app says to round the inside
edge first. The same words also stand for a slight kink in a run of smooth edges, so the two can only be told apart by the faces at that place:
an error of its own for each would help.

## Smaller wishes from 2026-12-28

- Name the feature when a document is refused as it's opened.
- `find` at the place the last `rebuild` went to.
- A bound for the error of each face's area, where it's only approximate.

## A shell opened at a face that meets a wall

**Done** in 1f4c4a2 (Update 45). A few shells that came out wrong before are now refused.

Found by the kernel session on 2026-12-28 and confirmed here with e7a50a8: a 60 x 30 x 8 foot with an 8 x 30 x 50 upright on it, the
foot's top opened, wall 2. The upright's wall ends at z 10 instead of 8, so 104 mm³ are missing (12568 instead of 12672). The user
agreed the same day that it's corrected; that existing parts of this kind change doesn't matter to them.

## Overlap of rounded parts that lie in the same planes

Asked for on 28 December 2026. Two bars of the same thickness, each a slot shape with rounded ends and its outline
filleted by 1, lie across each other with their flat sides in the same planes, as an arm and a lamp's neck folded over it.
`interference` can't tell about them in 59 of 90 places tried ("near-degenerate input: torus and cylinder are tangent at a
point on their intersection", "a region of the torus crosses the other body but was not cut there"). The smallest:

- Bar A: on the plane with z = (0, -1, 0) and x = (1, 0, 0) the slot from (0, 0) to (0, 60) with radius 10, extruded from
  -4 by 8, and a fillet of 1 on `{"between": ["f2:end", "f2:side.1"]}` with `propagate`.
- Bar B: the same from (0, 0) to (0, 40) with radius 9, and both its outlines filleted by 1.
- B at (0, 0, 30), turned by 20° about Y.

Until it can, the app asks again with one of them 0.01 mm to either side, skew to everything, and takes the middle of the
two answers (`src/assembly/nudged.ts`). That told all 59, but costs two more questions for each such pair.

## Which side a distance is on, when a part's edge has moved

Found on 2026-12-28. A `distance` between two circles is taken as nested or apart by where they are as the solve begins
(`distance` in `system.rs`). A projected entity has already moved to the part's new place by then, while the sketch's own
curves are where they were saved. So the offset of a hole's rim, `concentric` plus `distance`, conflicts as soon as the
hole moves by more than the offset: rim radius 4 at x 40, copy radius 5, distance 1, and the hole at x 42.
Worse, a line changes sides without a word: saved at x 57, 3 from a part's edge at x 60, it's at 53 once the edge is at 50,
outside the part, where 47 is meant (at 62, 64 and 70 it's right). Wanted: the
side is read from the sketch as it was saved, with the projected entities still where they were then, and kept. It's the
same code for a point and a circle and a line and a circle. The app repairs circles when the sketch is
opened, which a sketch that's closed doesn't get.

## A hole at the centre of a round face or edge

Wished for on 2026-12-28. Clicking a boss's round face or rim drills at its centre, but the hole keeps the coordinates and stays
when the boss moves. Wanted: a position named by the round edge or face, as other features name theirs.

## Room for a spline to leave tangent to a line

Found on 2026-12-28. An open spline through n points has n control points, so once all of its points are held nothing is
left for the direction at an end. With an end tangent to a line and one point loose, that point has to take it all up:
through (14, 72.5), (19.68, 59.11), (33, 44), (43.28, 29.13), (50.53, 15.98) and (55, 0), with the first end tangent to a
vertical line, the third, fifth and both ends fixed, moving the second by 2.2 mm sends the fourth 7.5 mm the other way.
The app now lets the parameters of the three stretches next to that end give way, which keeps the
fourth where it is for moves from -9 to +2.5 mm. Beyond that it still goes along (1.6 mm at +4, 5.5 mm at +9).
Wanted: an open spline may have fewer `through_at` than control points, one less for each end with a tangent, as an
interpolating spline with end tangents has.

Done with 295e474 on 2026-12-29: one or two fewer `through_at` leave an end room to turn while all points stay. With one
fewer it's the end that has a tangent constraint, and if neither or both have one, the end the points settle least. The app
gives a spline one control point more for each end with a tangent, and takes it off again with the tangent. The control point
beside such an end keeps its distance in proportion to the way to the next point, so only its direction turns.

## A curve of another sketch, projected

Wished for on 2026-12-28. A projected entity's `from` names a part's edge or corner. Wanted: one that names a curve or point of
an earlier sketch too, as `{"sketch": 1, "entity": 5}`, that follows it when that sketch changes.
Done with b1caecd on 2026-12-29: Use brings such a curve in like an edge.

## Areas of a sketch where splines lie over each other

Found on 2026-12-28. With 29 projected edges of a bell's outside, where the slots at the back lie exactly over those at the
front, `sketch_arrangement` took 19.8 s and `sketch_solve` 1.4 s. With each curve there once (15) it's 0.7 s and 0.7 s.
The app now brings each in once, but a sketch can still come to have two equal splines, by copying or as two parts line up.

## Two ends where a line touches an arc

Done in cebfaf6: the solver puts such ends in one place. In the app since Update 51 (3a8c092).
Found on 2026-12-29. An arc's end held on a line, that line's end held on the arc, and the two tangent: both ends are the
one place where they touch, but the solver leaves them up to about 0.0001 mm apart. Each equation is met to 1e-9, and next
to a touch the curves part only with the square of the way, √(2 · radius · 1e-9). `sketch_arrangement` joins to 1e-7, so
the area is gone, and an extrude of it says "an open end". The smallest: arc 1 (Ø16, center (0, -2), from (0, 6) to (0.01, -10)),
lines 2 (0, 8)–(35, 8), 3 (35, 8)–(35, -10) and 4 (35, -10)–(0, -8), with `coincident` 2.start 1.start, 3.start 2.end,
4.start 3.end, **4.end 1** and **1.end 4**, `tangent` 2 1 and 4 1, `horizontal` 2 and `diameter` 1 = 16: solved, 4.end and
1.end are 6.0e-5 apart and there's no region. With `coincident` 4.end 1.end in place of the bold two they're one point.
The app now says it that way as a sketch is trimmed, changed or opened (`src/sketch/touching.ts`). A sketch from before that
isn't opened stays open. Wanted: the solver puts such ends in one place, or an arrangement takes ends as joined that
constraints hold together.

## A chamfer with two distances that runs on past the face beside it

Wished for on 2026-12-30. `"overflow": "move"` isn't taken together with `distance2`. A ledge 3 wide before a wall, and a chamfer
in the corner 2 up the wall and 4 along the ledge: Onshape keeps the slope and lets the ledge's front face grow up to it.

## A fillet along an edge that's neither straight nor round

Wished for on 2026-12-30. The rim a chamfer leaves on an elliptical edge is a spline, and a fillet on it is refused as
"straight and circular edges only".

The two-distance chamfer: done in 08b61ba, in the app as "Run on past edges".

## A round in the inner corner round a stepped rib

Done in 6ad310c: it builds, on the made-up cases and on the real part.

Found on 2026-12-30. A rib whose outline has a step with slanted flanks stands on a plate, and a fillet of 8 goes round its foot
on that side. The flanks are shorter than 8. The straight walls before and after the step build, and the slanted flank and the
step's front are refused: "came out reaching past the part itself", alone and together. Onshape builds it.

The user said yes to the fillet along a chamfered rim on 2026-12-30, after the stepped rib. Made-up cases: `5c-round-wider-than-its-faces.json`,
and `5d-steeper-chamfer-refused.json`, where the 1 mm chamfer before it is refused on a steeper face.

The first step is in with be49d4a (2026-12-31), up to 2 mm on the real part: the import, its rules, 121 saved Part Studios and the suites are as before.

Decided on 2026-12-31: only the kink in the chamfer is evened out, which makes the small radii build on the real part. The full one
is for later: it needs curved neighbours moved aside too, which nobody has tried.

## Shells that come out wrong without a word

Asked for on 2026-12-31, after the kink in the chamfer. The kernel's KNOWN_LIMITS.md names them: walls too thick beside rounded edges,
parts with free-form faces or tori that aren't checked for it, and corners that only just cross. Wanted: right, or refused with a reason.

Done in bc21f06 (2026-12-31), except near free-form faces, where a wall can't be proven wrong this way. The import and the 121 saved Part Studios are as
before. A few shells beside round and leaning faces still have slivers up to 6 % too thick; both are in KNOWN_LIMITS.md.

## Fillets that roll past what's in their way

Asked for on 2026-12-31. Blends are a swept tool and a Boolean, so every obstacle beside an edge needs a rule of its own. Wanted, only where all of those
refuse: follow the ball along the edge, on over smooth neighbours and along the edge in its way where there's none, then trim and check as always. The idea
is OpenCASCADE's, told to the kernel's session in our own words; its code is LGPL and mustn't be copied.

Done on the way, in 7081715 (2026-12-31): a chain that comes back to a face in another place, such as all edges on the inner side of a fork's arm, and the edges
round a rib's side rounded together, the slanted one too. The import, the 121 saved Part Studios and the made-up cases are as before.

In with 958e48d (2026-12-31): 32 of 101 refused chains build, 17 of them by no other way before. Constant radius, no corners of several picked chains. The import, the
121 saved Part Studios and the made-up cases are as before, and the 4 mm round on the real connector is still refused from 2.5 mm up.

## Faster fillets on free-form faces, asked for on 2026-12-31

After the ball fallback. The ball's two contacts are followed from station to station by Newton on their four chart
coordinates, with one full nearest-point search at the end as proof, in place of full searches at every step. A loft with
both rims rounded takes about 216 ms against about 17 in OpenCASCADE, which is as quick at our own 1.5e-7. The fit, the
checks and the names stay; the last decimals of fitted fillets may change, and nothing that builds today may be refused.

Measured on 2026-12-31 (busy PC, so rough): a nearest point on a 20 x 20 cubic patch takes about 10 us by the full search and 0.8 us by `foot_from`, which
starts at the last place; Truck takes about 5, SISL 11 and GoTools 22 that way. The rolling ball only uses the full search. About 1e-11 beside a knot
line the full search runs out of its budget: 80 to 130 us, and its distance is a lower bound, up to 1.4e-4 too small there. Told to the kernel's session.

The plan (2026-12-31), after a profile: searches from the last place with one full search as proof, solved stations kept when a fit doubles, and the whole patch built
and checked only once its two sides fit. Expected 1.5 to 2 times faster, cold: the loft with both rims 215 to about 140 ms. The four chart unknowns are left out, as the
first step gets most of their gain.

The 4 mm round on the connectors' slot edge (5c, "Fillet 6") is for later, decided by the user on 2026-12-31: the edge stays sharp for now, and speed comes first. Tried
and not enough: evening out the chamfer's kink (up to 2 mm), the ball fallback (refused from 2.5 mm). Left to try: moving the neighbours aside, curved ones too; the
trial is on the kernel's local branch work/wide-round-trial.

## Areas of sketches in a long history, asked for on 2026-12-31

Before the faster fillets. A first opening of a Part Studio with 123 features takes about 16 s, of which building it is 1 s: nearly all the rest is some 180
questions about its sketches, one after another. `sketch_arrangement` takes 0.5 ms without a context, about 40 with one, 57 with `imprint` and 180 with `edges_at`
at the end (busy PC, middle values), the second time as well. Each goes through all the steps' keys again, once more for `edges_at`, and works out the picks of
every edge of the part for the few round one face. Wanted: what's held at a place in the history kept while nothing changes, and picks only for the edges asked
for. The answers stay the same to the letter, as documents keep the ids in them.

Done in 5f7ee5f (2026-12-31): the steps' keys are kept while features and variables stay as they are, and picks are worked out only for the edges asked for. A
question takes 1 to 8 ms, and first openings went from 16.1, 13.7 and 6.7 s to 3.8, 5.8 and 2.1 (123, 159 and 73 features). The first question after a change still
works all the keys out once, 50 to 110 ms in the largest. The import, the 121 saved Part Studios and the made-up cases are as before.

7c65d8c (2026-12-31): a face whose boundary crosses itself is told from the boundary, no longer by meshing it eight times, finer each time. One fillet in the
159-feature Part Studio took 1.6 s for that and takes 0.19 now. The import, the 121 saved Part Studios and the made-up cases are as before.

Faster fillets on free-form faces: done in 41760c4, 3ffd0da and a6031f6 (2026-12-31). About 15 to 20 % less time on average, a grip about half, loft rims about a third;
refusals beside free-form faces take about a quarter longer, as they're tried again the old way. Volumes move by 2.1e-11 of the part's size cubed at most. The
import, the 121 saved Part Studios and the made-up cases are as before.

92b1fa7 (2026-12-31): face keys, edge chains and names are kept for the last four states of the part, so an area question with `edges_at` takes about 2 ms in the largest
Part Studios where it took 5 to 8. The import, the 121 saved Part Studios and the made-up cases are as before.

Refused fillets and chamfers, one kind at a time (2026-12-31): 8cdadb4 (an end that settles smoothly onto the face across), 704ff2e (the edge round a tangential
inlet), 394e968 (all edges round a tooth's tip with seams beside it). Wrong shapes corrected: 98193d1 (a blend stopped at the seam of a wall in pieces and took off too
little), a1a2aed (a wide blend on one tooth cut into the next; deeper than the gap it's refused now). The import and the 121 saved Part Studios are as before.

1db8e4e (2027-01-01): all the edges round a rib's side can be filleted, also where its slope meets the floor or wall at a slant or it's flush with its plate at one end,
and pockets with leaning walls with only some of the mouth's edges picked. The import and the 121 saved Part Studios are as before.

Speed, all with the same results (2027-01-01): 4f7cce0 and 38d5c56 (free-form faces: filling them, making splines and patches), d1ef101 (the reason of a failed Boolean),
becc4a6 (how far a part reaches), b1ef652 (names of faces and edges), 3e5ee0c (a blend whose neighbours give way isn't made twice), c43beac (joining and cutting). With
them e1ec99e: two edges at a corner whose rounds start out tangent, with the third edge sharp. The import and the 121 saved Part Studios are as before.
Left as they are: the closed-part check (filling is only about 7 ms of a loft's rims by now) and the check that volumes add up (work/f39).

Refused fillets (2027-01-01): 769af18 (rims that go nearly all the way round, with the edges at the gap), fec5957 (leaning edges of a lofted block with twisted walls),
ecad6b3 (a fillet that ends on two faces). 3c32e93 mends measuring a part, which could hang where a very short piece of an edge crosses a knot line of its face. The
import and the 121 saved Part Studios are as before.

76797fa (2027-01-01): fillets can meet at a corner where the two halves of a round or tapered wall meet too. Only what was refused builds now; the import and the
121 saved Part Studios are as before.

Agreed with the user on 2027-01-01, in this order: the pieces of a sweep sewn together where their ends match instead of joined by a Boolean (8.2 ms, of which 6.9 are the
Boolean), simple fillets built directly in steps (box with 12 edges 18 ms, housing 15), and the second meshing of a free-form fillet saved if both use the same settings.
The checks stay as they are.

Done on 2027-01-01: 7a69c9d (a sweep along lines and arcs is sewn: 8 to about 2.8 ms, same to the last bit), 6a2666c (a fillet fades out at a corner where only one side's
foot is rounded, only where it was refused, as the user chose) and 7dec39a (fillets on straight edges between flat faces are built in place: the box with 12 edges 18 to
about 3.3 ms). Where the next wall turns off by less than about 18 degrees such a fillet now runs out all the way instead of leaving a tiny ledge. The user's three large
Part Studios gain nothing measurable from it. Round edges (step 2) and the second meshing wait for the user's word.

**A face `faces_list` names is refused as an extrude's end** (found 1 Jan 2027 on 7dec39a, not passed on yet; the importer works around it). f2 a 20 x 20 x 20 block,
f4 a rod of radius 3 ending inside it at z = 10, f5 subtracts f4 from f2 with `keep_tools: true`. `faces_list` then gives `f4:end~0` on the block and `f4:end~1` on the rod. An extrude
with `end: {type: "up_to_face", face: "f4:end~1"}` is refused ("a piece of the end face of feature 4 no longer exists in the model: pick it again"), while `f4:end~0` works.
