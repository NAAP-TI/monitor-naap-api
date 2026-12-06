import { createServer, request } from "node:http";

for (const [port, browserHost, hostname, destination] of [
  [8210, "naap-lab.localhost", "mvp", 8010], [8211, "naap-fixtures.localhost", "fixtures", 8211],
]) {
  createServer((req, res) => {
    if (![browserHost, `${browserHost}:${port}`].includes(req.headers.host) ||
        !req.url.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(400).end();
      return;
    }
    const upstream = request({
      hostname, port: destination, method: req.method, path: req.url,
      headers: { ...req.headers, connection: "close" }, timeout: 65_000,
    }, answer => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
      answer.on("error", error => res.destroy(error));
    });
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end("Serviço do laboratório indisponível.");
    });
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  }).listen(port, "0.0.0.0");
}
