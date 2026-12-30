# Local Verify replays

Use an isolated checkout with Node 22 and Git. Keep generated outputs local. The standalone consumer lives outside the package file list. Its optional dependencies and checks are in [its guide](../consumers/offline-review-host/README.md).

- From the root run `node examples/paired/produce.mjs` and `node examples/paired/m1.mjs`. These use disposable synthetic Git history and trusted test definitions. They grant no execution authority.
- Run `node examples/overlap/replay3.mjs <absolute-python> <absolute-alternate-node> --product` with different Node versions and npm available. Omit the alternate runtime and flag for the basic replay. Compare starts, failure propagation and evidence.
- From a disposable copy of `examples/mixed` within this checkout run `node mixed.mjs <absolute-python> 10` then `node summarize.mjs`. These create synthetic fixtures, trials and summaries in the working directory. Preserve the initial capture separately.
- From the root run `node examples/quality/probe.mjs <absolute-python>` for synthetic runner output and `node examples/quality/pilot.mjs <absolute-python>` for a disposable pytest repository. Install pytest in the chosen interpreter first. The pilot writes a timestamped sibling results folder.

See [delivery priorities](../docs/m1-queue.md) for exit criteria and outstanding qualification.
