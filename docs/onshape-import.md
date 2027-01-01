# Import from Onshape: what's there, and the plan for the next step

The rule for all of it: an Onshape account has few API calls (2,500 a year per user on Free and Standard), so whatever
one call for a whole Part Studio can give is never fetched step by step.

**Doc** marks what Onshape's public documentation says (<https://onshape-public.github.io/docs/>, read on 2026-12-30).
**Guess** marks what it doesn't say, or what's only known from elsewhere. Feature lists and a list of tabs have come from real calls since 2026-12-30;
nothing else here has been tried.

## What's there

`desktop/onshape.mjs` makes every request, in the main process. It knows these, and those of a whole document below:

| For | Request | Calls |
|---|---|---|
| A document's tabs | `GET /api/v10/documents/d/{did}/{wvm}/{wvmid}/elements` | 1 |
| A Part Studio's features | `GET /api/v9/partstudios/d/{did}/{wvm}/{wvmid}/e/{eid}/features?rollbackBarIndex=-1&includeGeometryIds=true&noSketchGeometry=false` | 1 |

- It counts each request before it's sent, in `onshape/calls.json` in the app's user data. Onshape counts only those it
  answers with 2xx or 3xx (**Doc**), so the app's count is never the lower of the two for what the app sent. Calls made
  with the same keys by other programs aren't in it.
- No header says what's left of the year. `X-Rate-Limit-Remaining` is for one endpoint within a time window of unknown
  length (**Doc**). When the year is used up the answer is 402 (**Doc**).
- Requests carry a signature and not the secret, as described under *API Keys, Request signature* (**Doc**). Keys are
  only valid on the address they were made on, `cad.onshape.com` or the company's own (**Doc**).
- Redirects aren't followed at all: each would be one more call, as 3xx counts (**Doc**).
- Answers are kept in `onshape/answers`, the raw one beside a note of what it is and when it came.
- Not handled: the configuration in an address. The features come as in the default one.

Onshape's terms forbid using the API to gather data from public documents by automated means (**Doc**, *API Limits*). It's
for the person's own documents.

## (a) Finding the edges and faces that Onshape names

Three sources, in the order to use them.

1. **The history in the query, no call.** `src/onshape/query.ts` already unpacks it: "the edge at the end of this extrude,
   from that sketch line". It's independent of ids and is right wherever it can be followed.
2. **`GET …/partstudios/…/e/{eid}/bodydetails`, 1 call for the whole Part Studio.** The bodies with their faces, edges and
   vertices, each with an id. **Doc**: these ids are what goes into `deterministicIds`. **Doc** (changelog, 1.186): from v9
   on, the features' queries come with their `deterministicIds`. So a pick is an id, the id has a shape and a place, and
   the edge or face of ours in the same place is the one.
   - **Guess**: that it gives curve and surface types with their numbers (axis, radius, end points), in meters.
   - **Guess, and the one that decides most**: which state the ids in the feature list are for. An edge that was filleted
     isn't in the finished model, so its id can't be in `bodydetails` at the end of the list.
   - **Doc**: ids can change with every change of the model. All calls for one Part Studio have to be for the same state, so
     the panel's *Finished shapes* asks for the microversion that the features' answer names (`sourceMicroversion`).
   - **Doc** (OpenAPI, read 2026-12-30): `m` is allowed there; each edge has start, end, middle and quarter point and length, each
     face area, box, surface and loops. The units aren't stated. Calls answered with 4xx or 5xx don't count.
3. **`POST …/partstudios/…/e/{eid}/featurescript`, 1 call for the whole Part Studio.** One function that goes through all the
   feature ids and gives, for each, the faces it made: `transientQueriesToStrings(evaluateQuery(context, qCreatedBy(…)))`.
   With that a filleted edge can be worked out: the fillet's face lies between two faces that are still there, and the edge
   was between those two. **Doc**: the endpoint, that it takes a function, those three functions and `rollbackBarIndex`.
   - **Guess**: that one function may loop over all features and return a map, without running into a time limit.
   - **Guess**: that a key with read access may do it. **Doc** says that POST typically needs write access.
   - **Guess**: that it works on a version. The documentation only shows it on a workspace.

Asking for `bodydetails` once for each step, rolled back to it, would answer everything, but costs one call for each
feature. It's the last resort, for single features, and only with the person's yes to the number.

**To build**: match by history first. Otherwise take the id's geometry and look in our model, at that step, for the edge or
face of the same kind in the same place within 1 µm. None or several means that it's left for picking again, as now.

## (b) Comparing each part with the original

`GET …/partstudios/…/e/{eid}/massproperties`, 1 call. **Doc**: for each body volume, area (`periphery`), centroid and inertia,
the values each with a lower and upper bound. Its example puts all bodies together under `-all-`.

- **Guess**: `massAsGroup=false` gives each part by itself, under the ids that `bodydetails` has too.
- **Guess**: meters, square meters and so on. The example's numbers fit.
- **Guess**: volume and area come for parts without a material too.

Volume, area and centroid within Onshape's own bounds, together with the number of faces from `bodydetails`, is a strong sign that a
part is the same. Mirrored parts have the same volume, which the centroid and inertia tell apart unless the part is
symmetric. A tight bounding box takes the FeatureScript call (**Doc**: `evBox3d` with `tight`; the plain
bounding box endpoint is only approximate), and can go into the same function as (a) 3.

## (c) Exact shapes for what can't be rebuilt

| Way | Requests | Calls |
|---|---|---|
| STEP of the whole Part Studio | `POST …/partstudios/…/e/{eid}/export/step` with `storeInDocument: false`, `GET /translations/{id}` until it's done, `GET /documents/d/{did}/externaldata/{fid}` | 3, and 1 for each time it isn't done yet |
| Parasolid of the whole Part Studio | `GET …/partstudios/…/e/{eid}/parasolid`, then where it redirects to | 2 |

Both ways are **Doc**, and so is that the redirect has to be signed anew. The full address of the Part Studio's Parasolid endpoint is a **Guess**: only the one for
a part is shown. STEP is the one to take, as the app reads STEP and has no reader for Parasolid. To keep it at 3, the first look comes after 30 s and any further one is
announced as a call. A webhook would save the looking, but needs a server.

- **Guess**: that a key with read access may start an export that isn't stored in the document.
- **Guess**: that the parts in the file have the names they have in Onshape, to tell which is which.
- The export is the finished model. A loft in the middle of the history can't be had alone. So a part with a step that can't be rebuilt
  comes in whole from the STEP file, with its rebuilt steps beside it, suppressed.
- **Guess**: `bodydetails` can give splined surfaces exactly. If so, one missing face could be had without an export.

## (d) Assemblies with their mates

There now: `src/onshape/bring.ts` puts a whole document together from what's saved, with no call, as often as wanted. `assembly.ts` converts
an assembly, `place.ts` a mate, `parts.ts` finds the parts and `variables.ts` reads Variable Studios. It's
tested with made-up answers (`scripts/onshape-project.mjs`). Six real assemblies have come since 2026-12-30, with fastened, revolute, slider and
cylindrical mates and groups. Every part that was placed is where Onshape has it, before and after solving.

`GET /assemblies/d/{did}/{wvm}/{wvmid}/e/{eid}?includeMateFeatures=true&includeMateConnectors=true&includeNonSolids=true&excludeSuppressed=false`,
1 call for an assembly.

- **Doc**: `rootAssembly` with `instances`, `occurrences`, `features` and `patterns`, `subAssemblies` with the same but no occurrences, and `parts`
  with their mate connectors. An occurrence has the way down to it and its place as a 4 × 4 matrix, a row after another, in meters, always from
  the top assembly. Ids have `/` and `+` in them.
- **Doc**: the types of mates: fastened, slider, cylindrical, revolute, pin slot, planar, ball, parallel. Others are named and left out.
- **Seen**: a mate's `matedEntities` have `matedOccurrence` and `matedCS`, a coordinate system in that part's own coordinates, and the two have Z the
  same way. Groups are `mateGroup`.
- **Guess**, as none of the six has any: an empty occurrence is the assembly's origin. Relations are `mateRelation` with `relationType`,
  `relationRatio` and `relationLength`; which way round the ratio goes isn't known, so it's said as something to check.
- **Seen**: a mate's limits are in the definition, as `featureData.mateLimits`: `limitZMin` and `limitZMax` in meters, `{}` where there are none. So
  its feature list isn't fetched. Travel is where the first of its two parts is, along the second one's Z. **Guess**: a turn's are called
  `limitAxialZMin` and `limitAxialZMax`, in radians, and count the same way. If only the other way has it within its limits, that's taken, and
  if both do, it's said as something to check.
- **Seen**: whether a part inside a subassembly is fixed is only told by that assembly's own answer.
- **Seen**: an instance of a tab that has since been deleted has `status` `DeletedElement`. There's nothing of it in the answer, so it's named.
- **Seen**: a group can have a single subassembly in it, which holds all that's in there together. It comes over as one piece. All its parts can be
  off from where its own occurrence is, by the same.
- **Doc**: a part of another document has another `documentId`, and one of Onshape's own `isStandardContent`. Both are named and left out.
- **Guess**: a derived part is a feature `importDerived`. None has been seen. It's the Part Studio's converter that has to do it.

A mate here is on a face or an edge, and Onshape's has only its coordinate system. So a place is looked for that says the same, and the offsets,
the flip and the limits are worked out from where the parts are: nothing moves. Each is tried with the solver, alone and then together, and one
that can't hold is left out or suppressed, and named. A fastened mate without such a place becomes a group.

### Which part is meant

Onshape names a part by an id such as `JHD`, and here it goes by the feature that made it. The converter gives `bodies`, by Onshape's id the
kernel's name, for those it's certain of. For the others `parts.ts` goes by:

- picks of whole parts in the feature list, which say which feature made them;
- **Seen**: the ids themselves. After the first letter comes a count, one digit after `J` and two after `R` and `S`, the lowest first, in the
  digits of base 64. It goes up from feature to feature: so it did for all parts picked in 19 Part Studios, but for one that was split. What's
  left is the part's number among those of one feature, `D`, `H`, `L` and so on. Where as many features make parts as there are counts, it's told
  which made which. **Seen**: a cut that
  leaves a part in pieces gives them new ids too, which count from the cut. So with a cut in between it's only a guess, and said as one.
  It also tells which feature a missing part waits for. Of several parts of one feature it isn't told which is which, so they're
  only placed if they're all put in the same place, or if something else tells them apart;
- a single part in a Part Studio that came over whole, and where the mates are. A guess never goes against the ids.

What none of these tells isn't placed, and is named. `GET /partstudios/…/bodydetails` would settle it, at 1 call for each Part Studio.

## Calls for a Part Studio, all in all

| | Calls |
|---|---|
| Rebuild (there now) | 1 |
| and find its edges and faces | 1 or 2 more |
| and compare it | 1 more |
| and exact shapes, only if something can't be rebuilt | 3 more |
| **Most** | **7** |

An assembly takes 1, and the first of these for each Part Studio in it.

## A whole document

The panel lists what there is to fetch with a call each, and one click fetches what isn't saved. **Seen** marks what a real answer has shown.

| | Calls |
|---|---|
| The list of tabs | 1 |
| Each Part Studio, `…/features` | n |
| Each Variable Studio, `…/variables` | v |
| Each assembly, its definition | m |
| The tabs' folders, `…/contents`, if ticked | 1 |

So 1 + n + v + m, and 1 more with the folders, less what's saved. Variables and assemblies are asked for before the Part Studios.
It stops at the first refusal, and what was refused goes last the next time. With fewer calls left for the day it offers as many as fit.

- **Seen**: the list has `elementType` PARTSTUDIO, ASSEMBLY, VARIABLESTUDIO, BILLOFMATERIALS, BLOB (uploaded files, with `filename`) and APPLICATION
  (a drawing has `dataType` `onshape-app/drawing`). It has no folders. **Guess**: that it's in the order of the tab bar.
- **Seen**: a Part Studio can use variables that none of its features assigns, in a feature Onshape has no fault with, and nothing in its answer says
  where they're from: `imports` only has the standard library. In a project with Variable Studios about half the Part Studios did. So those are
  needed, and which one a variable is from is told by its name.
- **Seen**: `GET /variables/d/{did}/{wv}/{wvid}/e/{eid}/variables` gives a list of `{variableStudioReference, variables: [{name, type, value, expression,
  description}]}`, for a workspace or a version but not for a point in the history. `value` is always text, such as
  `0.01 meter`, also where the expression depends on another variable. **Guess**: that it can be missing.
- **Doc**: `GET /documents/d/{did}/{wvm}/{wvmid}/contents` gives `folders` as groups in groups. **Guess**: what a tab in one is called there. So whatever says a tab's id
  counts as that tab, and whatever holds a list as a folder. It's fetched with the rest, last, so that if it fails nothing else is missing.
- Uploaded files are downloaded by the person and opened here. Drawings can't come over, and bills of materials follow from the assemblies.

## What the names and sizes in a features answer tell

All **Seen**, in the twenty Part Studios of one project. Each has a check in `scripts/onshape-rules.mjs`, unless it says otherwise.

- `startOffsetDistance` counts along the sketch's normal, whichever way the extrude goes. Only `startOffsetOppositeDirection` turns it round.
- `halfSpace0` of a distance is the side of its first line that the second thing is on, and `halfSpace1` the other way about. It tells what's
  meant when the line has moved since the sketch was drawn.
- One pick with several ids is several areas next to each other, with the named outline round them all: something drawn later cut it up.
- Each curve round a picked area has 1 or -1, the way it's walked with the area on its left. Where not all of them are found, that still
  tells which side is meant.
- A loft's wall is named by its own curve in the first section and the two beside it, with all curves of the second section. An edge between
  two walls has just their two. So the wall is the one in the middle.
- Inside a shell, `TRUE_DEPENDENCY` has the face it was offset from, which tells one end from the other.
- "Edge points" are features in `subFeatures`, referred to by `qCreatedBy(id + "…", EntityType.VERTEX)`. They're always halfway.
- `qUniqueVertices` of a sketch comes with as many ids as it has places, which tells whether it's its points, its middles or both.
- A hole's `locationSignatures` have its places and directions, but from when it was last looked at: the directions hold, the places may be old. No check.
- `BLEND_EDGE` names the fillet or chamfer that made an edge and nothing else. Which of its edges is meant isn't told. No check.

## Trying the guesses: one document, at most 20 calls

The document is made for this, small and the person's own: a box from a sketch with a fillet on one edge, a hole, a shell and a loft, two
parts, and an assembly with a revolute mate with limits. A **version** is made of it by hand, so that every answer is for one state
and is never fetched twice. The keys have only read access. Each answer is saved and becomes a test.

| # | Call | What it settles |
|---|---|---|
| 1 | tabs | the signature; the form of the list |
| 2 | features | the form of v9; whether old picks have ids |
| 3 | `bodydetails` | whether those ids are in it; units; what's said of curves and surfaces |
| 4 | `massproperties` with `massAsGroup=false` | parts by themselves; units; parts without a material |
| 5, 6 | `featurescript`, all features at once | read access; versions; the form of the answer. The second is for a mistake in the function |
| 7 | `bodydetails` rolled back to before the fillet | whether it can be, and whether the fillet's id is in it |
| 8 to 11 | STEP export, up to two looks, download | read access; names; time |
| 12, 13 | assembly definition and features | mates, limits, subassemblies |

That's 13, with 7 spare. If 1 fails with 401, the signature is wrong and nothing else is tried: a refused call doesn't count at Onshape
(**Doc**). If 5 or 8 is refused for the lack of write access, the person decides whether to make a key that has it.

`desktop/onshape.mjs` would need each of these in its list, and POST for exactly two of them. The STEP file isn't JSON, so
that answer has to be kept as it comes.

## What the finished shapes tell

`GET /partstudios/…/bodydetails`, 1 call, asked for at the features' own `sourceMicroversion`. All **Seen**, in two Part Studios. The import uses
a saved answer (`src/onshape/finished.ts`) and works without one. `src/onshape/compare.ts` compares what was built with it, face by face.

- Sizes are in metres. Bodies, faces, edges and corners have the ids the features' picks use, so a pick that's still there says where it is.
  One gets a new number when a later feature changes it.
- Things numbered by one step are of one feature. Where most of them are here says which.
- An edge that's picked for a fillet and still there at the end wasn't rounded: Onshape passes over smooth edges.
- What a fillet or an equal chamfer took off is told by the face it left. It's taken only if there are just as many as are missing.
- A plane along a line, at no angle and without a second pick, is level with the x axis. Seen once: a sketch on it and the finished part both say so.
- A hole that starts at a part starts on the face its sketch is on, also where a narrower one is there already.
- A round wall is kept by the point of its middle line that it was swept to. Where only the feature that made an extrude's end corner is told,
  that says which of its corners it is. The import still says to check it.
- With them the import says, part by part, which came out the same and which differ, those first (`saidOf` in `compare.ts`). The earliest feature it names is
  the first that a face that isn't matched is from. A later one may be what changed that face.
- A fillet or an equal chamfer that reaches past a neighbouring edge keeps its shape, and that edge gives way (`"overflow": "move"`). Where the engine
  refuses that, it's made with the edge left alone, and that's said, unless the part came out the same.
- A part that came out the same settles which side of its chamfers has the first distance, so that isn't asked about any more.

## Told by the names alone

- A corner whose wall has become part of another is where its curves meet in the sketch, or right above. That also tells the ends
  of a block just as high as what it's joined to, whose end never had a face of its own here: a plain extrude starts where it's drawn, so its start is there and its end
  is what else is above.
- An edge between two faces may be given with three or more, where one of the two was made of several.
- A fillet's own edges and corners have no more of a name than the fillet. Of its edges, the one in the sketch's plane is round a picked area. Of its corners, an extrude
  never goes to one in the plane it starts in.
- Where two rounds use up an end between them, Onshape has a corner or an end there and here it's halfway along one round face.
- Two circles of one size that lie over each other are given a distance on the side they're measured on, which is how far apart their middles are.
- Onshape draws a sketch at the sizes it had last. Copies in a pattern are held where they belong from the solved first one: turned about the pattern's middle or
  shifted, as they were drawn to it. They don't follow the first when it's changed here later. A pattern whose own spacing or angle has changed since isn't noticed.
- The solver stops within about 1e-11 mm and its answer is rounded to 12 digits. At a line that touches a circle that's enough for an edge 1e-5 mm long in the part, so a
  line held only by touching a circle at each end is put on their common tangent exactly, and a point held to a linked one exactly there. Nothing moves by more than 1e-6 mm.
- What Onshape's answer gives the state ERROR makes nothing there, so it's suppressed here and that's said. A sketch with an error is still drawn, and so are those with a
  warning.
- A mirrored or repeated part stays a part of its own where it touches the one it's of, as in Onshape (`"mode": "new_body"`). What's to be joined or
  taken away is a step of its own after it.
- What trimming leaves of a construction arc isn't counted when a sketch's points are numbered.
- Each different id of a pick is one thing. Several names with one id are names of the same thing, and one name with several ids is of as many
  things. So picks tell each other apart: what one certainly is, another isn't (`apart.ts`). A pick without an id is one Onshape can't find itself.
- An edge between two faces that run on into each other is passed over by a fillet or chamfer there, and isn't missing.
- An edge that a later cut made longer is numbered by that cut, as is one it made shorter, and is still between its first two faces.
- A face that's only told from its other pieces by a number (`~1`) may not do as an extrude's end in the kernel. Another level with it is taken, and that's said.
- What has an error in Onshape and can't be made here counts as done, as it makes nothing there either. So does a sketch whose plane is gone there.
- A measured variable is the least distance between two corners, straight edges or whole circles round one axis (`least.ts`), as a number that
  doesn't follow the model. `ORDER` in a name tells edges apart that fit the same faces, by an order that isn't known, so the nearest is taken and it says to check.

## In the background

An import runs in kernels of its own (`src/onshape/job.ts`), with the panel closed and a card in the corner that says how far it is.
Tabs get their ids early and are added at the end, all at once (`addMade` in `src/store/tabs.ts`), so nothing of it is in the document
if it's stopped or the page goes away, and nothing that's drawn meanwhile is overwritten. The shared variables are added right before
the tabs, and wait for an open sketch or dialog. No tab is opened by itself: the card offers it. Empty tabs give way only if they're
still empty by then, and the one on show only once the import is opened.

## Folders, before it's brought in

`src/onshape/places.ts` and `src/ui/OnshapeFolders.tsx`: the panel shows the tabs in their folders, as in Onshape where that answer is saved. They can be
dragged, put into a new folder together, renamed (F2) and taken out again. It's kept per Onshape document in localStorage
(`schmishape.onshape-folders`), so importing it again puts everything in the same places. It changes nothing in Onshape and takes no calls.

## On several cores

`src/engine/lanes.ts`: Part Studios are built side by side, those that take longest first, each lane with a kernel of its own: as many as the setting for
cores says, or half the cores and at most 6. One Part Studio is still built step by step, so the longest one sets how long the whole import takes. Results
are put together in the document's order, so they're the same however many cores there are.

## Quick to open afterwards

`src/documents/ready.ts`: once it's in, each tab is built once in the background and what opening it takes is kept: its shape (`store/last.ts`), its slow
steps (`engine/steps.ts`), its parts for assemblies (`assembly/kept.ts`), its picture, and what the kernel said of its sketches (`sketch/answers.ts`). The
last made the largest difference: a Part Studio with dozens of sketches asked for its areas one after another as it opened. Answers are found by exactly what
was asked and all that follows from, and only by the same build of the app; they're looked for only while a document opens.

## Single Part Studios, and what stays marked

One Part Studio imported by itself goes through the same code as the whole document, with the saved answers of the Variable Studios and folders.
Without the variables a Part Studio of the real project came to 17 of its 158 features and one part, and with them to 156 and thirteen. So the
Variable Studios are fetched along if they aren't saved and what's ticked uses them, or isn't saved itself, and the button counts them. Only the
variables that are used are shared, with those they're worked out from.

What didn't come over is kept in the document, as `onshape.faults` in a Part Studio's app data and in an assembly (`src/onshape/faults.ts`). A feature
that's missing has a red row in its place in the list, one that was put in turned off is red until it's turned on, and the tab and its folder have a
sign. What may not be right has a grey sign on its row. Each is taken off by right click.
