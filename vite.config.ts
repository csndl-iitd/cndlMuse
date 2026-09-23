import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // Web Bluetooth / WebSerial require a secure context; localhost is exempt.
    host: "localhost",
  },
});
