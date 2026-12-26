//! What the program gives up before it hears from anyone. The kernel's tools can read and write files by path, and a page
//! that was tricked, or a file that finds a mistake in the kernel, would have the person's own files with them. So the
//! system is told to refuse this process everything but memory, threads, the clock and what it was started with: its pipes and a nameless file in memory.

/// What a process may use of the computer's memory, so that a runaway model doesn't take all of it.
const SHARE: f64 = 0.75;
/// A little behind the app's own work and everything else.
const NICE: i32 = 5;

extern "C" {
    fn prctl(option: i32, ...) -> i32;
    fn setpriority(which: i32, who: u32, to: i32) -> i32;
    fn setrlimit(what: i32, to: *const [u64; 2]) -> i32;
    fn _exit(code: i32) -> !;
}

/// Without tidying up, as other threads may be in the middle of using what would be tidied away.
pub fn end(code: i32) -> ! {
    unsafe { _exit(code) }
}

/// Steps back behind the rest of the computer, in time and in memory. It costs nothing if it doesn't work.
pub fn be_modest() {
    unsafe { setpriority(0, 0, NICE) };
    // When memory runs out the system ends something. Better this, which can be started again, than what's in a window.
    let _ = std::fs::write("/proc/self/oom_score_adj", "700");
    let total = std::fs::read_to_string("/proc/meminfo").ok().and_then(|t| t.lines().next()?.split_whitespace().nth(1)?.parse::<f64>().ok());
    if let Some(kib) = total {
        let most = (kib * 1024.0 * SHARE) as u64;
        const RLIMIT_DATA: i32 = 2;
        unsafe { setrlimit(RLIMIT_DATA, &[most, most]) };
    }
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub fn close_the_door() -> Result<(), String> {
    /// One step of the filter: what it does, how far to go on if so and if not, and its number.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Step(u16, u8, u8, u32);
    #[repr(C)]
    struct Program {
        len: u16,
        steps: *const Step,
    }
    const LOAD: u16 = 0x20;
    const IS: u16 = 0x15;
    const HAS: u16 = 0x45;
    const RETURN: u16 = 0x06;
    const ALLOW: u32 = 0x7fff_0000;
    const KILL: u32 = 0x8000_0000;
    const REFUSE: u32 = 0x0005_0000;
    const EPERM: u32 = 1;
    const ENOSYS: u32 = 38;
    const X86_64: u32 = 0xc000_003e;
    // Where a call's number, kind of machine and first argument are in what the filter sees.
    const NUMBER: u32 = 0;
    const MACHINE: u32 = 4;
    const FIRST: u32 = 16;

    const CLONE: u32 = 56;
    const CLONE3: u32 = 435;
    const TGKILL: u32 = 234;
    const CLONE_THREAD: u32 = 0x1_0000;
    /// read, write, close, mmap, mprotect, munmap, brk, rt_sigaction, rt_sigprocmask, rt_sigreturn, pwrite64, writev, sched_yield, mremap,
    /// madvise, nanosleep, getpid, exit, gettid, futex, sched_getaffinity, clock_gettime, clock_nanosleep, exit_group,
    /// set_robust_list, sigaltstack, getrandom, rseq
    const ALLOWED: [u32; 28] = [0, 1, 3, 9, 10, 11, 12, 13, 14, 15, 18, 20, 24, 25, 28, 35, 39, 60, 186, 202, 204, 228, 230, 231, 273, 131, 318, 334];

    let mut steps = vec![
        Step(LOAD, 0, 0, MACHINE),
        Step(IS, 1, 0, X86_64),
        Step(RETURN, 0, 0, KILL),
        Step(LOAD, 0, 0, NUMBER),
    ];
    for n in ALLOWED {
        steps.extend([Step(IS, 0, 1, n), Step(RETURN, 0, 0, ALLOW)]);
    }
    steps.extend([
        // What it asks with can't be looked at here. Told it isn't there, the library uses the older one, which can.
        Step(IS, 0, 1, CLONE3),
        Step(RETURN, 0, 0, REFUSE | ENOSYS),
        // Threads, but no other processes.
        Step(IS, 0, 3, CLONE),
        Step(LOAD, 0, 0, FIRST),
        Step(HAS, 0, 4, CLONE_THREAD),
        Step(RETURN, 0, 0, ALLOW),
        // Signals to itself, as when it gives up.
        Step(IS, 0, 2, TGKILL),
        Step(LOAD, 0, 0, FIRST),
        Step(IS, 1, 0, std::process::id()),
        Step(RETURN, 0, 0, REFUSE | EPERM),
        Step(RETURN, 0, 0, ALLOW),
    ]);
    let program = Program { len: steps.len() as u16, steps: steps.as_ptr() };
    const PR_SET_NO_NEW_PRIVS: i32 = 38;
    const PR_SET_SECCOMP: i32 = 22;
    const FILTER: u64 = 2;
    let done = unsafe { prctl(PR_SET_NO_NEW_PRIVS, 1u64, 0u64, 0u64, 0u64) == 0 && prctl(PR_SET_SECCOMP, FILTER, &program as *const Program, 0u64, 0u64) == 0 };
    if !done {
        return Err(format!("this system can't shut it off from files: {}", std::io::Error::last_os_error()));
    }
    // Believed only once it's seen.
    match std::fs::File::open("/proc/self/stat") {
        Err(e) if e.raw_os_error() == Some(EPERM as i32) => Ok(()),
        _ => Err("it isn't shut off from files".into()),
    }
}

/// Without that it isn't used, and the app stays with the browser's engine.
#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
pub fn close_the_door() -> Result<(), String> {
    Err("it can't be shut off from files on this kind of computer yet".into())
}
