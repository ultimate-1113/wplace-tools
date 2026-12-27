import { formConditions, restoreConditions } from "./form-tools.js";
import { formatDateTimeYMDHM, parseDateTimeLocalInput } from "./finish-time.js";

// A local clock reading can occur twice when daylight saving ends.
const restoredTimes = new WeakMap();
export function dateTimeValue(field) {
  const saved = restoredTimes.get(field);
  return saved?.value === field.value ? new Date(saved.utc) : parseDateTimeLocalInput(field.value);
}

function save(id, fields, draft = false) {
  const params = formConditions(id, fields);
  const dates = fields.filter(field => field.type === "datetime-local" && field.value);
  try {
    const stamps = dates.map(field => dateTimeValue(field).toISOString());
    dates.forEach((field, i) => params.set(field.id + "Utc", stamps[i]));
  } catch (err) {
    // Keep even incomplete local drafts, but never share a mixture of time bases.
    if (!draft) throw err;
  }
  return params;
}

function load(id, fields, params) {
  const clocks = new Map();
  const dates = fields.filter(field => field.type === "datetime-local");
  const hasUtc = dates.some(field => params.has(field.id + "Utc"));
  for (const field of dates) {
    if (!hasUtc) break; // Legacy links only have local times.
    const stamps = params.getAll(field.id + "Utc");
    if (!params.get(field.id) && !stamps.length) continue;
    const utc = stamps[0];
    const date = new Date(utc);
    if (stamps.length !== 1 || !params.get(field.id) || !Number.isFinite(+date) ||
        date.toISOString() !== utc || !utc.endsWith(":00.000Z")) return false;
    const value = formatDateTimeYMDHM(date).replaceAll("/", "-").replace(" ", "T");
    const copy = field.cloneNode(true);
    copy.value = value;
    if (copy.value !== value) return false;
    clocks.set(field, { value, utc });
  }
  if (!restoreConditions(id, fields, params)) return false;
  for (const field of dates) {
    restoredTimes.delete(field);
    const clock = clocks.get(field);
    if (!clock) continue;
    field.value = clock.value;
    restoredTimes.set(field, clock);
  }
  return true;
}

export const finishConditions = { save, load, forget: field => restoredTimes.delete(field) };
