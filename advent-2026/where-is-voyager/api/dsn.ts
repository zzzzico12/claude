// GET /api/dsn：深宇宙通信網のアンテナが、今どの探査機とやりとりしているか（NASA DSN Now。1分保存）
import { getStore } from "@advent/store";
import { fetchDsn } from "../lib/dsn.js";
import { errorResponse, json } from "../lib/http.js";

const KEY = "where-is-voyager:dsn";

export async function GET(): Promise<Response> {
  try {
    const store = getStore();
    const cached = await store.get(KEY);
    if (cached) return json(200, JSON.parse(cached), "public, max-age=30");
    const d = { ...(await fetchDsn()), source: "NASA DSN Now (https://eyes.nasa.gov/dsn/)" };
    await store.set(KEY, JSON.stringify(d), 60);
    return json(200, d, "public, max-age=30");
  } catch (err) {
    return errorResponse(err);
  }
}
