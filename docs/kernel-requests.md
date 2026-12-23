# What the app would like from the kernel

Notes for whoever works on `core_shape`. The app never changes the kernel, so anything it needs there is written here.

## Drawings

1. **Where each view went.** `Page` should say it for every view: its id, its middle on the sheet, its scale, the model
   point at its middle, and its `ViewFrame` or the transform from the model to the sheet. Then a click on the sheet can
   become a model point, dimensions can be picked by clicking, and views can be dragged.
2. **A section past the part on the side that's kept isn't refused.** On a plate 10 high,
   `{"type":"section","point":[0,0,99],"normal":[0,0,1]}` draws SECTION A-A with no hatching, while z = -99 is refused
   as missing the part.
3. **A section that misses fails the whole page.** It would be better left off with a note, as a dimension that can't be
   drawn is.

## Lofts

1. **A guide with a sharp corner makes a loft very slow.** Circles of radius 10 at z = 0 and 15 at z = 30, with a guide of
   two lines (10, 0) to (18, 15) to (15, 30) on Front, take about 7 s to build and 11 s to mesh, in WebAssembly on a busy
   machine, and make 264,732 triangles. A spline through the same three points takes 112 ms and 39 ms, for 2,940. The
   corner, 39°, seems to leave a crease inside one face, which `tessellate` refines without end, as no triangle across it
   gets under an `angle` of 11°. `draft_for_size`, whose angle is 45°, meshes it in 8 ms. Splitting the face at the
   guide's corner would fix it, and so would a smallest size to refine to.

## Large imports

Items 1–7 here, written after the 110 MB Odysseus rover (273 solids, 2,218 parts) made the app unusable, are done in
CoreShape a71bb80 (2026-12-10). `document_open` keeps what the open document built for every feature that comes back
the same, `Document::delete` keeps the last 8 deleted features' results, `feature_add` takes an `id`, a rebuild where
nothing changed hashes nothing again (0.5 s to 0.03 s with the rover), `document_show` keeps each text's SHA-256,
measuring takes bounds without a fine mesh, and the old project is released before a new one builds. Reopening the rover
went from out of memory to 1.6 s. The app uses all of it: undo, redo and cancelling put features back under their ids,
and otherwise open the document in the instance that has it built.

What still builds everything, and what a later change could take on:

1. **A new instance has nothing built.** Reloading the page, a crash and Stop all start a fresh WebAssembly instance, so
   the rover's import takes its full 100 s or so again. Keeping what's built across instances, such as solids written
   out compactly and read back, would make a reload take moments. The app keeps each recent Part Studio's instance alive
   so tab switches don't pay this.
2. **`document_open` after `document_new` keeps nothing,** and a feature deleted more than 8 deletes ago is built again.
