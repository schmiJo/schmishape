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
