import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"

// vendor 分组：按模块路径前缀归类，替代 vite 5 时代的 manualChunks 对象写法
const vendorChunks: Array<[string, RegExp]> = [
  ["vendor-react", /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//],
  [
    "vendor-charts",
    /node_modules\/(recharts|victory-vendor|d3-[a-z]+|internmap|decimal\.js-light|fast-equals)\//,
  ],
  ["vendor-radix", /node_modules\/@radix-ui\//],
  [
    "vendor-markdown",
    /node_modules\/(react-markdown|remark-gfm|remark-parse|remark-rehype|unified|mdast-util-[a-z-]+|micromark[a-z-]*|hast-util-[a-z-]+|unist-util-[a-z-]+|vfile[a-z-]*)\//,
  ],
]

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 用 import.meta.url 而非 __dirname：vite 计划把 configLoader: 'native' 设为默认，
      // native loader 不支持 __dirname（构建时会告警）
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    clearMocks: true,
    restoreMocks: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
  build: {
    target: "es2023",
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // vite 8（rolldown）不再接受 manualChunks 对象写法，改用按模块 id 的函数
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return
          for (const [name, pattern] of vendorChunks) {
            if (pattern.test(id)) return name
          }
        },
      },
    },
  },
})
