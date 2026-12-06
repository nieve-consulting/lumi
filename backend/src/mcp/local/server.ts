import "dotenv/config"

import http from "node:http"
import { Readable } from "node:stream"

// Local stand-in for the HTTP API and the MCP Lambda: serves the same router on http://localhost:<MCP_PORT>

process.env.NODE_ENV ||= "development"
const port = parseInt(process.env.MCP_PORT || "4300")
process.env.MCP_BASE_URL ||= `http://localhost:${port}`
// Local MCP clients such as the MCP Inspector redirect to localhost
process.env.MCP_ALLOW_LOOPBACK_REDIRECTS ||= "true"

;(async () => {
  // Imported after the environment defaults are set: the configuration is read when the modules load
  const [{ createDb }, { route }, { LISTEN_DEADLINE_MS, SOURCE_IP_HEADER }] = await Promise.all([
    import("@/utils/db-setup"),
    import("../router"),
    import("../http"),
  ])
  const db = await createDb("lumi-mcp-local")

  const server = http.createServer(async (req, res) => {
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value)
      }
      headers.set(SOURCE_IP_HEADER, req.socket.remoteAddress || "local")

      const hasBody = req.method !== "GET" && req.method !== "HEAD"
      // Aborted when the client goes away before the answer was sent, which ends the MCP exchange
      const disconnected = new AbortController()
      res.on("close", () => {
        if (!res.writableFinished) disconnected.abort()
      })
      const request = new Request(new URL(req.url || "/", process.env.MCP_BASE_URL), {
        method: req.method,
        headers,
        body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
        duplex: "half",
        signal: disconnected.signal,
      } as RequestInit)

      // Buffered as in the Lambda, so a subscriptions/listen stream is ended at the container's deadline
      const response = await route(db, request, { listenDeadline: Date.now() + LISTEN_DEADLINE_MS })
      const responseHeaders: Record<string, string | string[]> = {}
      response.headers.forEach((value, name) => {
        if (name !== "set-cookie") responseHeaders[name] = value
      })
      const cookies = response.headers.getSetCookie()
      if (cookies.length) responseHeaders["set-cookie"] = cookies

      const body = Buffer.from(await response.arrayBuffer())
      res.writeHead(response.status, responseHeaders)
      res.end(body)
    } catch (error) {
      console.error("Error handling local MCP request", error)
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" })
      res.end()
    }
  })

  server.listen(port, () => {
    console.log(`🚀  MCP server ready at: ${process.env.MCP_BASE_URL}/mcp`)
  })
})()
