import { defineConfig, type Connect } from 'vite';
import { pruneSoon } from './server/build-cache.ts';
import { handleCompile, handleCore } from './server/compile.ts';

/** Answers /api/compile; the server it is mounted on only listens on this machine. */
const compiler: Connect.NextHandleFunction = (request, response) => {
  handleCompile(request, response)
    // arduino-cli leaves a build folder per compile: keep the newest ones (at most once in a few minutes).
    .then(() => pruneSoon())
    .catch((error: Error) => {
      response.statusCode = 500;
      response.end(JSON.stringify({ error: error.message }));
    });
};

const cores: Connect.NextHandleFunction = (request, response) => {
  handleCore(request, response).catch((error: Error) => {
    response.statusCode = 500;
    response.end(JSON.stringify({ error: error.message }));
  });
};

export default defineConfig({
  // Relative paths, so the built page works from any folder (GitHub Pages serves it from /micro-lab/).
  base: './',
  plugins: [
    {
      name: 'arduino-compiler',
      // Compiling needs a local arduino-cli, so it only exists on a server running on this machine.
      configureServer: (server) => {
        server.middlewares.use('/api/compile', compiler);
        server.middlewares.use('/api/core', cores);
      },
      configurePreviewServer: (server) => {
        server.middlewares.use('/api/compile', compiler);
        server.middlewares.use('/api/core', cores);
      },
    },
  ],
});
