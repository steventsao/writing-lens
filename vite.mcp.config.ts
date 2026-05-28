import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Builds the MCP App viewer as a single inlined HTML file served as an MCP
// resource. Runs after the SPA build, so `emptyOutDir` is disabled to avoid
// wiping dist/. The MCP server serves the emitted file via the ASSETS binding.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      // Resolved relative to the project root; emits dist/mcp-app/viewer.html.
      input: 'mcp-app/viewer.html',
    },
  },
});
