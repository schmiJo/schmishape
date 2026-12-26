//! The engine as a program of its own, which the desktop app starts for each engine the page has: the same code as the
//! browser's, with threads and as much memory as the computer can spare. A crash or a stop ends only the one program.
//!
//! It's told what to do on its standard input and answers on its standard output, and has nothing else: before it reads
//! anything it gives up files, network and starting programs for good (`sandbox`). When its input ends, as it does
//! however the app ends, it ends too, in the middle of whatever it's doing.
//!
//! What comes in is a head of 24 bytes and then the bytes it says: what to do, two whole numbers, how many threads to
//! use, and the length (u32, i32, i32, u32, u64). What goes out has a head of 16: what it is, a number and the length
//! (u32, u32, u64). Each request but `THREADS` gets one answer, in order. desktop/kernels.mjs is the other end.

#[path = "../src/lib.rs"]
mod engine;
mod sandbox;

use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::FromRawFd;
use std::sync::{mpsc, Mutex};

/// Only says how many threads to use from now on, in the middle of a call too.
const THREADS: u32 = 0;

const HELLO: u32 = 1;
const ANSWER: u32 = 2;
const PROGRESS: u32 = 3;
const CRASH: u32 = 4;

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
    let mut head = [0u8; 16];
    head[..4].copy_from_slice(&kind.to_le_bytes());
    head[4..8].copy_from_slice(&n.to_le_bytes());
    head[8..].copy_from_slice(&(len as u64).to_le_bytes());
    let mut out = OUT.lock().unwrap_or_else(|e| e.into_inner());
    let Some(out) = out.as_mut() else { return };
    let done = if len <= 1 << 16 {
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

struct Request {
    what: u32,
    a: i32,
    b: i32,
    bytes: Vec<u8>,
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

fn serve(r: Request) {
    match r.what {
        1 => ask(r.bytes, engine::sx_call),
        2 => engine::with_mesh(r.a, r.b != 0, |parts| {
            // How long each is, and then all of them.
            let lengths: Vec<u8> = parts.iter().flat_map(|p| (p.len() as u64).to_le_bytes()).collect();
            let [a, b, c, d, e, f, g] = parts;
            say(ANSWER, 0, &[&lengths, a, b, c, d, e, f, g]);
        }),
        3 => {
            engine::sx_mesh_reset();
            say(ANSWER, 0, &[]);
        }
        4 => ask(r.bytes, engine::sx_drawing),
        5 => ask(r.bytes, engine::sx_assembly),
        6 => give(engine::sx_env()),
        7 => give(engine::sx_tools()),
        8 => say(ANSWER, MACHINE + engine::sx_saved_version(), &[]),
        9 => give(engine::sx_saved_sources()),
        10 => {
            give(engine::sx_saved_take(r.a as u32));
            engine::sx_out_free();
        }
        11 => ask(r.bytes, engine::sx_saved_offer),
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
    // Not the library's own, which hold on to what's written until a line ends.
    let mut input = unsafe { File::from_raw_fd(0) };
    *OUT.lock().unwrap() = Some(unsafe { File::from_raw_fd(1) });
    std::panic::set_hook(Box::new(|info| {
        say(CRASH, 0, &[info.to_string().as_bytes()]);
        sandbox::end(1);
    }));
    say(HELLO, 0, &[BUILD.as_bytes()]);

    let (send, todo) = mpsc::channel::<Request>();
    std::thread::Builder::new()
        .name("engine".into())
        .stack_size(256 << 20)
        .spawn(move || {
            coreshape::progress::set_hook(|p| say(PROGRESS, 0, &[p.json().as_bytes()]));
            engine::sx_init();
            todo.into_iter().for_each(serve);
        })
        .expect("a thread for the engine");

    // This thread only listens, so that it hears the end of its input while the engine is at work.
    let mut head = [0u8; 24];
    while input.read_exact(&mut head).is_ok() {
        let word = |k: usize| u32::from_le_bytes(head[k..k + 4].try_into().unwrap());
        let (what, a, b, threads) = (word(0), word(4) as i32, word(8) as i32, word(12));
        let len = u64::from_le_bytes(head[16..].try_into().unwrap()) as usize;
        coreshape::par::set_threads(threads as usize);
        if what == THREADS {
            continue;
        }
        let mut bytes = vec![0; len];
        if input.read_exact(&mut bytes).is_err() || send.send(Request { what, a, b, bytes }).is_err() {
            break;
        }
    }
    sandbox::end(0);
}
