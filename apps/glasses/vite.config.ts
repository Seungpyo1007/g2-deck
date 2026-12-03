import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // BRIDGE_ORIGIN lives in the repository root .env together with the bridge settings.
  const env = loadEnv(mode, '../..', '');
  return {
    define: {
      __BRIDGE_ORIGIN__: JSON.stringify(env.BRIDGE_ORIGIN ?? ''),
    },
    server: { host: true, port: 5173, strictPort: true },
    build: { target: 'es2022' },
  };
});
