// Valida push_workout_to_device (ruta y payload de python-garminconnect 0.3.17, orden
// y fallos de sus hasta 3 llamadas) y la descripcion de delete_workout. fetch es un
// stub con rutas: nunca sale a la red.
import { TOOLS, TOOL_MAP } from "../src/tools.ts";
import "./workers-crypto.mts";
import worker from "../src/index.ts";
import { isDeepStrictEqual } from "node:util";
import { memoryKV, jwt, nowSec, tokensJson, MARK } from "./fakes.mts";

let fail = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = got === want;
  console.log(`${ok ? "PASS" : "FALLO"}  ${name}`);
  if (!ok) { console.log(`        obtenido: ${got}\n        esperado: ${want}`); fail++; }
};

// Stub de fetch con rutas: graba "METODO /ruta" y el cuerpo, contesta solo las rutas
// del test en curso y lanza con cualquier otra, asi que nada sale a la red.
const API = "https://connectapi.garmin.com";
type Reply = { status: number; body?: unknown };
let routes: Record<string, Reply> = {};
const calls: { key: string; body: unknown }[] = [];
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const key = `${init?.method ?? "GET"} ${url.replace(API, "")}`;
  calls.push({ key, body: init?.body });
  const r = routes[key];
  if (!r) throw new Error("fetch inesperado: " + url);
  if (r.status === 204) return new Response(null, { status: 204 });
  return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status });
};
const KV = memoryKV({ tokens: tokensJson(jwt(nowSec() + 20 * 3600)) });
const keys = () => JSON.stringify(calls.map((c) => c.key));

const W = "1721600038";
const WORKOUT = { workoutId: 1721600038, workoutName: "EVAL-1 fuerza" };
// Mayor que 2^31 (delata un truncado a int32) y con MARK: no debe aparecer en un error.
const LAST = { userDeviceId: 3398765432, serial: "SECRETO-123" };
const PUSH_OK = { fixture: "respuesta-push" };
// Copiado de python-garminconnect 0.3.17, l.3831-3842: un array con un objeto,
// ids numericos, messageUrl sin barra inicial y groupName null.
const PAYLOAD = [{
  deviceId: 3398765432,
  messageUrl: "workout-service/workout/FIT/1721600038",
  messageType: "workouts",
  groupName: null,
  messageName: "EVAL-1 fuerza",
  priority: 1,
  fileType: "FIT",
  metaDataId: 1721600038,
}];
const GW = "GET /workout-service/workout/1721600038";
const GL = "GET /device-service/deviceservice/mylastused";
const PM = "POST /device-service/devicemessage/messages";

// --- W1 should_register_push_workout_to_device_with_only_a_required_workout_id ---
{
  type Schema = { type: string; properties: Record<string, { type: string }>; required: string[] };
  const s = TOOL_MAP.get("push_workout_to_device")?.inputSchema as Schema | undefined;
  check("W1 push_workout_to_device: inputSchema de tipo object", s?.type, "object");
  check("W1 push_workout_to_device: su unica propiedad es workout_id", JSON.stringify(Object.keys(s?.properties ?? {})), '["workout_id"]');
  check("W1 push_workout_to_device: workout_id es obligatorio", JSON.stringify(s?.required), '["workout_id"]');
  check("W1 push_workout_to_device: workout_id es string", s?.properties.workout_id?.type, "string");
  check("W1 ningun nombre de herramienta esta repetido", TOOL_MAP.size, TOOLS.length);
}

// Ejecuta el handler y devuelve su resultado, o "THROW: <mensaje>" si lanza.
const push = async (args: Record<string, unknown>) => {
  calls.length = 0;
  try { return await TOOL_MAP.get("push_workout_to_device")!.handler(KV as never, args); }
  catch (e) { return `THROW: ${(e as Error).message}`; }
};
const postBody = () => {
  const c = calls.find((x) => x.key === PM);
  return c ? JSON.parse(String(c.body)) : undefined;
};
const OK_ROUTES = () => ({
  [GW]: { status: 200, body: WORKOUT }, [GL]: { status: 200, body: LAST }, [PM]: { status: 200, body: PUSH_OK },
});

// --- W2 should_read_the_name_then_the_last_used_device_then_post_garminconnects_exact_payload ---
for (const args of [{ workout_id: W }, { workout_id: 1721600038 }]) {
  routes = OK_ROUTES();
  const r = await push(args);
  const label = `W2 ${JSON.stringify(args)}`;
  check(`${label}: GET entreno, GET mylastused, POST, en ese orden`, keys(), JSON.stringify([GW, GL, PM]));
  check(`${label}: los GET van sin cuerpo`, calls.filter((c) => c.key.startsWith("GET")).every((c) => c.body === undefined), true);
  check(`${label}: payload exacto de 0.3.17`, isDeepStrictEqual(postBody(), PAYLOAD), true);
  check(`${label}: devuelve la respuesta de Garmin sin cambios`, JSON.stringify(r), JSON.stringify(PUSH_OK));
}

// --- W3 should_normalize_a_leading_zero_workout_id_in_the_path_and_the_payload ---
{
  routes = OK_ROUTES();
  await push({ workout_id: "01721600038" });
  check("W3 id con cero inicial: la ruta va sin el cero", keys(), JSON.stringify([GW, GL, PM]));
  check("W3 id con cero inicial: payload igual que sin el cero", isDeepStrictEqual(postBody(), PAYLOAD), true);
}

// --- W4 should_return_isError_after_only_the_workout_lookup_when_the_workout_does_not_exist ---
{
  routes = { [GW]: { status: 404, body: { message: "no encontrado" } } };
  calls.length = 0;
  const res = await worker.fetch(new Request("https://worker.test/mcp", {
    method: "POST",
    headers: { Authorization: "Bearer test-upstream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "push_workout_to_device", arguments: { workout_id: W } } }),
  }), { GARMIN_KV: KV, UPSTREAM_TOKEN: "test-upstream" } as never);
  const body = await res.json() as { error?: unknown; result?: { isError?: boolean; content?: { text: string }[] } };
  check("W4 entreno inexistente: HTTP 200", res.status, 200);
  check("W4 entreno inexistente: sin error JSON-RPC", "error" in body, false);
  check("W4 entreno inexistente: isError", body.result?.isError, true);
  check("W4 entreno inexistente: texto del error de Garmin",
    body.result?.content?.[0]?.text.startsWith("Error: Garmin 404 en /workout-service/workout/1721600038"), true);
  check("W4 entreno inexistente: una sola llamada, sin buscar el reloj", keys(), JSON.stringify([GW]));
}

// --- W5 should_not_push_a_workout_that_garmin_returns_without_a_name ---
const NO_NAME = "THROW: Garmin no devolvio el nombre (workoutName) del entreno 1721600038: no se envia al reloj";
for (const [label, reply] of [
  ["200 {}", { status: 200, body: {} }],
  ["nombre vacio", { status: 200, body: { workoutName: "" } }],
  ["nombre numerico", { status: 200, body: { workoutName: 123 } }],
  ["204", { status: 204 }],
] as [string, Reply][]) {
  routes = { [GW]: reply };
  const r = await push({ workout_id: W });
  check(`W5 ${label}: una sola llamada`, keys(), JSON.stringify([GW]));
  check(`W5 ${label}: error fijo, no se envia`, r, NO_NAME);
}

// --- W6 should_not_push_when_mylastused_gives_no_valid_userDeviceId ---
const NO_WATCH = "THROW: Garmin no devolvio el reloj del usuario (userDeviceId en mylastused): " +
  "sincroniza el reloj con Garmin Connect y vuelve a intentarlo";
for (const [label, reply] of [
  ["(a) 404", { status: 404, body: "no hay SECRETO" }],
  ["(b) 204", { status: 204 }],
  ["(c) sin userDeviceId", { status: 200, body: { serial: "SECRETO-123" } }],
  ["(d) null", { status: 200, body: { userDeviceId: null, serial: "SECRETO-123" } }],
  ["(e) 0", { status: 200, body: { userDeviceId: 0 } }],
  ["(f) negativo", { status: 200, body: { userDeviceId: -5 } }],
  ["(g) decimal", { status: 200, body: { userDeviceId: 1.5 } }],
  ["(h) texto", { status: 200, body: { userDeviceId: "abc" } }],
  ["(i) booleano", { status: 200, body: { userDeviceId: true } }],
  ["(j) mayor que 2^53", { status: 200, body: { userDeviceId: 9007199254740992 } }],
] as [string, Reply][]) {
  routes = { [GW]: { status: 200, body: WORKOUT }, [GL]: reply };
  const r = String(await push({ workout_id: W }));
  check(`W6 ${label}: sin POST`, keys(), JSON.stringify([GW, GL]));
  if (label.startsWith("(a)")) {
    check(`W6 ${label}: error de Garmin`, r.startsWith("THROW: Garmin 404 en /device-service/deviceservice/mylastused"), true);
  } else {
    check(`W6 ${label}: error fijo`, r, NO_WATCH);
    check(`W6 ${label}: ASCII y sin secretos`, /^[\x00-\x7F]*$/.test(r) && !r.includes(MARK), true);
  }
  check(`W6 ${label}: no menciona argumentos que no existen`, r.includes("device_id") || r.includes("get_devices"), false);
}

// --- W7 should_accept_a_digit_string_userDeviceId_and_send_it_as_a_number ---
{
  routes = { ...OK_ROUTES(), [GL]: { status: 200, body: { userDeviceId: "3398765432" } } };
  await push({ workout_id: W });
  check("W7 userDeviceId en texto: deviceId numerico en el payload", isDeepStrictEqual(postBody(), PAYLOAD), true);
}

// --- W8 should_send_the_push_once_and_surface_a_failed_post ---
{
  routes = { ...OK_ROUTES(), [PM]: { status: 500, body: "boom" } };
  const r = String(await push({ workout_id: W }));
  check("W8 POST con 500: un solo POST", keys(), JSON.stringify([GW, GL, PM]));
  check("W8 POST con 500: sale el error", r.startsWith("THROW: Garmin 500 en /device-service/devicemessage/messages"), true);
}

// --- W9 should_push_without_any_get_workout_tool_registered ---
// get_workout es de #28 y usa el mismo endpoint: el envio lee el nombre por su cuenta.
{
  const saved = TOOL_MAP.get("get_workout");
  TOOL_MAP.delete("get_workout");
  try {
    routes = OK_ROUTES();
    await push({ workout_id: W });
    check("W9 sin get_workout: las mismas 3 llamadas", keys(), JSON.stringify([GW, GL, PM]));
    check("W9 sin get_workout: el mismo payload", isDeepStrictEqual(postBody(), PAYLOAD), true);
  } finally {
    if (saved) TOOL_MAP.set("get_workout", saved);
  }
}

const DIACRITICS = /[áéíóúüñÁÉÍÓÚÜÑ¿¡]/;

// --- W10 should_describe_push_in_spanish_without_diacritics_as_sending_to_the_users_watch_on_request ---
{
  const d = TOOL_MAP.get("push_workout_to_device")!.description;
  check("W10 push: sin diacriticos", DIACRITICS.test(d), false);
  for (const s of ["reloj", "sincroniz", "upload_workout", "ofrec"]) check(`W10 push: menciona "${s}"`, d.includes(s), true);
  check("W10 push: no menciona argumentos que no existen", d.includes("device_id") || d.includes("get_devices"), false);
  check("W10 upload_workout existe", TOOL_MAP.has("upload_workout"), true);
}

// --- W11 should_describe_delete_workout_as_also_removing_the_workout_from_the_watch_at_the_next_sync ---
// Promesa sin verificar: si la comprobacion V4 tras desplegar falla, este test pasa a
// exigir el texto alternativo (PF2-alt de la spec del issue #31).
{
  const t = TOOL_MAP.get("delete_workout")!;
  check("W11 delete_workout: empieza igual que antes", t.description.startsWith("Borra un entreno de Garmin Connect."), true);
  for (const s of ["reloj", "sincroniz", "push_workout_to_device"]) check(`W11 delete_workout: menciona "${s}"`, t.description.includes(s), true);
  check("W11 delete_workout: sin diacriticos", DIACRITICS.test(t.description), false);
  check("W11 delete_workout: esquema sin cambios", JSON.stringify(t.inputSchema),
    '{"type":"object","properties":{"workout_id":{"type":"string"}},"required":["workout_id"]}');
}

console.log(fail ? `\n${fail} FALLO(S)` : "\nTodo correcto.");
process.exit(fail ? 1 : 0);
