import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import express, { type Express } from "express";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { clerkProxyMiddleware, CLERK_PROXY_PATH, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import { HrError } from "./lib/hr-store";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.disable("x-powered-by");
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(clerkMiddleware((req) => ({
  publishableKey: publishableKeyFromHost(getClerkProxyHost(req) ?? "", process.env.CLERK_PUBLISHABLE_KEY),
})));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  next();
});

app.use("/api", router);

// Van Replita isti server isporučuje i web aplikaciju (STATIC_DIR pokazuje na
// izgrađen frontend). Na Replitu frontend isporučuje platforma, pa se ovo ne koristi.
const staticDir = process.env.STATIC_DIR?.trim() ? resolve(process.env.STATIC_DIR.trim()) : null;
if (staticDir && existsSync(join(staticDir, "index.html"))) {
  app.use(express.static(staticDir, {
    index: false,
    setHeaders(res, filePath) {
      // Fajlovi u /assets imaju heš u imenu, pa smeju dugo da se keširaju.
      res.setHeader("Cache-Control", filePath.includes(`${join(staticDir, "assets")}`)
        ? "public, max-age=31536000, immutable"
        : "no-cache");
    },
  }));
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(join(staticDir, "index.html"));
  });
}
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HrError) { res.status(err.status).json({ error: err.message }); return; }
  if (err?.name === "ZodError") {
    res.status(400).json({ error: "Neispravan unos. Proverite obavezna polja, datume i brojeve." }); return;
  }
  if (err?.code === "23503" || err?.code === "23505") {
    res.status(409).json({ error: "Podatak je povezan sa evidencijom ili već postoji." }); return;
  }
  // Do not log personal data or provider response bodies.
  req.log.error({ name: err?.name, code: err?.code }, "HR request failed");
  res.status(500).json({ error: "Zahtev nije uspeo. Podaci nisu sačuvani. Pokušajte ponovo." });
});

export default app;
