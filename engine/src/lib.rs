//! The browser's way into CoreShape. Modelling goes through the same tools an agent uses, so the
//! UI and an AI share one API. The only additions are what a screen needs and a tool shouldn't
//! return as JSON: display meshes, an STL's bytes, and each parameter's current value.
//!
//! Meshes come from the session's own rebuild, so nothing is built twice.

use coreshape::export::step::{write_step_assembly_parts, write_step_parts, StepPart};
use coreshape::{breaking, export, tessellate, v3, Aabb, Body, Frame, Mesh, TessParams, Vec3};
use coreshape_document::json::{self, Value};
use coreshape_document::Outcome;
use coreshape::measuring::{depends_on_measuring, measured, Measuring};
use coreshape::saved::{self, SavedError};
use coreshape_document::{Document, FeatureId, FlatEdge, FlatPattern};
use coreshape_drawing::{find_on, Found, Thing};
use coreshape_mcp::{ImportSource, Server, Session};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Weak};

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn sx_on_panic(p: *const u8, n: usize);
    /// How far a long call has got, as the kernel's progress JSON: `{"feature":3,"stage":"solids","done":120,"total":711}`.
    fn sx_progress(p: *const u8, n: usize);
    /// Milliseconds from any start: WebAssembly has no clock of its own, and how long a step took says whether it's worth keeping.
    fn sx_now() -> f64;
}

/// The folder tools may use files in. A browser has none, so there it doesn't matter. The native kernel mustn't touch any
/// either, and this isn't a folder on any computer, so every path is refused.
#[cfg(target_arch = "wasm32")]
const ROOT: &str = "/";
#[cfg(not(target_arch = "wasm32"))]
const ROOT: &str = "/dev/null/no files here";

struct Engine {
    session: Session,
    out: Vec<u8>,
    positions: Vec<f32>,
    normals: Vec<f32>,
    faces: Vec<u32>,
    indices: Vec<u32>,
    segments: Vec<f32>,
    segment_ids: Vec<u32>,
    info: String,
    #[cfg(target_arch = "wasm32")]
    table: [u32; 14],
    meshes: HashMap<usize, Meshed>,
    draft_meshes: HashMap<usize, Meshed>,
    boxes: HashMap<usize, (Arc<Body>, Aabb)>,
    /// A number for each body in each place it has been shown in, which the page asks for a finer mesh of it by. It stays
    /// the body's own for as long as anything holds it, so what the page has of it can be used again after an edit elsewhere.
    placed: HashMap<(usize, [u64; 12]), Numbered>,
    next_placed: u32,
    /// The last finer mesh, as the copies of one part are asked for one after another.
    finer: Option<Meshed>,
    /// Whether the session's own outcome is the whole history as it stands, because the last call that changed anything
    /// rebuilt all of it. Then a mesh takes that, rather than building it all over again, which with a large import is
    /// most of a second each time.
    fresh: bool,
    /// What the buffers above were last filled from, draft or not, so a mesh of the same bodies isn't sent again.
    filled: Option<(bool, Vec<(usize, [u64; 12], usize, usize)>, String)>,
}

impl Engine {
    fn new() -> Engine {
        Engine {
            session: Session::new(PathBuf::from(ROOT)),
            out: Vec::new(),
            positions: Vec::new(),
            normals: Vec::new(),
            faces: Vec::new(),
            indices: Vec::new(),
            segments: Vec::new(),
            segment_ids: Vec::new(),
            info: String::new(),
            #[cfg(target_arch = "wasm32")]
            table: [0; 14],
            meshes: HashMap::new(),
            draft_meshes: HashMap::new(),
            boxes: HashMap::new(),
            placed: HashMap::new(),
            next_placed: 1,
            finer: None,
            fresh: false,
            filled: None,
        }
    }

    /// The model up to a position, or all of it. The session's own outcome is whatever was rebuilt last, which can be
    /// a rollback, so this asks for exactly what it wants. Features that haven't changed aren't built again.
    fn outcome(&mut self, upto: Option<usize>) -> Outcome {
        if upto.is_none() && self.fresh {
            return self.session.outcome().clone();
        }
        self.session.outcome_upto(upto)
    }

    /// Lets go of the meshes and boxes of bodies nothing else holds any more, as after opening another document or
    /// deleting a feature. Kept, they would hold that memory until the next mesh of the same kind.
    fn prune(&mut self) {
        self.finer = None;
        // Each body's references here, beside all it has.
        let mut held: HashMap<usize, (usize, usize)> = HashMap::new();
        let mut count = |b: &Arc<Body>| held.entry(Arc::as_ptr(b) as usize).or_insert((0, Arc::strong_count(b))).0 += 1;
        self.meshes.values().chain(self.draft_meshes.values()).for_each(|m| count(&m.body));
        self.boxes.values().for_each(|(b, _)| count(b));
        let gone: HashSet<usize> = held.into_iter().filter(|(_, (ours, all))| ours == all).map(|(k, _)| k).collect();
        self.placed.retain(|(k, _), p| !gone.contains(k) && p.body.strong_count() > 0);
        if gone.is_empty() {
            return;
        }
        self.meshes.retain(|k, _| !gone.contains(k));
        self.draft_meshes.retain(|k, _| !gone.contains(k));
        self.boxes.retain(|k, _| !gone.contains(k));
        // What the buffers were filled from is known by where its bodies were, which a new body may now take.
        if self.filled.as_ref().is_some_and(|(_, what, _)| what.iter().any(|w| gone.contains(&w.0))) {
            self.filled = None;
        }
    }

    fn body(&mut self, upto: Option<usize>) -> Option<Arc<Body>> {
        self.outcome(upto).body
    }

    /// Fills the buffers, or says `same` when they already hold this mesh: the same bodies in the same places.
    fn fill_mesh(&mut self, upto: Option<usize>, draft: bool) -> Result<Filled, String> {
        let outcome = self.outcome(upto);
        let Some(body) = outcome.body.clone() else {
            self.filled = None;
            self.clear_buffers();
            return Ok(Filled::New(0, 0, "[]".to_string()));
        };
        let what: Vec<(usize, [u64; 12], usize, usize)> = if outcome.bodies.is_empty() {
            vec![(Arc::as_ptr(&body) as usize, [0; 12], 0, 0)]
        } else {
            outcome
                .bodies
                .iter()
                .map(|b| match &b.copy_of {
                    Some(c) => (Arc::as_ptr(&c.body) as usize, frame_bits(&c.at), b.first_face, b.first_edge),
                    None => (Arc::as_ptr(&b.body) as usize, [0; 12], b.first_face, b.first_edge),
                })
                .collect()
        };
        let numbers: Vec<u32> = outcome
            .bodies
            .iter()
            .map(|b| match &b.copy_of {
                Some(c) => self.number_of(&c.body, Some(c.at)),
                None => self.number_of(&b.body, None),
            })
            .collect();
        let listed = parts_json(&outcome, &body, &numbers);
        if let Some((d, w, p)) = &self.filled {
            if *d == draft && *w == what && *p == listed {
                return Ok(Filled::Same);
            }
        }
        // Whatever happens next, the buffers won't hold what they did.
        self.filled = None;
        self.clear_buffers();
        let parts: Vec<(Arc<Body>, Option<Frame>, usize, usize)> = if outcome.bodies.is_empty() {
            vec![(body.clone(), None, 0, 0)]
        } else {
            outcome
                .bodies
                .iter()
                .map(|b| match &b.copy_of {
                    Some(c) => (c.body.clone(), Some(c.at), b.first_face, b.first_edge),
                    None => (b.body.clone(), None, b.first_face, b.first_edge),
                })
                .collect()
        };
        // The size sets how fine the mesh is. The whole's box took 20 s for a 711-part assembly, so it's put
        // together from each shape's, worked out once and moved to each copy.
        let mut whole = Aabb::EMPTY;
        let mut boxes: HashMap<usize, (Arc<Body>, Aabb)> = HashMap::new();
        for (source, at, _, _) in &parts {
            let key = Arc::as_ptr(source) as usize;
            let found = boxes.get(&key).or_else(|| self.boxes.get(&key).filter(|(b, _)| Arc::ptr_eq(b, source))).map(|(_, a)| *a);
            let aabb = found.unwrap_or_else(|| source.aabb());
            boxes.insert(key, (source.clone(), aabb));
            match at {
                None => whole.union(&aabb),
                Some(f) => {
                    for k in 0..8 {
                        let pick = |bit: usize, lo: f64, hi: f64| if k & bit == 0 { lo } else { hi };
                        let corner = v3(pick(1, aabb.min.x, aabb.max.x), pick(2, aabb.min.y, aabb.max.y), pick(4, aabb.min.z, aabb.max.z));
                        whole.add(f.to_world(corner));
                    }
                }
            }
        }
        self.boxes = boxes;
        let size = whole.diagonal();
        // The kernel's display preset turns a small circle into 15 sides, which shows at CAD zoom levels.
        let params = if draft { TessParams::draft_for_size(size) } else { TessParams { chord: (size * 5e-4).max(1e-4), angle: 11f64.to_radians() } };
        // Each body is meshed on its own, and a body that's a rigid copy of another, as every use of a part in a STEP
        // assembly is, takes that one's mesh, moved. A 711-part assembly is 2,218 bodies of 273 shapes: meshed as one,
        // it ran a browser out of memory. Meshes are kept between calls while their body stays the same, so an edit
        // elsewhere meshes only what it changed.
        let way = self.session.measuring();
        let cache = if draft { &mut self.draft_meshes } else { &mut self.meshes };
        let mut kept: HashMap<usize, Meshed> = HashMap::new();
        let mut put = Buffers {
            positions: &mut self.positions,
            normals: &mut self.normals,
            faces: &mut self.faces,
            indices: &mut self.indices,
            segments: &mut self.segments,
            segment_ids: &mut self.segment_ids,
        };
        for (source, at, first_face, first_edge) in parts {
            let key = Arc::as_ptr(&source) as usize;
            let meshed = match kept.get(&key).or_else(|| cache.get(&key).filter(|m| m.chord == params.chord && Arc::ptr_eq(&m.body, &source))) {
                Some(m) => m.clone(),
                None => {
                    let mesh = measured(way, || tessellate(&source, &params)).map_err(|e| e.to_string())?;
                    Meshed::new(source.clone(), params.chord, Arc::new(mesh))
                }
            };
            kept.insert(key, meshed.clone());
            put.push(&meshed, at, first_face, first_edge);
        }
        *cache = kept;
        // The bodies are held by the session or the mesh cache, so their places in memory stay theirs while this is kept.
        self.filled = Some((draft, what, listed.clone()));
        Ok(Filled::New(body.faces.len(), body.edges.len(), listed))
    }

    /// The number a body goes by where it stands: the one it has, or the next.
    fn number_of(&mut self, body: &Arc<Body>, at: Option<Frame>) -> u32 {
        let key = (Arc::as_ptr(body) as usize, at.as_ref().map_or([0; 12], frame_bits));
        // While this holds on to where the body was, no other can be there.
        let next = self.next_placed;
        let p = self.placed.entry(key).or_insert_with(|| Numbered { body: Arc::downgrade(body), at, number: next });
        if p.number == next {
            self.next_placed += 1;
        }
        p.number
    }

    /// Fills the buffers with one body, by its number, much finer than it's drawn at first, for a view that's close to it. Its
    /// faces and edges are numbered from zero. A body that's gone meanwhile is an error. What the buffers held before the
    /// page has, so `filled` still says what needn't be sent again.
    fn fill_finer(&mut self, number: u32, level: u32) -> Result<(), String> {
        let found = self.placed.values().find(|p| p.number == number).and_then(|p| Some((p.body.upgrade()?, p.at)));
        let Some((body, at)) = found else { return Err("gone".to_string()) };
        // Each level is four times as fine as the one before, in millimetres, whatever the model's size. It turns no further
        // from piece to piece than the mesh it takes the place of, so nothing in it is ever coarser.
        let params = TessParams { chord: 0.25f64.powi(level.min(12) as i32), angle: 11f64.to_radians() };
        let meshed = match self.finer.take().filter(|m| m.chord == params.chord && Arc::ptr_eq(&m.body, &body)) {
            Some(m) => m,
            None => {
                let mesh = measured(self.session.measuring(), || tessellate(&body, &params)).map_err(|e| e.to_string())?;
                Meshed::new(body, params.chord, Arc::new(mesh))
            }
        };
        self.clear_buffers();
        let mut put = Buffers {
            positions: &mut self.positions,
            normals: &mut self.normals,
            faces: &mut self.faces,
            indices: &mut self.indices,
            segments: &mut self.segments,
            segment_ids: &mut self.segment_ids,
        };
        put.push(&meshed, at, 0, 0);
        self.finer = Some(meshed);
        Ok(())
    }

    fn clear_buffers(&mut self) {
        self.positions.clear();
        self.normals.clear();
        self.faces.clear();
        self.indices.clear();
        self.segments.clear();
        self.segment_ids.clear();
    }
}

/// Where a body has been shown, and what it goes by there.
struct Numbered {
    body: Weak<Body>,
    at: Option<Frame>,
    number: u32,
}

/// The engine's buffers, to put bodies in one after another.
struct Buffers<'a> {
    positions: &'a mut Vec<f32>,
    normals: &'a mut Vec<f32>,
    faces: &'a mut Vec<u32>,
    indices: &'a mut Vec<u32>,
    segments: &'a mut Vec<f32>,
    segment_ids: &'a mut Vec<u32>,
}

impl Buffers<'_> {
    fn push(&mut self, meshed: &Meshed, at: Option<Frame>, first_face: usize, first_edge: usize) {
        let mesh = &meshed.mesh;
        let point = |p: Vec3| at.map_or(p, |f| f.to_world(p));
        let dir = |d: Vec3| at.map_or(d, |f| f.dir_to_world(d));
        let base = (self.positions.len() / 3) as u32;
        for &p in &mesh.positions {
            let p = point(p);
            self.positions.extend_from_slice(&[p.x as f32, p.y as f32, p.z as f32]);
        }
        for &n in &mesh.normals {
            let n = dir(n);
            self.normals.extend_from_slice(&[n.x as f32, n.y as f32, n.z as f32]);
        }
        // Vertices aren't shared between faces, so each vertex has exactly one.
        let start = self.faces.len();
        self.faces.resize(start + mesh.positions.len(), 0);
        for (t, &f) in mesh.triangles.iter().zip(&mesh.face_of_triangle) {
            for &v in t {
                self.faces[start + v as usize] = f + first_face as u32;
                self.indices.push(base + v);
            }
        }
        for (e, line) in mesh.edge_lines.iter().enumerate() {
            if meshed.seam[e] {
                continue;
            }
            for w in line.windows(2) {
                let (a, b) = (point(w[0]), point(w[1]));
                self.segments.extend_from_slice(&[a.x as f32, a.y as f32, a.z as f32, b.x as f32, b.y as f32, b.z as f32]);
                self.segment_ids.push((e + first_edge) as u32);
            }
        }
    }
}

enum Filled {
    /// Faces, edges, and the parts as JSON.
    New(usize, usize, String),
    /// The buffers already hold this mesh.
    Same,
}

/// A frame exactly, for telling whether a copy has moved.
fn frame_bits(f: &Frame) -> [u64; 12] {
    let v = [f.origin, f.x, f.y, f.z];
    let mut out = [0u64; 12];
    for (i, p) in v.iter().enumerate() {
        out[i * 3] = p.x.to_bits();
        out[i * 3 + 1] = p.y.to_bits();
        out[i * 3 + 2] = p.z.to_bits();
    }
    out
}


/// One body's display mesh, kept while the body is the same one, at the same fineness.
#[derive(Clone)]
struct Meshed {
    body: Arc<Body>,
    chord: f64,
    mesh: Arc<Mesh>,
    /// Edges that are only the seam of a closed surface, not drawn.
    seam: Arc<Vec<bool>>,
}

impl Meshed {
    fn new(body: Arc<Body>, chord: f64, mesh: Arc<Mesh>) -> Meshed {
        // Closed surfaces are split into half faces, for robustness. The seam between two pieces of one surface isn't a
        // real edge: it would only clutter the view and offer a fillet that means nothing.
        let uses = body.edge_uses();
        let seam = (0..body.edges.len())
            .map(|e| matches!(uses[e].as_slice(), [a, b] if body.faces[a.0].surface == body.faces[b.0].surface))
            .collect();
        Meshed { body, chord, mesh, seam: Arc::new(seam) }
    }
}

/// Each body, as `[{"name": "f3", "label": "Wheel hub", "sheet": false, "faces": [...], "edges": [...]}]`, oldest first. The kernel puts them
/// side by side in one body, so a part's faces and edges are a run of the whole's. `shape` is what it's asked for by, for a finer mesh.
fn parts_json(outcome: &Outcome, whole: &Body, numbers: &[u32]) -> String {
    let runs = |starts: Vec<usize>, total: usize| -> Vec<(usize, usize)> {
        (0..starts.len()).map(|i| (starts[i], starts.get(i + 1).copied().unwrap_or(total))).collect()
    };
    let faces = runs(outcome.bodies.iter().map(|b| b.first_face).collect(), whole.faces.len());
    let edges = runs(outcome.bodies.iter().map(|b| b.first_edge).collect(), whole.edges.len());
    let list = |(a, b): (usize, usize)| (a..b).map(|i| i.to_string()).collect::<Vec<_>>().join(",");
    let items: Vec<String> = outcome
        .bodies
        .iter()
        .enumerate()
        .map(|(i, b)| {
            // A STEP part's own name, such as "Wheel hub", for the parts list to show.
            let label = b.name.as_ref().map_or(String::new(), |n| format!(",\"label\":{}", Value::str(n.clone()).to_text()));
            format!("{{\"name\":\"{}\"{label},\"shape\":{},\"sheet\":{},\"faces\":[{}],\"edges\":[{}]}}", b.id.text(), numbers[i], b.body.sheet, list(faces[i]), list(edges[i]))
        })
        .collect();
    format!("[{}]", items.join(","))
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new());
}

fn answer(e: &mut Engine, bytes: Vec<u8>) -> *const u8 {
    e.out = bytes;
    e.out.as_ptr()
}

#[no_mangle]
pub extern "C" fn sx_init() {
    #[cfg(target_arch = "wasm32")]
    std::panic::set_hook(Box::new(|info| {
        let message = info.to_string();
        unsafe { sx_on_panic(message.as_ptr(), message.len()) };
    }));
    // The kernel calls this at most once per whole percent of a stage, so a long STEP import tells the page a few
    // hundred times, through the worker, while the call itself is still running.
    #[cfg(target_arch = "wasm32")]
    coreshape::progress::set_hook(|p| {
        let json = p.json();
        unsafe { sx_progress(json.as_ptr(), json.len()) };
    });
    #[cfg(target_arch = "wasm32")]
    coreshape_mcp::set_clock(|| unsafe { sx_now() });
}

#[no_mangle]
pub extern "C" fn sx_alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Length of the answer the last call returned.
#[no_mangle]
pub extern "C" fn sx_out_len() -> usize {
    ENGINE.with(|e| e.borrow().out.len())
}

/// Calls a tool. Takes ownership of `{"name": ..., "arguments": {...}}`, allocated by `sx_alloc`.
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_call(p: *mut u8, n: usize) -> *const u8 {
    let text = String::from_utf8_lossy(&Vec::from_raw_parts(p, n, n)).into_owned();
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let result = match json::parse(&text) {
            Ok(message) => {
                let name = message.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                let empty = Value::Obj(Vec::new());
                let args = message.get("arguments").unwrap_or(&empty);
                let r = e.session.call_safely(&name, args);
                let ok = r.get("isError").and_then(Value::as_bool) == Some(false);
                let reads = matches!(
                    name.as_str(),
                    "format_guide" | "document_show" | "document_save" | "features_list" | "bodies_list" | "faces_list" | "edges_list" | "vertices_list"
                        | "planes_list" | "holes_list" | "flat_pattern" | "sketch_solve" | "sketch_drag" | "sketch_regions" | "sketch_arrangement" | "tab_list"
                        | "project_show" | "export" | "render"
                );
                e.fresh = match name.as_str() {
                    // Each of these rebuilds the whole history when it works.
                    "feature_add" | "feature_edit" | "feature_delete" | "feature_move" | "feature_suppress" | "parameter_set" | "document_open" => ok,
                    // One that's refused leaves everything as it was.
                    "document_edit" => ok || e.fresh,
                    "rebuild" => ok && args.get("upto").map_or(true, |u| matches!(u, Value::Null)),
                    // These only read, and leave the session's outcome as it was.
                    _ if reads => e.fresh,
                    _ => false,
                };
                if !reads {
                    e.prune();
                }
                r
            }
            Err(why) => Value::obj(vec![
                ("content", Value::Arr(vec![Value::obj(vec![("type", Value::str("text")), ("text", Value::str(format!("not valid JSON: {why}")))])])),
                ("isError", Value::Bool(true)),
            ]),
        };
        answer(&mut e, result.to_text().into_bytes())
    })
}

// Saved imports: what a STEP import built, as bytes the page keeps and hands to a new engine, which then has it in moments.

// The kernel's bytes have each shape's box in front of them, as its exact box takes longer to work out than all the rest
// takes to read: 10 s and more for a 711-part assembly.

/// Raised when what's written in front of the kernel's bytes changes.
const BOXES_VERSION: u32 = 1;

/// The version of the bytes this engine writes and reads, which goes up with the kernel's own too.
#[no_mangle]
pub extern "C" fn sx_saved_version() -> u32 {
    saved::VERSION * 1000 + BOXES_VERSION
}

/// A shape's faces and edges, counted, to tell that a box is of the shape it's put with, and its box, if it's known.
type Boxed = (u32, u32, Option<Aabb>);
const BOXED: usize = 8 + 6 * 8;

fn write_boxes(boxes: &[Boxed]) -> Vec<u8> {
    let mut out = (boxes.len() as u32).to_le_bytes().to_vec();
    for (faces, edges, b) in boxes {
        out.extend_from_slice(&faces.to_le_bytes());
        out.extend_from_slice(&edges.to_le_bytes());
        // One that isn't known is written as numbers that aren't any.
        let n = b.map_or([f64::NAN; 6], |b| [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]);
        n.iter().for_each(|v| out.extend_from_slice(&v.to_le_bytes()));
    }
    out
}

/// The boxes, and the kernel's bytes after them.
fn read_boxes(bytes: &[u8]) -> Option<(Vec<Boxed>, &[u8])> {
    let count = u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?) as usize;
    let end = count.checked_mul(BOXED)?.checked_add(4)?;
    let boxes = bytes
        .get(4..end)?
        .chunks_exact(BOXED)
        .map(|c| {
            let whole = |k: usize| u32::from_le_bytes(c[k..k + 4].try_into().unwrap());
            let n = |k: usize| f64::from_le_bytes(c[8 + k * 8..16 + k * 8].try_into().unwrap());
            let known = (0..6).all(|k| n(k).is_finite());
            (whole(0), whole(4), known.then(|| Aabb { min: v3(n(0), n(1), n(2)), max: v3(n(3), n(4), n(5)) }))
        })
        .collect();
    Some((boxes, &bytes[end..]))
}

/// The open document's STEP imports, and where each one's parts came from: `[{"feature": 1, "from": "built"}]`, or
/// `"saved"` for one taken from bytes handed in, or `"no"` for one that can't be saved, with `why`.
#[no_mangle]
pub extern "C" fn sx_saved_sources() -> *const u8 {
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let rows = e.session.import_sources().into_iter().map(|(id, from)| {
            let mut row = vec![("feature", Value::Num(id.0 as f64))];
            match from {
                ImportSource::Saved => row.push(("from", Value::str("saved"))),
                ImportSource::Built => row.push(("from", Value::str("built"))),
                ImportSource::NotSaveable(why) => row.extend([("from", Value::str("no")), ("why", Value::str(why))]),
            }
            Value::obj(row)
        });
        let text = Value::Arr(rows.collect()).to_text();
        answer(&mut e, text.into_bytes())
    })
}

/// A built import as bytes, with the display meshes there are. The answer is a JSON text's length in four bytes, the
/// text, and the bytes: `{"ok": true, "key", "text"}`, where `text` is the SHA-256 of the STEP text and `key` all that
/// the bytes depend on, or `{"ok": false, "error"}` and no bytes.
#[no_mangle]
pub extern "C" fn sx_saved_take(feature: u32) -> *const u8 {
    ENGINE.with(|e| {
        let e = &mut *e.borrow_mut();
        let meshes = &e.meshes;
        let quick = e.session.measuring() == Measuring::Quick;
        // Asked for each shape in the order they're written, which is the order they come back in.
        let boxes: RefCell<Vec<Boxed>> = RefCell::new(Vec::new());
        let mesh_of = |b: &Arc<Body>| {
            let key = Arc::as_ptr(b) as usize;
            let known = e.boxes.get(&key).filter(|(k, _)| Arc::ptr_eq(k, b)).map(|(_, a)| *a);
            boxes.borrow_mut().push((b.faces.len() as u32, b.edges.len() as u32, known));
            // What's kept is always as it was before there were two ways. Without a mesh, one is made when it's shown.
            meshes.get(&key).filter(|m| Arc::ptr_eq(&m.body, b) && !(quick && depends_on_measuring(b))).map(|m| (m.chord, m.mesh.clone()))
        };
        let made = e.session.saved_import(FeatureId(feature), &mesh_of).and_then(|bytes| Ok((saved::header(&bytes)?, bytes)));
        let (info, bytes) = match made {
            Ok((h, bytes)) => {
                let key = format!("{}:{}:{}", h.sha256, h.feature, h.mode);
                (Value::obj(vec![("ok", Value::Bool(true)), ("key", Value::str(key)), ("text", Value::str(h.sha256))]), bytes)
            }
            Err(why) => (refused(why), Vec::new()),
        };
        let front = if bytes.is_empty() { Vec::new() } else { write_boxes(&boxes.borrow()) };
        answer(e, with_info(info, &[&front, &bytes]))
    })
}

/// A JSON text's length in four bytes, the text, and then the bytes.
fn with_info(info: Value, bytes: &[&[u8]]) -> Vec<u8> {
    let info = info.to_text().into_bytes();
    let mut out = Vec::with_capacity(4 + info.len() + bytes.iter().map(|b| b.len()).sum::<usize>());
    out.extend_from_slice(&(info.len() as u32).to_le_bytes());
    out.extend_from_slice(&info);
    bytes.iter().for_each(|b| out.extend_from_slice(b));
    out
}

fn refused(why: SavedError) -> Value {
    Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str(why.to_string()))])
}

/// Hands in what `sx_saved_take` gave, for the next `document_open` to use in place of building the import, and puts its
/// meshes with the ones kept here. Takes ownership of the bytes. Answers `{"ok": true}` or `{"ok": false, "error"}`.
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_saved_offer(p: *mut u8, n: usize) -> *const u8 {
    let bytes = Vec::from_raw_parts(p, n, n);
    ENGINE.with(|e| {
        let e = &mut *e.borrow_mut();
        let (boxes, offered) = match read_boxes(&bytes) {
            Some((boxes, rest)) => (boxes, e.session.offer_saved_import(rest)),
            None => (Vec::new(), Err(SavedError::CutOff)),
        };
        drop(bytes);
        let said = match offered {
            Ok(offered) => {
                let fits = boxes.len() == offered.parts.len()
                    && boxes.iter().zip(&offered.parts).all(|((f, n, _), (b, _))| *f as usize == b.faces.len() && *n as usize == b.edges.len());
                for (i, (body, mesh)) in offered.parts.into_iter().enumerate() {
                    if let Some(known) = boxes.get(i).and_then(|b| b.2).filter(|_| fits) {
                        e.boxes.insert(Arc::as_ptr(&body) as usize, (body.clone(), known));
                    }
                    if let Some((chord, mesh)) = mesh {
                        e.meshes.insert(Arc::as_ptr(&body) as usize, Meshed::new(body, chord, mesh));
                    }
                }
                Value::obj(vec![("ok", Value::Bool(true))])
            }
            Err(why) => refused(why),
        };
        answer(e, said.to_text().into_bytes())
    })
}

// Saved steps: what any other slow feature built, as bytes the page keeps the same way. The kernel's docs/MCP.md has the rules.

/// Names this build, which saved steps go by. Without it there are none. It has to come before the document is opened.
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_steps_build(p: *mut u8, n: usize) {
    name_build(&String::from_utf8_lossy(&Vec::from_raw_parts(p, n, n)));
}

pub fn name_build(name: &str) {
    ENGINE.with(|e| e.borrow_mut().session.set_build(name));
}

/// The flag by which another thread breaks off the call that's running. Only the desktop app's program has one.
pub fn break_off_by(flag: std::sync::Arc<std::sync::atomic::AtomicBool>) {
    BREAKING.with(|f| *f.borrow_mut() = Some(flag.clone()));
    ENGINE.with(|e| e.borrow_mut().session.set_break_off(Some(flag)));
}

thread_local! {
    /// The same flag, for what's asked of an assembly.
    static BREAKING: RefCell<Option<breaking::Flag>> = const { RefCell::new(None) };
}

/// Each step that's built: `[{"feature": 3, "key", "ms", "bytes", "from": "saved" | "built" | "no", "why"}]`.
#[no_mangle]
pub extern "C" fn sx_steps_sources() -> *const u8 {
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let rows: Vec<String> = e.session.step_sources().iter().map(|s| s.json()).collect();
        answer(&mut e, format!("[{}]", rows.join(",")).into_bytes())
    })
}

/// A built step as bytes, laid out as `sx_saved_take` does it: `{"ok": true}` and the bytes, or why there are none.
#[no_mangle]
pub extern "C" fn sx_steps_take(feature: u32) -> *const u8 {
    ENGINE.with(|e| {
        let e = &mut *e.borrow_mut();
        let out = match e.session.saved_step(FeatureId(feature)) {
            Ok(bytes) => with_info(Value::obj(vec![("ok", Value::Bool(true))]), &[&bytes]),
            Err(why) => with_info(refused(why), &[]),
        };
        answer(e, out)
    })
}

/// Hands in what `sx_steps_take` gave, for the next `document_open` to use in place of building that step. Takes
/// ownership of the bytes. Answers `{"ok": true}` or `{"ok": false, "error"}`.
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_steps_offer(p: *mut u8, n: usize) -> *const u8 {
    let bytes = Vec::from_raw_parts(p, n, n);
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let said = match e.session.offer_saved_step(bytes) {
            Ok(_) => Value::obj(vec![("ok", Value::Bool(true))]),
            Err(why) => refused(why),
        };
        answer(&mut e, said.to_text().into_bytes())
    })
}

// Saved answers: where free-form surfaces meet, as this engine found it for all it has had open. An edit asks much of it again.

/// How many it has found itself, going round after four thousand million. While it's the same, there's nothing new.
#[no_mangle]
pub extern "C" fn sx_answers_added() -> u32 {
    ENGINE.with(|e| e.borrow().session.answers_added() as u32)
}

/// They as bytes, no more than `most`, laid out as `sx_saved_take` does it.
#[no_mangle]
pub extern "C" fn sx_answers_take(most: u32) -> *const u8 {
    ENGINE.with(|e| {
        let e = &mut *e.borrow_mut();
        let out = match e.session.saved_answers(most as usize) {
            Ok(bytes) => with_info(Value::obj(vec![("ok", Value::Bool(true))]), &[&bytes]),
            Err(why) => with_info(refused(why), &[]),
        };
        answer(e, out)
    })
}

/// Hands in what `sx_answers_take` gave. Takes ownership of the bytes. Answers `{"ok": true}` or `{"ok": false, "error"}`.
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_answers_offer(p: *mut u8, n: usize) -> *const u8 {
    let bytes = Vec::from_raw_parts(p, n, n);
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let said = match e.session.offer_saved_answers(&bytes) {
            Ok(_) => Value::obj(vec![("ok", Value::Bool(true))]),
            Err(why) => refused(why),
        };
        answer(&mut e, said.to_text().into_bytes())
    })
}

/// Lets go of what was offered and not taken.
#[no_mangle]
pub extern "C" fn sx_steps_drop() {
    ENGINE.with(|e| e.borrow_mut().session.drop_saved_offers());
}

/// How many megabytes the results slow steps had before may take, for going back to them at once.
#[no_mangle]
pub extern "C" fn sx_earlier_limit(megabytes: u32) {
    ENGINE.with(|e| e.borrow_mut().session.set_earlier_limit((megabytes as usize) << 20));
}

/// How volumes, areas, meshes and STL files are worked out: the quick way, which a new engine takes, or as before there
/// was one. Nothing is built again for it. What was made the other way is let go of.
#[no_mangle]
pub extern "C" fn sx_measuring(quick: u32) {
    ENGINE.with(|e| {
        let e = &mut *e.borrow_mut();
        let way = if quick != 0 { Measuring::Quick } else { Measuring::AsBefore };
        if e.session.measuring() == way {
            return;
        }
        e.session.set_measuring(way);
        WAY.with(|w| w.set(way));
        e.meshes.retain(|_, m| !depends_on_measuring(&m.body));
        e.draft_meshes.retain(|_, m| !depends_on_measuring(&m.body));
        e.placed.retain(|_, p| p.body.upgrade().is_some_and(|b| !depends_on_measuring(&b)));
        e.finer = None;
        e.filled = None;
    })
}

// The way chosen, for what's measured while the engine is held for something else, as an assembly's parts are.
thread_local! {
    static WAY: Cell<Measuring> = const { Cell::new(Measuring::Quick) };
}

fn way_now() -> Measuring {
    WAY.with(Cell::get)
}

/// Lets go of the last answer, as after a large one has been copied out.
#[no_mangle]
pub extern "C" fn sx_out_free() {
    ENGINE.with(|e| e.borrow_mut().out = Vec::new());
}

/// The MCP tool list, with each tool's description and schema, ready to offer to a model.
#[no_mangle]
pub extern "C" fn sx_tools() -> *const u8 {
    let listed = Server::new(PathBuf::from("/"))
        .handle_line(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}"#)
        .unwrap_or_default();
    ENGINE.with(|e| answer(&mut e.borrow_mut(), listed.into_bytes()))
}

/// Every parameter's value as a number, or `{"error": ...}`. The sketch solver wants numbers.
#[no_mangle]
pub extern "C" fn sx_env() -> *const u8 {
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let found = e.session.document().environment().map_err(|x| x.to_string());
        let value = match found {
            Ok(env) => Value::Obj(env.into_iter().map(|(k, v)| (k, Value::Num(v))).collect()),
            Err(why) => Value::obj(vec![("error", Value::str(why))]),
        };
        answer(&mut e, value.to_text().into_bytes())
    })
}

/// Milliseconds from some start.
fn now() -> f64 {
    #[cfg(target_arch = "wasm32")]
    return unsafe { sx_now() };
    #[cfg(not(target_arch = "wasm32"))]
    return std::time::UNIX_EPOCH.elapsed().map_or(0.0, |t| t.as_secs_f64() * 1e3);
}

/// Fills the buffers, and says in `info` how that went. `upto` below zero means the whole history. `kind` is 0 for the mesh
/// as it's shown, 1 for a draft, and from 2 on a level of fineness, two more than it, for the one body whose number `upto` is
/// then. That it goes in here is so that it gets through a desktop/kernels.mjs from before there was any.
fn make_mesh(e: &mut Engine, upto: i32, kind: i32) {
    if kind >= 2 {
        let at = now();
        e.info = match e.fill_finer(upto.max(0) as u32, kind as u32 - 2) {
            // How long it took says how much finer the page can ask for.
            Ok(()) => format!("{{\"ok\":true,\"ms\":{:.1}}}", now() - at),
            Err(why) => {
                e.clear_buffers();
                Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str(why))]).to_text()
            }
        };
        return;
    }
    let draft = kind == 1;
    let upto = (upto >= 0).then_some(upto as usize);
    e.info = match e.fill_mesh(upto, draft) {
        Ok(Filled::New(faces, edges, parts)) => format!("{{\"ok\":true,\"faces\":{faces},\"edges\":{edges},\"parts\":{parts}}}"),
        // The page has this mesh already, so it isn't copied out and sent again.
        Ok(Filled::Same) => "{\"ok\":true,\"same\":true}".to_string(),
        Err(why) => Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str(why))]).to_text(),
    };
}

/// Meshes the solid for display. `upto` below zero means the whole history. Returns seven
/// `(pointer, length)` pairs: positions, normals, a face per vertex, triangle indices, edge segments,
/// an edge per segment, and a JSON info string. Indices match `faces_list` and `edges_list`.
#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn sx_mesh(upto: i32, kind: i32) -> *const u32 {
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let e = &mut *e;
        make_mesh(e, upto, kind);
        e.table = [
            e.positions.as_ptr() as u32,
            e.positions.len() as u32,
            e.normals.as_ptr() as u32,
            e.normals.len() as u32,
            e.faces.as_ptr() as u32,
            e.faces.len() as u32,
            e.indices.as_ptr() as u32,
            e.indices.len() as u32,
            e.segments.as_ptr() as u32,
            e.segments.len() as u32,
            e.segment_ids.as_ptr() as u32,
            e.segment_ids.len() as u32,
            e.info.as_ptr() as u32,
            e.info.len() as u32,
        ];
        e.table.as_ptr()
    })
}

/// The same for the native kernel, whose addresses don't fit that table: `then` gets the seven as bytes, in that order.
#[cfg(not(target_arch = "wasm32"))]
pub fn with_mesh<R>(upto: i32, kind: i32, then: impl FnOnce([&[u8]; 7]) -> R) -> R {
    // Numbers of four bytes each, which may be read as bytes.
    fn bytes<T: Copy>(v: &[T]) -> &[u8] {
        unsafe { std::slice::from_raw_parts(v.as_ptr().cast(), std::mem::size_of_val(v)) }
    }
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        make_mesh(&mut e, upto, kind);
        let info = e.info.as_bytes();
        // A mesh the page has is only said to be the same.
        if info.starts_with(b"{\"ok\":true,\"same\"") {
            return then([&[], &[], &[], &[], &[], &[], info]);
        }
        then([bytes(&e.positions), bytes(&e.normals), bytes(&e.faces), bytes(&e.indices), bytes(&e.segments), bytes(&e.segment_ids), info])
    })
}

/// Makes the next mesh come whole, for a page that doesn't have the last one.
#[no_mangle]
pub extern "C" fn sx_mesh_reset() {
    ENGINE.with(|e| e.borrow_mut().filled = None);
}

/// The solid as binary STL, at export quality. `sx_out_len` of zero means there's no solid.
#[no_mangle]
pub extern "C" fn sx_stl() -> *const u8 {
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let way = e.session.measuring();
        let bytes = match e.body(None) {
            Some(body) => measured(way, || tessellate(&body, &TessParams::for_size(body.aabb().diagonal()))).map(|m| export::stl::write_binary(&m, "model")).unwrap_or_default(),
            _ => Vec::new(),
        };
        answer(&mut e, bytes)
    })
}


/// Base64, for a PDF's or PNG's bytes inside a JSON answer.
fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    s
}

fn vec3_of(v: Option<&Value>) -> Result<Vec3, String> {
    match v.and_then(Value::as_array) {
        Some([x, y, z]) => match (x.as_f64(), y.as_f64(), z.as_f64()) {
            (Some(x), Some(y), Some(z)) => Ok(v3(x, y, z)),
            _ => Err("a point is [x, y, z]".into()),
        },
        _ => Err("a point is [x, y, z]".into()),
    }
}

/// So many Part Studios are kept whatever their size, and up to six times as many while their files are together no longer
/// than this, in bytes: an assembly of more than are kept would build every one again each time it's asked about.
const STUDIOS_KEPT: usize = 8;
const STUDIOS_TEXT: usize = 8 << 20;

// Part Studios an assembly drawing reads its parts from, by their file's text, rebuilt once and kept while it's the same.
thread_local! {
    static STUDIOS: RefCell<Vec<(String, Document)>> = const { RefCell::new(Vec::new()) };
}

/// How many features a document has in common with another, by their ids: what one built can only fit the other where they're
/// alike. Features whose variables have other values count as well, so it only says which of several is worth asking.
fn in_common(a: &Document, b: &Document) -> usize {
    let there: HashMap<FeatureId, &coreshape_document::Op> = b.features().iter().map(|f| (f.id, &f.op)).collect();
    a.features().iter().filter(|f| there.get(&f.id).is_some_and(|op| **op == f.op)).count()
}

/// Hands a document that was just read what the two most like it have built, the one open in the session (`own`) or those kept
/// here, as `document_open` does with the one before it. The kernel checks each result's key, which covers everything the
/// step depends on, so what comes out is what building it from nothing gives.
fn take_from_others(doc: &mut Document, own: &Document, kept: &[(String, Document)]) {
    // Of those alike to the same degree the open one goes first, and then the one used last.
    let mut others: Vec<(usize, &Document)> = std::iter::once(own).chain(kept.iter().rev().map(|(_, d)| d)).map(|d| (in_common(doc, d), d)).filter(|(n, _)| *n > 0).collect();
    others.sort_by_key(|(n, _)| std::cmp::Reverse(*n));
    doc.set_earlier_limit(coreshape_document::EARLIER_LIMIT);
    for (_, other) in others.into_iter().take(2) {
        doc.keep_built_from(other.clone());
    }
}

/// Runs `f` on the Part Studio saved as `text`, opened once and kept while it's the same. One that isn't kept yet builds only
/// what differs from the document open in the session, or from another state of it that's kept.
fn with_studio<T>(text: &str, own: &Document, f: impl FnOnce(&mut Document) -> Result<T, String>) -> Result<T, String> {
    STUDIOS.with(|s| {
        let mut s = s.borrow_mut();
        // The one asked for goes last, so what goes first is what wasn't asked for longest.
        match s.iter().position(|(t, _)| t == text) {
            Some(i) => s[i..].rotate_left(1),
            None => {
                let mut doc = Document::load_text(text).map_err(|x| x.to_string())?;
                take_from_others(&mut doc, own, &s);
                while s.len() >= STUDIOS_KEPT && (s.len() >= 6 * STUDIOS_KEPT || text.len() + s.iter().map(|(t, _)| t.len()).sum::<usize>() > STUDIOS_TEXT) {
                    s.remove(0);
                }
                s.push((text.to_string(), doc));
            }
        }
        let doc = &mut s.last_mut().expect("it was just put there").1;
        let made = f(doc);
        // It's built, so what it took over and had no use for can go. Another state of it is kept by itself.
        doc.set_earlier_limit(0);
        made
    })
}

/// Lets go of every Part Studio but these, for whoever goes from one state of a document to the next and never back.
fn keep_only(texts: &[Value]) {
    STUDIOS.with(|s| s.borrow_mut().retain(|(t, _)| texts.iter().any(|x| x.as_str() == Some(t))));
}

/// A part where it stands: which text it's from, by its number in `PAIRS`, its name there, and its place to the last bit.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Placed {
    text: u32,
    body: String,
    at: [[u64; 3]; 4],
}

/// The volume two parts share and by how much that could be off, none if they share nothing, or why it can't be told.
type Met = Result<Option<(f64, f64)>, String>;
/// How many pairs are remembered before all are forgotten.
const PAIRS_KEPT: usize = 20_000;

thread_local! {
    /// What the interference check found for two parts, so one asked again works out only the pairs that changed or moved.
    /// The texts are kept whole and compared whole, so nothing is ever taken for something else.
    static PAIRS: RefCell<(HashMap<String, u32>, HashMap<(Placed, Placed), Met>)> = RefCell::new((HashMap::new(), HashMap::new()));
}

/// Each text's number in `PAIRS`. Forgets everything first when there's too much, so the numbers given stay good until the next call.
fn known_texts(texts: &[&str]) -> Vec<u32> {
    PAIRS.with(|p| {
        let mut p = p.borrow_mut();
        let fresh: usize = texts.iter().filter(|t| !p.0.contains_key(**t)).map(|t| t.len()).sum();
        if p.1.len() > PAIRS_KEPT || p.0.keys().map(String::len).sum::<usize>() + fresh > 2 * STUDIOS_TEXT {
            *p = (HashMap::new(), HashMap::new());
        }
        texts
            .iter()
            .map(|t| {
                let next = p.0.len() as u32;
                *p.0.entry((*t).to_string()).or_insert(next)
            })
            .collect()
    })
}

/// Where a part goes: `{"origin", "x", "y", "z"}`, each `[x, y, z]`.
fn frame_of(at: Option<&Value>) -> Result<Frame, String> {
    let at = at.ok_or("each part needs \"at\"")?;
    Ok(Frame { origin: vec3_of(at.get("origin"))?, x: vec3_of(at.get("x"))?, y: vec3_of(at.get("y"))?, z: vec3_of(at.get("z"))? })
}

/// One part of the Part Studio saved as `text`, by the kernel's name for it.
fn studio_body(text: &str, own: &Document, name: &str) -> Result<Arc<Body>, String> {
    let id = coreshape_document::BodyId::parse(name).map_err(|x| x.to_string())?;
    with_studio(text, own, |doc| {
        let outcome = doc.rebuild(None);
        Ok(outcome.find_body(id).ok_or_else(|| format!("part {name} isn't there now"))?.body.clone())
    })
}

/// A part's `"color"`, `#rrggbb`, if it has one.
fn color_of(part: &Value) -> Option<[u8; 3]> {
    let hex = part.get("color")?.as_str()?.strip_prefix('#').filter(|h| h.len() == 6 && h.is_ascii())?;
    let two = |k: usize| u8::from_str_radix(&hex[k..k + 2], 16).ok();
    Some([two(0)?, two(2)?, two(4)?])
}

/// The open Part Studio's parts as STEP, each with the name and color the app gives it:
/// `{"do": "studio", "name", "parts": {"f2": {"name", "color"}}}`. Answers `{"ok": true, "data"}`.
fn studio_step(e: &mut Engine, args: &Value) -> Result<Value, String> {
    let outcome = e.outcome(None);
    let of = |id: &str| args.get("parts").and_then(|p| p.get(id));
    let named: Vec<(String, Option<[u8; 3]>, Arc<Body>)> = outcome
        .bodies
        .iter()
        .map(|b| {
            let (id, look) = (b.id.text(), of(&b.id.text()));
            (look.and_then(|l| l.get("name")).and_then(Value::as_str).map_or(id, str::to_string), look.and_then(color_of), b.body.clone())
        })
        .collect();
    if named.is_empty() {
        return Err("there is no part to export yet".into());
    }
    let parts: Vec<StepPart> = named.iter().map(|(name, color, body)| StepPart { name, body, color: *color }).collect();
    let name = args.get("name").and_then(Value::as_str).unwrap_or("model");
    Ok(Value::obj(vec![("ok", Value::Bool(true)), ("data", Value::str(write_step_parts(&parts, name)))]))
}

/// What the kernel makes of an assembly the app has placed: a STEP assembly, an STL of it all, which parts run into each
/// other, or each part's exact volume and area.
///
/// `{"do": "step" | "stl" | "interference" | "distance" | "parts", "name", "docs": ["<.coreshape text>"], "parts": [{"doc": 0, "body":
/// "f2", "name", "color": "#rrggbb"}], "uses": [{"part": 0, "name", "at": {"origin", "x", "y", "z"}}]}`. Answers `{"ok": true}` with `data`
/// (STEP text, or the STL in base64), `found` and `unknown` pairs of uses, or `parts`; or `{"ok": false, "error"}`. A pair found
/// has `off_by` if its volume could be off by that much, as where the parts are within rounding of only touching.
///
/// With `"only": true` no other Part Studio stays built afterwards than those in `docs`. `own` is the session's document, whose
/// steps are used where they fit. It can be broken off, and then what was finished is kept for the next time.
fn assembly(args: &Value, own: &Document) -> Result<Value, String> {
    let list = |key: &str| args.get(key).and_then(Value::as_array).ok_or_else(|| format!("\"{key}\" is needed"));
    let word = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let index = |v: &Value, key: &str, len: usize| {
        v.get(key).and_then(Value::as_f64).map(|n| n as usize).filter(|n| *n < len).ok_or_else(|| format!("\"{key}\" isn't one of the list"))
    };
    let docs = list("docs")?;
    let mut parts = Vec::new();
    for p in list("parts")? {
        let text = docs[index(p, "doc", docs.len())?].as_str().ok_or("a doc is text")?;
        parts.push((word(p, "name"), studio_body(text, own, &word(p, "body"))?));
    }
    let mut uses = Vec::new();
    for u in list("uses")? {
        uses.push((index(u, "part", parts.len())?, word(u, "name"), frame_of(u.get("at"))?));
    }
    let ok = |key: &str, v: Value| Ok(Value::obj(vec![("ok", Value::Bool(true)), (key, v)]));
    let num = |n: usize| Value::Num(n as f64);
    match args.get("do").and_then(Value::as_str).unwrap_or("") {
        "step" => {
            let bodies: Vec<StepPart> = parts.iter().zip(list("parts")?).map(|((name, body), p)| StepPart { name, body, color: color_of(p) }).collect();
            let placed: Vec<(usize, &str, Frame)> = uses.iter().map(|(p, n, at)| (*p, n.as_str(), *at)).collect();
            ok("data", Value::str(write_step_assembly_parts(&bodies, &placed, &word(args, "name"))))
        }
        "stl" => {
            let moved: Vec<Body> = uses.iter().map(|(p, _, at)| parts[*p].1.transformed(at)).collect();
            let whole = Body::side_by_side(&moved.iter().collect::<Vec<_>>());
            let mesh = measured(way_now(), || tessellate(&whole, &TessParams::for_size(whole.aabb().diagonal()))).map_err(|x| x.to_string())?;
            ok("data", Value::str(base64(&export::stl::write_binary(&mesh, "assembly"))))
        }
        "interference" => {
            let moved: Vec<Body> = uses.iter().map(|(p, _, at)| parts[*p].1.transformed(at)).collect();
            let boxes: Vec<Aabb> = moved.iter().map(Body::aabb).collect();
            let meet = |a: &Aabb, b: &Aabb| a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.y <= b.max.y && b.min.y <= a.max.y && a.min.z <= b.max.z && b.min.z <= a.max.z;
            let texts: Vec<&str> = docs.iter().map(|d| d.as_str().unwrap_or("")).collect();
            let known = known_texts(&texts);
            let mut keys = Vec::new();
            for (p, _, at) in &uses {
                let part = &list("parts")?[*p];
                keys.push(Placed { text: known[index(part, "doc", docs.len())?], body: word(part, "body"), at: [at.origin, at.x, at.y, at.z].map(|v| [v.x.to_bits(), v.y.to_bits(), v.z.to_bits()]) });
            }
            let (mut found, mut unknown) = (Vec::new(), Vec::new());
            for i in 0..moved.len() {
                for j in i + 1..moved.len() {
                    // A surface has no inside, so nothing can be in the same place as one.
                    if moved[i].sheet || moved[j].sheet || !meet(&boxes[i], &boxes[j]) {
                        continue;
                    }
                    let met = PAIRS.with(|p| p.borrow().1.get(&(keys[i].clone(), keys[j].clone())).cloned()).unwrap_or_else(|| {
                        let met = breaking::allowed(|| coreshape_assembly::overlap::overlap(&moved[i], &moved[j])).map(|o| o.map(|o| (o.volume, o.off_by)));
                        PAIRS.with(|p| p.borrow_mut().1.insert((keys[i].clone(), keys[j].clone()), met.clone()));
                        met
                    });
                    match met {
                        Ok(None) => {}
                        Ok(Some((volume, off_by))) => {
                            let mut pair = vec![("a", num(i)), ("b", num(j)), ("volume", Value::Num(volume))];
                            if off_by > 0.0 {
                                pair.push(("off_by", Value::Num(off_by)));
                            }
                            found.push(Value::obj(pair));
                        }
                        Err(why) => unknown.push(Value::obj(vec![("a", num(i)), ("b", num(j)), ("why", Value::str(why))])),
                    }
                }
            }
            Ok(Value::obj(vec![("ok", Value::Bool(true)), ("found", Value::Arr(found)), ("unknown", Value::Arr(unknown))]))
        }
        "parts" => {
            let rows = parts.iter().map(|(_, b)| {
                let m = measured(way_now(), || coreshape::mass_properties(b));
                Value::obj(vec![("volume", Value::Num(m.volume)), ("area", Value::Num(m.area))])
            });
            ok("parts", Value::Arr(rows.collect()))
        }
        // Pairs of uses, each by itself. One that can't be measured says why, and the others are told all the same.
        "distance" => {
            let point = |v: Vec3| Value::Arr([v.x, v.y, v.z].map(Value::Num).to_vec());
            let mut rows = Vec::new();
            for pair in list("pairs")? {
                let [a, b] = pair.as_array().unwrap_or(&[]) else { return Err("a pair is two places in \"uses\"".into()) };
                let of = |v: &Value| v.as_f64().and_then(|n| uses.get(n as usize)).map(|(p, _, at)| parts[*p].1.transformed(at)).ok_or("a pair is two places in \"uses\"");
                let (a, b) = (of(a)?, of(b)?);
                rows.push(match breaking::allowed(|| coreshape::distance::nearest(&a, &b, None)) {
                    Ok(Some(n)) => Value::obj(vec![("distance", Value::Num(n.distance)), ("from", point(n.a)), ("to", point(n.b)), ("exact", Value::Bool(n.exact)), ("at_least", Value::Num(n.at_least))]),
                    Ok(None) => Value::obj(vec![("why", Value::str("nothing was found between them"))]),
                    Err(why) => Value::obj(vec![("why", Value::str(why.to_string()))]),
                });
            }
            ok("distances", Value::Arr(rows))
        }
        other => Err(format!("unknown \"do\": \"{other}\"; expected step, stl, interference, distance or parts")),
    }
}

/// Works on an assembly, or writes the open Part Studio as STEP. Takes ownership of its JSON arguments, allocated by
/// `sx_alloc`; see [`assembly`] and [`studio_step`].
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_assembly(p: *mut u8, n: usize) -> *const u8 {
    let text = String::from_utf8_lossy(&Vec::from_raw_parts(p, n, n)).into_owned();
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let result = json::parse(&text).map_err(|w| format!("not valid JSON: {w}")).and_then(|args| match args.get("do").and_then(Value::as_str) {
            Some("studio") => studio_step(&mut e, &args),
            _ => {
                let flag = BREAKING.with(|f| f.borrow().clone());
                let made = breaking::watched(flag.as_ref(), || assembly(&args, e.session.document()));
                if args.get("only").and_then(Value::as_bool) == Some(true) && made.is_ok() {
                    keep_only(args.get("docs").and_then(Value::as_array).unwrap_or(&[]));
                }
                made.unwrap_or_else(|_| Ok(Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str("broken off")), ("broken_off", Value::Bool(true))])))
            }
        });
        let value = result.unwrap_or_else(|why| Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str(why))]));
        answer(&mut e, value.to_text().into_bytes())
    })
}

/// One part a drawing shows, or all of a Part Studio's: where its Part Studio is, and where its faces and edges are in the
/// body that's drawn.
struct Drawn {
    /// The instance it is, in an assembly.
    instance: Option<f64>,
    /// Its Part Studio's text, or none for the one open in the session.
    doc: Option<String>,
    outcome: Outcome,
    part: Option<coreshape_document::BodyId>,
    at: Frame,
    first: (usize, usize),
}

impl Drawn {
    fn body(&self) -> Option<&Body> {
        match self.part {
            Some(id) => self.outcome.find_body(id).map(|b| b.body.as_ref()),
            None => self.outcome.body.as_deref(),
        }
    }

    /// Its first face and edge among all of its Part Studio's.
    fn whole(&self) -> (usize, usize) {
        self.part.and_then(|id| self.outcome.find_body(id)).map_or((0, 0), |b| (b.first_face, b.first_edge))
    }

    /// The face or edge a dimension names, by its number in the body that's drawn. Names are looked up among all the Part
    /// Studio's parts first, as `faces_list` gives them, and then on this part alone, as a plain name can fit several.
    fn find(&self, v: &Value, env: &coreshape_document::Env) -> coreshape::Result<Found> {
        let gone = || coreshape::Error::InvalidInput("its part isn't there now".into());
        let body = self.body().ok_or_else(gone)?;
        let from = self.whole();
        let shift = |found: Found, from: (usize, usize)| {
            let here = |list: Vec<usize>, from: usize, n: usize, to: usize| list.into_iter().filter(|i| (from..from + n).contains(i)).map(|i| i - from + to).collect::<Vec<_>>();
            match found {
                Found::Faces(l) => Found::Faces(here(l, from.0, body.faces.len(), self.first.0)),
                Found::Edges(l) => Found::Edges(here(l, from.1, body.edges.len(), self.first.1)),
                point => point,
            }
        };
        let among_all = find_on(self.outcome.body.as_deref().ok_or_else(gone)?, v, env).ok_or_else(gone)?;
        let elsewhere = among_all.is_ok();
        if let Ok(found) = among_all {
            let found = shift(found, from);
            if !matches!(&found, Found::Faces(l) | Found::Edges(l) if l.is_empty()) {
                return Ok(found);
            }
        }
        match find_on(body, v, env).ok_or_else(gone)? {
            Ok(found) => Ok(shift(found, (0, 0))),
            Err(_) if elsewhere => Err(coreshape::Error::InvalidInput(format!("{} isn't on the part that's drawn, but on another one", v.get("face").or(v.get("edge")).map(Value::to_text).unwrap_or_default()))),
            Err(why) => Err(why),
        }
    }
}

/// An engineering drawing, laid out by the kernel's drawing crate and written as `format` (svg, dxf, pdf or png).
///
/// Of a Part Studio: `{"drawing": {...}, "doc": "<.coreshape text>", "body": "f2"}`, without `body` for all its parts,
/// and without `doc` for the one open in the session, which is left as it is. Of an assembly: `{"drawing": {...}, "parts":
/// [{"doc": "<.coreshape text>", "body": "f2", "instance": 3, "at": {"origin", "x", "y", "z"}}]}`, whose dimensions say which
/// `instance` a name is on. A section's `whole` lists parts it doesn't cut, by their places in `parts`, from 1. Answers `{"ok": true, "data", "scale", "notes", "warnings", "width", "height", "views"}`, with a
/// PDF's or PNG's bytes in base64, `warnings` as `[{"dimension", "text"}]` on what was drawn all the same,
/// `values` as what each dimension measures, unrounded, and `views` saying
/// where each view went on the sheet, and `flat_places` where a flat view's corners and middles are, or `{"ok": false, "error"}`.
fn drawing(e: &mut Engine, args: &Value) -> Result<Value, String> {
    use coreshape::Error::InvalidInput;
    use coreshape_drawing::{out, page_with, threads_of, Drawing, More, Names, PlacedPart, Shown};
    let spec = args.get("drawing").ok_or("\"drawing\" is needed")?;
    let d = Drawing::from_json(spec).map_err(|x| x.to_string())?;
    let format = args.get("format").and_then(Value::as_str).unwrap_or("svg");
    let own = RefCell::new(e.session.document().clone());
    let body_id = |name: &str| coreshape_document::BodyId::parse(name).map_err(|x| x.to_string());
    let assembly = args.get("parts").and_then(Value::as_array);
    let mut parts: Vec<Drawn> = Vec::new();
    if let Some(list) = assembly {
        let mut first = (0, 0);
        for (n, p) in list.iter().enumerate() {
            let text = p.get("doc").and_then(Value::as_str).ok_or("each part needs its Part Studio's \"doc\"")?;
            let name = p.get("body").and_then(Value::as_str).ok_or("each part needs its \"body\"")?;
            let part = Drawn {
                instance: Some(p.get("instance").and_then(Value::as_f64).unwrap_or(n as f64)),
                doc: Some(text.to_string()),
                outcome: with_studio(text, &own.borrow(), |doc| Ok(doc.rebuild(None)))?,
                part: Some(body_id(name)?),
                at: frame_of(p.get("at"))?,
                first,
            };
            let body = part.body().ok_or_else(|| format!("part {name} isn't there now"))?;
            first = (first.0 + body.faces.len(), first.1 + body.edges.len());
            parts.push(part);
        }
        if parts.is_empty() {
            return Err("the assembly has no parts to draw".into());
        }
    } else {
        let doc = args.get("doc").and_then(Value::as_str).map(str::to_string);
        let outcome = match &doc {
            Some(text) => with_studio(text, &own.borrow(), |doc| Ok(doc.rebuild(None)))?,
            None => own.borrow_mut().rebuild(None),
        };
        let part = args.get("body").and_then(Value::as_str).map(body_id).transpose()?;
        parts.push(Drawn { instance: None, doc, outcome, part, at: Frame::WORLD, first: (0, 0) });
        if parts[0].body().is_none() {
            return Err(args.get("body").and_then(Value::as_str).map_or("there are no parts to draw".to_string(), |name| format!("part {name} isn't there now")));
        }
    }
    // Each part by its place in the list, from 1, which is what a section's "whole" names, for it to leave some uncut.
    let mut placed: Vec<PlacedPart> = Vec::new();
    let body = if assembly.is_some() {
        placed.extend(parts.iter().enumerate().filter_map(|(n, p)| Some((vec![n as u32 + 1], Arc::new(p.body()?.transformed(&p.at))))));
        Body::side_by_side(&placed.iter().map(|(_, b)| b.as_ref()).collect::<Vec<_>>())
    } else {
        parts[0].body().cloned().ok_or("there are no parts to draw")?
    };
    let threads: Vec<coreshape_drawing::Thread> = parts
        .iter()
        .filter(|p| p.outcome.holes.iter().any(|h| h.thread.is_some()))
        .filter_map(|p| Some(threads_of(p.body()?, &p.outcome.holes).iter().map(|t| t.moved(&p.at)).collect::<Vec<_>>()))
        .flatten()
        .collect();
    // Asks a part's Part Studio something, whichever that is.
    fn ask<T>(p: &Drawn, own: &RefCell<Document>, f: impl FnOnce(&mut Document) -> coreshape::Result<T>) -> coreshape::Result<T> {
        match &p.doc {
            Some(text) => {
                let mut said = None;
                with_studio(text, &own.borrow(), |doc| {
                    said = Some(f(doc));
                    Ok(())
                })
                .map_err(InvalidInput)?;
                said.unwrap_or_else(|| Err(InvalidInput("its Part Studio can't be read".into())))
            }
            None => f(&mut own.borrow_mut()),
        }
    }
    let find = |v: &Value| -> coreshape::Result<Found> {
        let (part, bare) = match (v.get("instance"), assembly) {
            (Some(on), Some(_)) => {
                // One in a list alone is that one, as there are no assemblies within assemblies here.
                let id = on.as_f64().or_else(|| on.as_array().filter(|l| l.len() == 1).and_then(|l| l[0].as_f64()));
                let part = parts.iter().find(|p| p.instance == id).ok_or_else(|| InvalidInput(format!("there's no part shown at instance {} in the assembly now", on.to_text())))?;
                let Value::Obj(items) = v else { return Err(InvalidInput("a name on an instance is an object".into())) };
                (part, Value::Obj(items.iter().filter(|(k, _)| k != "instance").cloned().collect()))
            }
            (None, Some(_)) => return Err(InvalidInput("in a drawing of an assembly, say which instance it's on, as in {\"face\": \"f7:side.1\", \"instance\": 3}".into())),
            (Some(_), None) => return Err(InvalidInput("\"instance\" is only for a drawing of an assembly".into())),
            (None, None) => (&parts[0], v.clone()),
        };
        if bare.get("face").is_some() || bare.get("edge").is_some() {
            let env = ask(part, &own, |doc| doc.environment())?;
            return part.find(&bare, &env);
        }
        let r = coreshape_document::read_point_ref(&bare)?;
        Ok(Found::Point(part.at.to_world(ask(part, &own, |doc| doc.locate_point(&r))?)))
    };
    // Named as faces_list and edges_list do, among all of the Part Studio's parts.
    let names: Vec<Option<Names>> = parts.iter().map(|p| p.outcome.body.as_deref().map(Names::of)).collect();
    let name = |thing: Thing| -> Option<Value> {
        let k = parts.iter().rposition(|p| match thing {
            Thing::Face(f) => f >= p.first.0,
            Thing::Edge(e) => e >= p.first.1,
        })?;
        let (part, from) = (&parts[k], parts[k].whole());
        let mut value = names[k].as_ref()?.name(match thing {
            Thing::Face(f) => Thing::Face(f - part.first.0 + from.0),
            Thing::Edge(e) => Thing::Edge(e - part.first.1 + from.1),
        })?;
        if let (Some(id), Value::Obj(items)) = (part.instance, &mut value) {
            items.push(("instance".into(), Value::Num(id)));
        }
        Some(value)
    };
    // A Part Studio's sheet metal part laid flat, for flat views, and where the corners and middles of that are.
    let flat_places: RefCell<Vec<Vec3>> = RefCell::new(Vec::new());
    let lay_flat = || {
        let flat = ask(&parts[0], &own, |doc| doc.flat_pattern(&parts[0].outcome, parts[0].part))?;
        *flat_places.borrow_mut() = flat
            .outline
            .iter()
            .flat_map(|e| match e {
                FlatEdge::Line { a, b } => vec![*a, *b],
                FlatEdge::Arc { center, a, b, .. } => vec![*center, *a, *b],
                FlatEdge::Points(p) => p.first().into_iter().chain(p.last()).copied().collect(),
            })
            .map(|p| flat.frame.to_world(v3(p.x, p.y, 0.0)))
            .collect();
        Ok(flat)
    };
    let flat: Option<&dyn Fn() -> coreshape::Result<FlatPattern>> = if assembly.is_some() { None } else { Some(&lay_flat) };
    let made = page_with(&d, &Shown { body: &body, find: &find, name: &name, threads: &threads }, &More { parts: &placed, flat }).map_err(|x| x.to_string())?;
    let flat_places = flat_places.take();
    let data = match format {
        "svg" => Value::str(out::svg(&made)),
        "dxf" => Value::str(out::dxf(&made)),
        "pdf" => Value::str(base64(&out::pdf(&made))),
        "png" => {
            let dpi = args.get("dpi").and_then(Value::as_f64).filter(|d| (10.0..=1200.0).contains(d)).unwrap_or(150.0);
            Value::str(base64(&out::png(&made, dpi / 25.4)))
        }
        other => return Err(format!("unknown format \"{other}\"; expected svg, dxf, pdf or png")),
    };
    Ok(Value::obj(vec![
        ("ok", Value::Bool(true)),
        ("data", data),
        ("scale", Value::str(coreshape_drawing::format_scale(made.scale))),
        ("width", Value::Num(made.width)),
        ("height", Value::Num(made.height)),
        ("notes", Value::Arr(made.notes.iter().map(Value::str).collect())),
        ("values", Value::Arr(made.values.iter().map(|v| Value::obj(vec![("dimension", Value::Num(v.dimension as f64)), ("values", Value::Arr(v.values.iter().map(|x| Value::Num(*x)).collect()))])).collect())),
        ("warnings", Value::Arr(made.warnings.iter().map(|w| Value::obj(vec![("dimension", Value::Num(w.dimension as f64)), ("text", Value::str(&w.text))])).collect())),
        ("views", made.views_json()),
        ("flat_places", Value::Arr(flat_places.iter().map(|p| Value::Arr(vec![Value::Num(p.x), Value::Num(p.y), Value::Num(p.z)])).collect())),
    ]))
}

/// Draws an engineering drawing. Takes ownership of its JSON arguments, allocated by `sx_alloc`; see [`drawing`].
///
/// # Safety
/// `p` must come from `sx_alloc(n)` and hold `n` initialised bytes.
#[no_mangle]
pub unsafe extern "C" fn sx_drawing(p: *mut u8, n: usize) -> *const u8 {
    let text = String::from_utf8_lossy(&Vec::from_raw_parts(p, n, n)).into_owned();
    ENGINE.with(|e| {
        let mut e = e.borrow_mut();
        let result = json::parse(&text).map_err(|w| format!("not valid JSON: {w}")).and_then(|args| drawing(&mut e, &args));
        let value = result.unwrap_or_else(|why| Value::obj(vec![("ok", Value::Bool(false)), ("error", Value::str(why))]));
        answer(&mut e, value.to_text().into_bytes())
    })
}
