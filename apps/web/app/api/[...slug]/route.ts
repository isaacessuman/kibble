import { NextResponse } from "next/server";

/* Any /api path that isn't a route answers in JSON, not the site's HTML 404 page, so an agent that parses every
   reply as JSON gets a clear error (5 Nov scan). Real routes match first. */
const missing = () => NextResponse.json({ error: "No such endpoint. The public API is listed at https://playkibble.com/llms.txt" }, { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
export const GET = missing;
export const POST = missing;
export const PUT = missing;
export const DELETE = missing;
export const PATCH = missing;
