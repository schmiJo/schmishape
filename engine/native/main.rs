//! The engine as a program of its own, which the desktop app starts for each engine the page has: the same code as the
//! browser's, with threads and as much memory as the computer can spare. A crash or a stop ends only the one program.
//!
//! It's told what to do on its standard input and answers on its standard output, and has nothing else: before it reads
//! anything it gives up files, network and starting programs for good (`sandbox`). When the other end is gone, as it is
//! however the app ends, it ends too, in the middle of whatever it's doing.
//!
//! What comes in is a head of 24 bytes and then the bytes it says: what to do, two whole numbers, four bytes of nothing
//! and the length (u32, i32, i32, u32, u64). What goes out has a head of 16: what it is, a number and the length (u32, u32,
//! u64). Each request gets one answer, in order. desktop/kernels.mjs is the other end.
//!
//! Two more things are open when it starts. On 3 it hears whole numbers while it's at work: how many threads to use, or 0
//! once a large answer has been taken. And 4 may be a file in memory for large answers, which through a pipe would come in
//! thousands of pieces. A small answer comes on its output all the same.

#[path = "../src/lib.rs"]
mod engine;
mod sandbox;

use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::FromRawFd;
use std::os::unix::fs::FileExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};

const HELLO: u32 = 1;
const ANSWER: u32 = 2;
const PROGRESS: u32 = 3;
const CRASH: u32 = 4;
/// An answer whose bytes are in the file.
const FILED: u32 = 5;

/// Answers from this size on go into the file.
const LARGE: usize = 128 << 10;
/// The file's last answer hasn't been taken yet. The next one goes the slow way then.
static FULL: AtomicBool = AtomicBool::new(false);

/// Breaking off a request that's no longer wanted. Requests are counted as they come in, and one that asks for it says how
/// many before it the unwanted one came.
struct Breaking {
    /// The one being worked on, counted from 1.
    now: u64,
    unwanted: u64,
    flag: Arc<AtomicBool>,
}

impl Breaking {
    /// Never set for any other request, or that would be broken off in its place.
    fn tell(&self) {
        self.flag.store(self.now == self.unwanted, Ordering::SeqCst);
    }
}

/// Whether it's the request that breaks one off, which goes by the name of something older too: see `serve`.
fn breaks_off(what: u32, b: i32) -> bool {
    what == 8 && b == 4
}

/// Which build of the page's engine this one was built along with. Another one's page doesn't use it.
const BUILD: &str = match option_env!("SCHMISHAPE_ENGINE") {
    Some(b) => b,
    None => "none",
};

/// Bytes kept of an import are for one kind of machine, so their version says which. A browser's has nothing added.
const MACHINE: u32 = if cfg!(target_arch = "x86_64") { 2_000_000 } else { 3_000_000 };

static OUT: Mutex<Option<File>> = Mutex::new(None);

fn say(kind: u32, n: u32, parts: &[&[u8]]) {
    let len: usize = parts.iter().map(|p| p.len()).sum();
    let filed = kind == ANSWER && len >= LARGE && !FULL.load(Ordering::Acquire) && file(parts);
    let (kind, parts) = if filed { (FILED, &[][..]) } else { (kind, parts) };
    let mut head = [0u8; 16];
    head[..4].copy_from_slice(&kind.to_le_bytes());
    head[4..8].copy_from_slice(&n.to_le_bytes());
    head[8..].copy_from_slice(&(len as u64).to_le_bytes());
    let mut out = OUT.lock().unwrap_or_else(|e| e.into_inner());
    let Some(out) = out.as_mut() else { return };
    let done = if filed || len <= 1 << 16 {
        // In one piece, so that whoever reads it is woken once.
        let mut all = Vec::with_capacity(16 + len);
        all.extend_from_slice(&head);
        parts.iter().for_each(|p| all.extend_from_slice(p));
        out.write_all(&all)
    } else {
        out.write_all(&head).and_then(|_| parts.iter().try_for_each(|p| out.write_all(p)))
    };
    // Nobody's there to hear it.
    if done.is_err() {
        sandbox::end(0);
    }
}

/// Puts an answer in the file, if there's one.
fn file(parts: &[&[u8]]) -> bool {
    let to = std::mem::ManuallyDrop::new(unsafe { File::from_raw_fd(4) });
    let mut at = 0;
    for p in parts {
        if to.write_all_at(p, at).is_err() {
            return false;
        }
        at += p.len() as u64;
    }
    FULL.store(true, Ordering::Release);
    true
}

/// One of the engine's own calls that take bytes, which it takes over, and give bytes.
fn ask(bytes: Vec<u8>, call: unsafe extern "C" fn(*mut u8, usize) -> *const u8) {
    let mut bytes = std::mem::ManuallyDrop::new(bytes.into_boxed_slice().into_vec());
    let p = unsafe { call(bytes.as_mut_ptr(), bytes.len()) };
    give(p);
}

/// Sends the answer the engine holds.
fn give(p: *const u8) {
    say(ANSWER, 0, &[unsafe { std::slice::from_raw_parts(p, engine::sx_out_len()) }]);
}

fn serve(what: u32, a: i32, b: i32, bytes: Vec<u8>) {
    match what {
        1 => ask(bytes, engine::sx_call),
        2 => engine::with_mesh(a, b, |parts| {
            // How long each is, and then all of them.
            let lengths: Vec<u8> = parts.iter().flat_map(|p| (p.len() as u64).to_le_bytes()).collect();
            let [a, b, c, d, e, f, g] = parts;
            say(ANSWER, 0, &[&lengths, a, b, c, d, e, f, g]);
        }),
        // Those for saved steps are told from the ones for imports by a number the latter don't use, so that they get through
        // a desktop/kernels.mjs from before there were any, which only passes on what it knows.
        3 if a == 1 => {
            engine::sx_steps_drop();
            say(ANSWER, 0, &[]);
        }
        8 if b == 1 => {
            engine::sx_earlier_limit(a.max(0) as u32);
            say(ANSWER, 0, &[]);
        }
        8 if b == 2 => {
            engine::sx_measuring(a.max(0) as u32);
            say(ANSWER, 0, &[]);
        }
        // It did what it's for when it came in.
        8 if b == 4 => say(ANSWER, 0, &[]),
        8 if b == 3 => say(ANSWER, engine::sx_answers_added(), &[]),
        9 if a == 1 => give(engine::sx_steps_sources()),
        10 if b == 1 => {
            give(engine::sx_steps_take(a as u32));
            engine::sx_out_free();
        }
        10 if b == 2 => {
            give(engine::sx_answers_take(a.max(0) as u32));
            engine::sx_out_free();
        }
        11 if a == 2 => ask(bytes, engine::sx_answers_offer),
        11 if a == 1 => ask(bytes, engine::sx_steps_offer),
        3 => {
            engine::sx_mesh_reset();
            say(ANSWER, 0, &[]);
        }
        4 => ask(bytes, engine::sx_drawing),
        5 => ask(bytes, engine::sx_assembly),
        6 => give(engine::sx_env()),
        7 => give(engine::sx_tools()),
        8 => say(ANSWER, MACHINE + engine::sx_saved_version(), &[]),
        9 => give(engine::sx_saved_sources()),
        10 => {
            give(engine::sx_saved_take(a as u32));
            engine::sx_out_free();
        }
        11 => ask(bytes, engine::sx_saved_offer),
        12 => give(engine::sx_stl()),
        // Only for the tests, which need it to crash.
        13 => panic!("asked to"),
        _ => say(ANSWER, 0, &[]),
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--build") {
        println!("{BUILD}");
        return;
    }
    sandbox::be_modest();
    if let Err(why) = sandbox::close_the_door() {
        eprintln!("{why}");
        std::process::exit(3);
    }
    // Not the library's own, which holds on to what's written until a line ends.
    *OUT.lock().unwrap() = Some(unsafe { File::from_raw_fd(1) });
    std::panic::set_hook(Box::new(|info| {
        say(CRASH, 0, &[info.to_string().as_bytes()]);
        sandbox::end(1);
    }));
    say(HELLO, 0, &[BUILD.as_bytes()]);

    let flag = Arc::new(AtomicBool::new(false));
    let breaking = Arc::new(Mutex::new(Breaking { now: 0, unwanted: 0, flag: flag.clone() }));
    let (put, take) = mpsc::channel::<(u32, i32, i32, Vec<u8>)>();

    // Reads what comes in while the engine is at work, so that a request can break off the one before it.
    let heard = breaking.clone();
    std::thread::Builder::new()
        .name("requests".into())
        .spawn(move || {
            let mut input = unsafe { File::from_raw_fd(0) };
            let mut head = [0u8; 24];
            let mut count = 0u64;
            while input.read_exact(&mut head).is_ok() {
                let word = |k: usize| u32::from_le_bytes(head[k..k + 4].try_into().unwrap());
                let mut bytes = vec![0; u64::from_le_bytes(head[16..].try_into().unwrap()) as usize];
                if input.read_exact(&mut bytes).is_err() {
                    break;
                }
                let (what, a, b) = (word(0), word(4) as i32, word(8) as i32);
                count += 1;
                if breaks_off(what, b) {
                    let mut of = heard.lock().unwrap_or_else(|e| e.into_inner());
                    of.unwanted = count.saturating_sub(a.max(1) as u64);
                    of.tell();
                }
                if put.send((what, a, b, bytes)).is_err() {
                    break;
                }
            }
        })
        .expect("a thread for the requests");

    std::thread::Builder::new()
        .name("engine".into())
        .stack_size(256 << 20)
        .spawn(move || {
            coreshape::progress::set_hook(|p| say(PROGRESS, 0, &[p.json().as_bytes()]));
            engine::sx_init();
            engine::name_build(BUILD);
            engine::break_off_by(flag);
            while let Ok((what, a, b, bytes)) = take.recv() {
                {
                    let mut of = breaking.lock().unwrap_or_else(|e| e.into_inner());
                    of.now += 1;
                    of.tell();
                }
                serve(what, a, b, bytes);
            }
            sandbox::end(0);
        })
        .expect("a thread for the engine");

    // This thread only listens, so that it hears that the other end is gone while the engine is at work.
    let mut side = unsafe { File::from_raw_fd(3) };
    let mut n = [0u8; 4];
    while side.read_exact(&mut n).is_ok() {
        match u32::from_le_bytes(n) {
            0 => FULL.store(false, Ordering::Release),
            n => coreshape::par::set_threads(n as usize),
        }
    }
    sandbox::end(0);
}
