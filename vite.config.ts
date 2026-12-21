import { defineConfig } from 'vite';
import { handleCompile } from './server/compile';

export default defineConfig({
  plugins: [
    {
      name: 'arduino-compiler',
      // Compiling needs a local arduino-cli, so it only exists while developing.
      configureServer(server) {
        server.middlewares.use('/api/compile', (request, response) => {
          handleCompile(request, response).catch((error: Error) => {
            response.statusCode = 500;
            response.end(JSON.stringify({ error: error.message }));
          });
        });
      },
    },
  ],
});
