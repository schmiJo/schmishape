# What the app would like from the kernel

Notes for whoever works on `core_shape`. The app never changes the kernel, so anything it needs there is written here.

## Done

- **Drawings:** where each view went, and a section that misses the part left off with a note (0f5817e, 2026-12-23).
- **Offsets, shells and Extend:** a cut filled in, a boss left solid or a wrong length is now refused or right (9b8b6f7, 2026-12-24).
- **Lofts:** a guide's sharp corner splits the faces there, where it used to be meshed without end (ccb63ae, 2026-12-04).
- **Saved imports:** a built STEP import as bytes, taken up in place of reading the file (1457160, 2026-12-24).
- **Necks:** offsets and shells part a flared, lofted or extruded neck. One with a smooth wall that isn't round, such as
  an oval loft's, is still refused (fb1a547, 2026-12-24).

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

## Assemblies

1. **`faces_list` and `edges_list` round to a nanometre**, and mates are made from what they give: a circle's `center`, an
   edge's ends, a cylinder's `axis`. `intersect` tells parts that touch from parts that don't to 1e-7 mm, so a ring from
   one Part Studio, mated into a seat whose axis is at 34 / √2 in another, comes out "near-degenerate": 24.041631 in place
   of 24.0416305603. With the exact number it's clean. What's needed is an `"exact": true` on both tools that gives
   `center`, `midpoint`, `start`, `end`, `direction`, `normal`, `radius` and `axis` unrounded, or all of them unrounded always.
