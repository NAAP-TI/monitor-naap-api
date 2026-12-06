import { defineConfig } from "vite";

export default defineConfig({
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    minify: true,
    lib: { entry: "panels.jsx", formats: ["es"], fileName: () => "panels.js" },
  },
});
