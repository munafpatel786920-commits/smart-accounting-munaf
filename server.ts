import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { mountApiRoutes, mountApiErrorHandler } from "./api/index.mjs";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliPort(): number | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1]) {
      const p = Number(args[i + 1]);
      if (Number.isFinite(p) && p > 0) return p;
    } else if (args[i].startsWith("--port=")) {
      const p = Number(args[i].split("=")[1]);
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return undefined;
}

async function startServer() {
  const app = express();
  const hasDistBuild =
    fs.existsSync(path.join(process.cwd(), "dist", "index.html")) ||
    fs.existsSync(path.join(__dirname, "dist", "index.html"));
  const isDevEnv =
    process.env.NODE_ENV === "development" ||
    process.env.npm_lifecycle_event === "dev" ||
    process.argv.some((a) => a === "--port" || a.startsWith("--port=")) ||
    (process.env.K_SERVICE || "").startsWith("ais-dev-") ||
    (!hasDistBuild && process.env.NODE_ENV !== "production");
  const isProduction = process.env.NODE_ENV === "production" || !isDevEnv;
  const cliPort = getCliPort();
  const envPort = Number(process.env.PORT);
  const PORT = cliPort || (isProduction ? (envPort || 3000) : (envPort && envPort !== 8080 ? envPort : 3000));

  app.use(express.json({ limit: "25mb" }));
  app.use(express.urlencoded({ limit: "25mb", extended: true }));

  mountApiRoutes(app);

  // Static serving for production & Vite middleware for development
  const cwdDist = path.join(process.cwd(), "dist");
  const localDist = path.join(__dirname, "dist");
  const distPath = fs.existsSync(path.join(cwdDist, "index.html"))
    ? cwdDist
    : fs.existsSync(path.join(localDist, "index.html"))
      ? localDist
      : __dirname;

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".wasm")) {
            res.setHeader("Content-Type", "application/wasm");
          }
        },
      })
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) {
        return next();
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  mountApiErrorHandler(app);

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
  httpServer.requestTimeout = 240000;
  httpServer.headersTimeout = 245000;
}

startServer();
