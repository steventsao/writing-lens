# Plugin Architecture

Writing Lens treats every lens as a local plugin with the same shape:

- `manifest`: identity, controls, and declared host capabilities.
- `activate()`: viewer UI and sidebar contribution metadata.
- `api().analyzeDocument`: operation that accepts rendered PDF text runs and
  returns `writing-lens.pdf-lens.v1`.

## Layout

- `interface.ts`: the shared plugin contract, `defineWritingLensPlugin`, PDF lens
  schema validators, text-run helpers, and rendering utilities that plugin
  implementations are allowed to depend on.
- `registry.ts`: the host-facing plugin list and default setting helpers.
- `<plugin-id>/index.ts`: one source-controlled plugin implementation per
  folder. These plugins are compiled with the app.
- `runtime/`: browser-side runtime install path for pasted plugin modules. It
  compiles source with `esbuild-wasm`, stores session plugins in
  `sessionStorage`, and runs analysis in a Blob Web Worker.

The app shell imports only `registry.ts`. Add a lens by creating a folder under
top-level `plugins/` and registering it in `LENS_PLUGINS`.

Runtime plugins use the same manifest and `api().analyzeDocument` contract as
build-time plugins, but v1 only allows imports from `../interface` and does not
grant network or storage access.
