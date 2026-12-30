import { formConditions, restoreConditions } from "./form-tools.js";
import { formatDateTimeYMDHM, parseDateTimeLocalInput } from "./finish-time.js";

// A local clock reading can occur twice when daylight saving ends.
const restoredTimes = new WeakMap();
function localClock(date) {
  return formatDateTimeYMDHM(date).replaceAll("/", "-").replace(" ", "T");
}

export function dateTimeValue(field) {
  const saved = restoredTimes.get(field);
  if (saved?.value === field.value) return new Date(saved.utc);
  const date = parseDateTimeLocalInput(field.value);
  if (!saved || saved.value.slice(0, 10) !== field.value.slice(0, 10)) return date;

  // Only a saved second occurrence differs from the default reading of its own clock.
  const shiftMs = Date.parse(saved.utc) - parseDateTimeLocalInput(saved.value).getTime();
  if (shiftMs > 0) {
    const later = new Date(date.getTime() + shiftMs);
    if (localClock(later) === field.value) return later;
  }
  return date;
}

function save(id, fields, draft = false, changed) {
  const params = formConditions(id, fields);
  const dates = fields.filter(field => field.type === "datetime-local" && field.value);
  try {
    const stamps = dates.map(field => dateTimeValue(field).toISOString());
    dates.forEach((field, i) => params.set(field.id + "Utc", stamps[i]));
    // Commit on change, calculation or sharing, not intermediate keystrokes.
    for (const field of fields) {
      if (!restoredTimes.has(field) || (draft && field !== changed)) continue;
      const utc = params.get(field.id + "Utc");
      if (utc) restoredTimes.set(field, { value: field.value, utc });
      else restoredTimes.delete(field);
    }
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
    const value = localClock(date);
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
