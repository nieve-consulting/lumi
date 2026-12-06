import { lambdaDb } from "@/utils/db-setup"
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm"
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda"

import { MAX_MCP_REQUEST_BYTES, SOURCE_IP_HEADER } from "../http"

// MCP server and its authorization server behind the HTTP API ($default stage, so the well-known documents are at the root).
// Responses are buffered: MCP runs stateless, and every tool call fits the gateway's 30 s limit. A subscriptions/listen stream,
// the one answer that can stay open, is ended shortly before the gateway or the function would time out (serveMcp)

// The HTTP API's integration timeout, and how long before it or the function's own timeout a listen stream is ended
const GATEWAY_TIMEOUT_MS = 30_000
const RESPONSE_MARGIN_MS = 2_000

const { getDb, endRequest } = lambdaDb("lumi-mcp")

// The secrets are not in the function's environment, where the CloudFormation template would show them: MCP_SECRET_PARAMETERS
// maps each environment variable to the SecureString parameter holding it
async function loadSecrets() {
  const parameters: Record<string, string> = JSON.parse(process.env.MCP_SECRET_PARAMETERS || "{}")
  const names = Object.values(parameters)
  if (names.length === 0) return

  const { Parameters = [], InvalidParameters = [] } = await new SSMClient().send(new GetParametersCommand({ Names: names, WithDecryption: true }))
  if (InvalidParameters.length) throw new Error(`Missing SSM parameters: ${InvalidParameters.join(", ")}`)

  const values = new Map(Parameters.map(({ Name, Value }) => [Name, Value]))
  for (const [variable, name] of Object.entries(parameters)) process.env[variable] = values.get(name)
}

// The router is imported once the secrets are in the environment, since the configuration is read when its modules load. A
// failed load is forgotten, so the next request tries again; it starts during init, alongside the rest of the setup
let router: Promise<typeof import("../router")> | undefined
function getRouter() {
  router ??= loadSecrets()
    .then(() => import("../router"))
    .catch((error: unknown) => {
      router = undefined
      throw error
    })
  return router
}
void getRouter().catch((error: unknown) => console.warn("[MCP]: Could not load the configuration during init:", (error as Error).message))

function toRequest(event: APIGatewayProxyEventV2) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(name, value)
  }
  // HTTP API events carry the cookies apart from the headers
  if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "))
  // The caller's address comes from the connection only, never from a client header
  headers.set(SOURCE_IP_HEADER, event.requestContext.http.sourceIp)

  const url = `https://${event.requestContext.domainName}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ""}`
  const method = event.requestContext.http.method
  const hasBody = event.body !== undefined && method !== "GET" && method !== "HEAD"

  return new Request(url, {
    method,
    headers,
    body: hasBody ? Buffer.from(event.body!, event.isBase64Encoded ? "base64" : "utf8") : undefined,
  })
}

async function toResult(response: Response): Promise<APIGatewayProxyStructuredResultV2> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value
  })

  return { statusCode: response.status, headers, cookies: response.headers.getSetCookie(), body: await response.text(), isBase64Encoded: false }
}

const RPC_METHOD = /^[\w./-]{1,64}$/
const LOGGED_PATH = /^[\w./%~-]{1,128}$/

// The JSON-RPC method of an MCP request, for the logs: the methods in the body (a batch's, comma-separated), else the modern
// protocol's Mcp-Method header for a body too large to parse. The body is preferred because the server checks it, not the
// header; it is only parsed up to the size the server accepts. Client-supplied, so anything that isn't a plain method name is
// logged as "invalid"
function rpcMethod(event: APIGatewayProxyEventV2) {
  // A body is at least as many bytes as characters, and base64 takes 4 characters for 3 bytes, so a body too long is never decoded
  const fits =
    event.body !== undefined && event.body.length <= (event.isBase64Encoded ? Math.ceil(MAX_MCP_REQUEST_BYTES / 3) * 4 : MAX_MCP_REQUEST_BYTES)
  const body = fits && event.isBase64Encoded ? Buffer.from(event.body!, "base64").toString("utf8") : fits ? event.body : undefined
  let methods: unknown[] = []
  if (body && Buffer.byteLength(body) <= MAX_MCP_REQUEST_BYTES) {
    try {
      const parsed: unknown = JSON.parse(body)
      methods = (Array.isArray(parsed) ? parsed : [parsed]).map((message) => (message as { method?: unknown } | null)?.method ?? "response")
    } catch {
      return "unparseable"
    }
  } else {
    const header = Object.entries(event.headers ?? {}).find(([name]) => name.toLowerCase() === "mcp-method")?.[1]
    if (header) methods = [header]
  }
  return methods.map((method) => (typeof method === "string" && RPC_METHOD.test(method) ? method : "invalid")).join(",") || "none"
}

export const handler = async (event: APIGatewayProxyEventV2, context: Context): Promise<APIGatewayProxyStructuredResultV2> => {
  const started = Date.now()
  // The gateway's timeout runs from when it received the request, which on a cold start was before the function's init
  const listenDeadline =
    Math.min(event.requestContext.timeEpoch + GATEWAY_TIMEOUT_MS, started + context.getRemainingTimeInMillis()) - RESPONSE_MARGIN_MS
  // Logged when the request starts too, so a request that never finishes can still be told apart. The path is client-supplied
  const { method, path } = event.requestContext.http
  const loggedPath = LOGGED_PATH.test(path) ? path : JSON.stringify(path.slice(0, 128))
  const description = `${method} ${loggedPath}${path === "/mcp" && method === "POST" ? ` ${rpcMethod(event)}` : ""}`
  console.log(`[MCP]: ${description}`)

  let statusCode = 500
  try {
    const [{ route }, db] = await Promise.all([getRouter(), getDb()])
    const result = await toResult(await route(db, toRequest(event), { listenDeadline }))
    statusCode = result.statusCode ?? 200
    return result
  } catch (error) {
    console.error("[MCP]: Error preparing request", error)
    return { statusCode: 500, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "An error occurred." }) }
  } finally {
    // Before the connection cleanup, so the request's end is logged even if that fails
    console.log(`[MCP]: ${description} ${statusCode} in ${Date.now() - started} ms`)
    await endRequest()
  }
}
