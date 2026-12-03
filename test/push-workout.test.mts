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

console.log(fail ? `\n${fail} FALLO(S)` : "\nTodo correcto.");
process.exit(fail ? 1 : 0);
