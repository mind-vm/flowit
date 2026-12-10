import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // DOM-Tests wählen happy-dom per `// @vitest-environment happy-dom`.
    environment: 'node',
  },
});
