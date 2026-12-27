# The model as text

A Part Studio written out so that an agent can read all of it at once, change ten features in one edit, compare versions
with git, and say "the top edges of the lid" instead of looking for the names of faces. The text and the 3D view are the
same model, and either can be changed.

**State: phase 1.** `src/text/` reads, writes, compares and looks queries up, and `scripts/test-text.mjs` proves it with the
engine in Node. Nothing in the app uses it yet. What's marked *planned* below isn't built.

## By example

```
schmishape text 1

// What the box is made for
var width = 60
var depth = 40
var height = 20
var wall = 2
var screw = 5  // from the corner, to the middle of the screw

sketch Outline #1 on top {
  line bottom #1: origin -> [60, 0], horizontal, length = width
  line right #2: bottom.end -> [60, 40], vertical, length = depth
  line back #3: right.end -> [0, 40], horizontal
  line left #4: back.end -> origin, vertical
}

extrude Box #2 { sketch: Outline, length: height, mode: new_body }
fillet Corners #3 { edges: parallel(+z) and part(Box) count 4, radius: 3 }
shell Hollow #4 { thickness: wall, open: faces(topmost(facing(+z))) }

sketch "Lid outline" #5 on {origin: [0, 0, height], z: +z} {
  line 1: [0, 0] -> [60, 0], horizontal
  line 2: 1.end -> [60, 40], vertical
  line 3: 2.end -> [0, 40], horizontal
  line 4: 3.end -> 1.start, vertical
  at(1.start) = [0, 0]
  at(3.start) = [width, depth]
}

// The lid lies on the box
extrude Lid #6 { sketch: "Lid outline", length: 3, mode: new_body }

hole Screws #7 {
  points: [[screw, screw], [width - screw, screw], [width - screw, depth - screw], [screw, depth - screw]]
  plane: Lid:end
  size: M3  // as everywhere else
  end: through_all
  bodies: [Lid]
}

chamfer "Hole edges" #8 { edges: on(hole(M3)) and on(Lid:end) count 4, distance: 0.4 }
fillet "Lid top" #9 { edges: on(topmost(plane and part(Lid))) and line, radius: 0.5 }

part Lid { name: Cover, color: "#ffffff" }
```

- **One statement per feature, in the order they're built.** The types and fields are the kernel's own, so `format_guide`
  is the guide to the text as well, and a feature the text knows nothing about is written the same way. There is no
  second, raw language. Two types have other names: `constrained_sketch` is `sketch`, and the kernel's plain `sketch` is `shapes`.
- **Names in place of numbers.** `Box:side.right` is the kernel's `f2:side.2`. `#2` always means feature 2, and is written where two
  features have one name. A new feature needs no number. One written without its number is matched to the
  feature of that name and type, and a number with another name is a renaming.
- **What goes without saying is left out**, such as `start: 0` or `mode: add`.
- **Always written the same way**, as `gofmt` does, so that the same model is the same text and git shows only real changes.
- Lengths are in mm and angles in degrees. `2 cm`, `0.5 in` and `3 mm` are read, and become millimetres.
- `suppressed` before a statement turns the feature off. `shared a = 5` lists the document's shared variables, which are changed
  where they belong and not here: a changed one is an error that says so.

### Sketches

A line for each curve, with what holds it by itself behind it, and then what ties curves together:

```
sketch "Cheek outline" #5 on front {
  line 1: [-34, 14] -> [34, 14], horizontal
  line 2: 1.end -> [27.8, 77]
  arc 3: 2.end -> [-27.8, 77], center [0, 74], radius = cheek_r
  line 4: 3.end -> 1.start
  circle 5: [0, 74], diameter = shaft_d + clear
  use 6: between(Plate:end, Plate:side.1)
  tangent(2, 3) (3, 4)
  dy(origin, 3.center) = shoulder_h
  at(1.end) = [cheek_r + 6, plate_h]
}
```

- `[x, y]` is only where the solver starts, in plain numbers rounded to four decimals. A number that isn't touched keeps all its digits.
  A place that hangs on a variable is held by `at`, `dx` or `dy`, and the error for `[width, 0]` says so.
- `1.end ->` starts there and makes the two points coincident.
- `= 8` holds a size, and `radius ~4` is only where it starts. `distance(1, 3) measured` shows a size and holds nothing.
- `use` takes an edge of the model as a curve, `guide` as construction. `corner(…)` takes a corner.
- Curves can have names, `line right #2:`. Faces are named by them, as in `Box:side.right`.
- Other curves go by their fields: `spline 4: {through: [[0, 0], [5, 4], [10, 0]]}`.

## Grammar

```
text       = "schmishape text 1" { variable | feature | look }
variable   = "var" name "=" expression  |  "shared" name "=" expression { "," … }
feature    = [ "suppressed" ] type name [ "#" number ] [ "on" place ] "{" { field | curve | constraint } "}"
look       = "part" body "{" { field } "}"
field      = name ":" value            // several on a line with commas, or one on each line. In a sketch: "with" field
value      = expression | word | "quoted" | "[" values "]" | "{" fields "}" | face | selection | direction
place      = top | front | right | plane feature | face [ "," "z" direction ] [ "," "x" direction ] [ "," "origin" [x, y, z] ] | "{" fields "}"
face       = feature ":" the kernel's key, such as end, start, side.right, side.4{Plate:end}, side.1@"Mirror 1".1
curve      = type ( number | name [ "#" number ] ) ":" places { "," property }
constraint = type "(" curves or points ")" { "(" … ")" }  |  size "(" … ")" ( "=" expression | "measured" )
selection  = query [ "count" n | "count" n ".." m ]  |  "faces(" query ")" [ "count" … ]
query      = query "or" query | query "and" query | "not" query | "(" query ")" | call | face
comment    = "//" to the end of the line
```

Names with spaces, and those that mean something else (`top`, `origin`, `all`, `f2`), go in quotes.

## Picking by meaning

| For edges | |
| --- | --- |
| `on(F)`, `between(F, G)` | round these faces, or where the two meet |
| `line`, `circle`, `radius(4)`, `diameter(8)`, `length(20)` | by kind and size |
| `parallel(+z)`, `near([x, y, z], tolerance)`, `box([…], […])` | by where they are |
| `topmost(E)`, `bottommost`, `leftmost`, `rightmost`, `frontmost`, `backmost`, `longest(E)`, `shortest(E)` | the furthest of some; all of those that tie |
| `made_by(Lid)`, `part(Lid)` | by a feature, or a part's name |

| For faces | |
| --- | --- |
| `Lid:end` | by name, as a pick with the mouse |
| `plane`, `cylinder`, `cone`, `sphere`, `torus`, `radius(4)`, `diameter(8)`, `facing(+z)` | by kind, size and direction |
| `hole(M3)` | the walls of holes of that size |
| `topmost(F)` and its five sisters, `largest(F)`, `smallest(F)`, `touching(F)`, `made_by`, `part` | |

They're combined with `and`, `or`, `not` and brackets. A query that finds nothing is always an error, and so is one that
finds another number than `count` says: "on(hole(M3)) and on(Lid:end) finds 5 edges, where count says 4: …", with
the edges listed.

What a query asks is kept in the model, with what it last came to. **Picks by name go on working and are shown as such**:
`edges: between(Plate:end, Plate:side.1)`. If edges are picked anew with the mouse, that pick takes the query's place. If only
the radius is changed, the query stays.

**Who looks them up.** What can be said as a selection the kernel has becomes one, and needs nothing more. The kernel has `between`,
`on` with a face's name, `near`, `box`, `parallel`, `radius`, `any`, `both` and `all`; it has no `not`, no
extremes, nothing about faces, no count. For the rest, the prototype opens the features above the one that asks,
lists faces and edges, and writes the edges it finds into the feature (`lookup.ts`). That proves the language, but it's
a makeshift: it costs about one more build, and variables changed in the dialog, variants, trials and assemblies all build
without passing that way, and would go on with the edges found last. So the lookup belongs in the kernel: see the wishes.

## Both ways

- **Model to text:** `writeText(document)`. What the text has and the kernel's document has no place for, which is comments, names of curves
  and queries, is kept in the document under `app.text`.
- **Text to model:** `readText(text, document)`. Each statement that says the same as before is taken from the document as it is,
  digits, defaults and the app's own notes included, so a text read back unchanged changes nothing.
- **Differences:** `changes(before, after)` gives the fewest of the kernel's steps: values set together, then features added, edited, moved,
  renamed or turned off from the top down, then deletions from the bottom up. In the app they're one step to undo. Where many features differ,
  the result is opened whole, which keeps what's built above the first change. The one exception is a hole whose points changed. It has to go
  through `feature_edit`, as `document_open` gives its holes new numbers, and faces would change names.
- **Nothing half done.** If anything in the text is wrong, nothing is changed, and all that's wrong is listed with line and column:
  `44:72 chamfer has no "distnce". Did you mean distance?` If the text is right but a feature that was built before no longer can be,
  that's undone as well, and said with its line (*planned*; there would be a way to keep it all the same).
- **Comments and empty lines** belong to the statement below them, or to the one on their line. They're kept by the statement's number,
  so they stay where they are when it's changed, moved or renamed with the mouse, and go when it's deleted. In a sketch, one about a line
  that's gone moves to the end of the sketch.
- What the app keeps and the text doesn't show, such as the places of dimensions, is left alone.

## Files, and when both changed (*planned*)

**The `.schmishape` file stays the document, and the text is a view of it.**

1. **For agents, two tools and no file:** `text_read` gives a tab's text with a stamp, and `text_write` takes a whole text or pairs of old and new passages.
   Reading 5 thousand characters and sending 600 is what saves the most.
2. **For git and editors, a folder beside the document**, switched on for each document: `Gripper.text/` with `Base plate.shape` for each Part
   Studio and `variables.shape` for the shared variables. The desktop app writes it when it saves, and follows it as it follows the document.
   Assemblies and drawings aren't in it at first.

If the text and the model both changed since the last save, the text of that save is what both are compared with, statement by statement. Changes to different
statements are both taken. If both changed the same one, nothing is overwritten: the app says which lines, and the text gets
its state from before beside it. An agent whose stamp is old gets the same treatment.

## Turned down

- **A program that runs**, as in OpenSCAD, CadQuery, build123d or KCL. It has loops and functions, and that's the trouble: when someone drags a
  size in the 3D view, which line made it? Zoo's app does write some changes made with the mouse back into its KCL, but no program can take back all of
  them: a feature made in a loop has no line of its own to change. Here both ways is the point.
  Patterns, variables and expressions cover most of what loops are used for. What is taken from them is picking by meaning, and from
  FeatureScript that a query is kept as a question and not as its answer.
- **The kernel's JSON, formatted, or YAML.** Nothing to build, and nothing lost, but it's two and a half times as long, has numbers for
  names, `{"any": [{"between": ["f2:side.1", "f2:side.4"]}, …]}` for four corners, and no comments. Agents have that today.
- Also: **the text as the document itself**. Digits, imported files, assemblies, drawings and the app's own notes would all need a
  place in it, and one slip while typing would leave a document that can't be opened.

## Left out at first

- Assemblies and drawings, and a panel in the app. Nothing here stands in the panel's way.
- Loops, conditions and functions.
- Tangent chains and convex or concave edges in a query. A fillet's `propagate` follows tangents already.
- Queries for the edges a sketch uses. Those take names, or `near`.
- Imported STEP files stand in the text whole. They should be a file beside it.
- The kernel names constraints by numbers that the text doesn't show (`c25`). The prototype catches the usual ones itself. The rest have to be put
  into words with a line.
- Regions picked in a sketch are the kernel's codes (`r3f…`) and can be passed on, but not written by hand.

## Wishes for the kernel

1. **Selections by meaning, looked up at each build.** Wherever edges are taken (`fillet`, `chamfer`, `join`, `rip`, …), and as `{"faces": Q}` wherever a
   list of faces is (`shell.open`, `draft`, `delete_face`, `thicken`, `copy_faces`, …):
   ```json
   {"query": {"both": [{"on": {"hole": "M3"}}, {"on": {"face": "f6:end"}}]}, "count": [4, 4]}
   ```
   Edges: all there are today, and `{"not": Q}`, `{"on": F}`, `{"between": [F, F]}`, `{"curve": "line"}`, `{"length": x}`,
   `{"made_by": 6}`, `{"body": "f6"}`, `{"most": [0, 0, 1], "of": Q}`, `{"longest": Q}`, `{"shortest": Q}`, `{"tangent_to": Q}`, `{"convex": true}`.
   Faces F: `{"face": "f6:end"}`, `{"surface": "plane"}`, `{"radius": x}`, `{"facing": [x, y, z]}`, `{"hole": "M3"}`, `{"made_by": 6}`, `{"body": "f6"}`,
   `{"touching": F}`, `{"most": […], "of": F}`, `{"largest": F}`, `{"smallest": F}`, `{"any": […]}`, `{"both": […]}`, `{"not": F}`.
   Numbers can be expressions. Ties within 0.0001 mm are all taken. **Errors:** nothing found, or a number outside `count`, fails the feature with
   `{"query": Q, "found": 5, "expected": [4, 4], "which": [selections]}`, and says which part of an `and` came out empty.
2. **The same as a tool,** for trying one out: `find {"edges": Q}` or `{"faces": Q}`, with `"before": 8` for the model as feature 8 finds it.
   Out: `[{"select": …, "name": …, "body": …, "midpoint": […]}]`, in the order of `edges_list`.
3. **Several changes with one build:** `document_edit {"steps": [{"tool": "feature_edit", "args": {…}}, …], "keep_failed": false}`. Everything the
   single tools do, hole numbers included, but built once at the end. If a step is refused, or a feature fails that didn't before, nothing is changed, and
   the answer is `{"step": 3, "feature": 8, "error": "…"}`.
4. **Faults of a sketch as data:** `{"constraint": 25, "entities": [3], "reason": "not_a_point"}` beside the words, so that the text can say the line.
5. **A region by a point in it:** `"picked_regions": [{"inside": [12, 4]}]`, beside the codes there are now.

## The full build

| Step | What | Tested by |
| --- | --- | --- |
| 1 | `text_read` and `text_write` in the app, one step to undo, everything undone if a feature breaks; the guide for agents | `test-text`, and a suite in the browser: text and mouse by turns, undo, and only what changed built again |
| 2 | Queries in the kernel (wishes 1 and 2), and `lookup.ts` goes. Until then only what the kernel can look up is written | each query against what `lookup.ts` finds, in all sample documents; variables, variants and assemblies with queries |
| 3 | The dialogs show a query as what it asks, with what it finds lit up, and a pick replaces it | a suite with fillet, chamfer, shell |
| 4 | The folder beside the document, following it, and joining both changes | desktop test: both changed in different and in the same statements, a file cut short, a tab renamed |
| 5 | Assemblies as text: parts, places and mates | as `test-text`, with every sample assembly |
| 6 | A panel in the app, if it's wanted | |

Steps 1 and 2 don't wait for each other.
