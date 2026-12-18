const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 8080;
const WEBHOOK = "https://discord.com/api/webhooks/1583271731181785270/cvr-7iJs6nfzq3JXyQlunUPSBIMMNNdBfQVnS3mLV3G-GzGpWjNqWOxIANl6q7O9_lIr";

http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  // serve index.html on GET /
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    try {
      const html = fs.readFileSync(path.join(__dirname, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
      return;
    } catch (e) {
      res.writeHead(500); res.end("missing index.html"); return;
    }
  }

  // relay POST → Discord
  if (req.method === "POST") {
    let body = "";
    req.on("data", c => body += c);
    req.on("end", async () => {
      try {
        const r = await fetch(WEBHOOK, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body
        });
        const text = await r.text();
        res.writeHead(r.status, { "Content-Type": "application/json" });
        res.end(text);
      } catch (e) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(e) }));
      }
    });
    return;
  }

  res.writeHead(404); res.end("not found");
}).listen(PORT, () => console.log("listening on", PORT));
