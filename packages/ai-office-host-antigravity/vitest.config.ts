import { defineConfig } from 'vitest/config'

// Office runs write real files; with the whole suite in parallel some tests exceed 5 s.
export default defineConfig({ test: { testTimeout: 60000 } })
