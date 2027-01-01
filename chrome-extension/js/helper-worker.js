// SPDX-License-Identifier: GPL-3.0-or-later
// One helper thread: the same WebAssembly module on shared memory, running its share of each parallel step.
"use strict";
onmessage = ({ data: w }) => {
  const e = new WebAssembly.Instance(w.mod, {
    env: { memory: w.memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error("nested step"); } },
  }).exports;
  e.__stack_pointer.value = w.top;
  e.__wasm_init_tls(w.tls);
  postMessage("up");
  const ctl = w.ctl;
  let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > 2000) Atomics.wait(ctl, 0, seen);
    seen = Atomics.load(ctl, 0);
    const n = ctl[1], task = ctl[4], ctx = ctl[5];
    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; e.tinyasr_web_task(task, ctx, i); }
    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);
  }
};
